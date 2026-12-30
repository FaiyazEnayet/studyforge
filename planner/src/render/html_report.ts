/**
 * Standalone self-contained HTML schedule report generator.
 *
 * Embeds pure SVG views (calendar grid, load balance, retention curve, Gantt),
 * KPI summary cards, diagnostic issue breakdown, and exam readiness table with
 * zero external stylesheet or script requests.
 */

import { formatDuration, formatMinutesAsClock } from "../core/clock.js";
import type { ScheduledBlock, StudyScenario, ThemeId } from "../core/types.js";
import { blockDurationMinutes } from "../core/validation.js";
import { analyzeLoadBalance } from "../diagnostics/balance.js";
import { diagnoseSchedule } from "../diagnostics/diagnostics.js";
import { explainDiagnosticsReport } from "../diagnostics/explain.js";
import { projectPlanReadiness } from "../forgetting/recall.js";
import { renderCalendarSvg } from "./calendar_svg.js";
import { renderGanttSvg } from "./gantt_svg.js";
import { renderLoadBalanceSvg } from "./load_balance_svg.js";
import { renderRetentionSvg } from "./retention_svg.js";
import { escapeXml } from "./svg_primitives.js";
import { getTheme } from "./theme.js";

export interface HtmlReportOptions {
  readonly theme?: ThemeId;
  readonly day0?: string;
  readonly title?: string;
  readonly includeGantt?: boolean;
}

/**
 * Render a complete standalone HTML report document string.
 */
export function renderHtmlReport(
  scenario: StudyScenario,
  blocks: readonly ScheduledBlock[],
  options?: HtmlReportOptions,
): string {
  const theme = getTheme(options?.theme ?? "light");
  const title = options?.title ?? `${scenario.title} - StudyForge Report`;
  const diag = diagnoseSchedule(blocks, { minBreakMinutes: scenario.breakMinutes });
  const explained = explainDiagnosticsReport(diag);
  const balance = analyzeLoadBalance(blocks, {
    dailyBudgetMinutes: scenario.dailyBudgetMinutes,
    horizonDays: scenario.horizonDays,
    restDays: scenario.restDays,
  });
  const readiness = projectPlanReadiness(scenario.exams, blocks);

  const calSvg = renderCalendarSvg(blocks, {
    day0: options?.day0,
    dayStart: 0,
    dayEnd: Math.min(scenario.horizonDays - 1, 6),
    restDays: scenario.restDays,
    busyWindows: scenario.busyWindows,
    theme: theme.id,
    title: "Week 1 Schedule Grid",
  });
  const balSvg = renderLoadBalanceSvg(blocks, {
    dailyBudgetMinutes: scenario.dailyBudgetMinutes,
    horizonDays: scenario.horizonDays,
    restDays: scenario.restDays,
    theme: theme.id,
  });
  const retSvg = renderRetentionSvg(scenario.exams, blocks, {
    theme: theme.id,
  });
  const ganttSvg =
    options?.includeGantt === false
      ? ""
      : renderGanttSvg(scenario.exams, blocks, { theme: theme.id });

  const examRows = readiness.exams
    .map(
      (e) =>
        `<tr><td>${escapeXml(e.examName)}</td><td>Day ${e.examDay}</td><td>${formatDuration(e.totalStudyMinutes)}</td><td>${(e.weightedRecall * 100).toFixed(1)}%</td><td>${(e.minTopicRecall * 100).toFixed(1)}%</td></tr>`,
    )
    .join("\n");

  const issueRows =
    explained.explained.length === 0
      ? `<tr><td colspan="4" class="muted">No conflicts, fatigue warnings, or deadline issues detected.</td></tr>`
      : explained.explained
          .map(
            (ex) =>
              `<tr><td><span class="badge ${ex.issue.severity}">${escapeXml(ex.issue.severity)}</span></td><td>${escapeXml(ex.issue.kind)}</td><td>Day ${ex.issue.dayIndex}</td><td>${escapeXml(ex.issue.detail)}<div class="hint">${escapeXml(ex.remediation)}</div></td></tr>`,
          )
          .join("\n");

  const sessionRows = blocks
    .slice(0, 60)
    .map(
      (b) =>
        `<tr><td>Day ${b.dayIndex}</td><td>${formatMinutesAsClock(b.startMinute)}-${formatMinutesAsClock(b.endMinute)}</td><td>${escapeXml(b.label ?? b.topicId)}</td><td>${blockDurationMinutes(b)}m</td><td>${escapeXml(b.examId ?? "")}</td></tr>`,
    )
    .join("\n");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeXml(title)}</title>
<style>
  :root {
    --bg: ${theme.background};
    --surface: ${theme.surface};
    --surface-alt: ${theme.surfaceAlt};
    --border: ${theme.border};
    --text: ${theme.text};
    --muted: ${theme.textMuted};
    --accent: ${theme.accent};
    --err: ${theme.error};
    --err-bg: ${theme.errorSoft};
    --warn: ${theme.warning};
    --warn-bg: ${theme.warningSoft};
    --ok: ${theme.success};
    --ok-bg: ${theme.successSoft};
  }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: var(--bg); color: var(--text); line-height: 1.5; }
  .wrap { max-width: 1040px; margin: 0 auto; padding: 28px 20px 56px; }
  header h1 { margin: 0 0 6px; font-size: 26px; }
  header p { margin: 0; color: var(--muted); }
  .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 12px; margin: 22px 0; }
  .kpi { background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 14px 16px; }
  .kpi .label { font-size: 12px; color: var(--muted); text-transform: uppercase; letter-spacing: 0.04em; }
  .kpi .val { font-size: 24px; font-weight: 700; margin-top: 4px; }
  .card { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 18px; margin-bottom: 18px; overflow-x: auto; }
  .card h2 { margin: 0 0 12px; font-size: 17px; }
  svg { max-width: 100%; height: auto; display: block; border-radius: 8px; }
  table { width: 100%; border-collapse: collapse; font-size: 13.5px; }
  th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid var(--border); vertical-align: top; }
  th { font-size: 11.5px; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); }
  .badge { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 700; }
  .badge.error { background: var(--err-bg); color: var(--err); }
  .badge.warning { background: var(--warn-bg); color: var(--warn); }
  .hint { font-size: 12px; color: var(--muted); margin-top: 2px; }
  .muted { color: var(--muted); }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <h1>${escapeXml(scenario.title)}</h1>
    <p>${escapeXml(explained.summary)}</p>
  </header>
  <section class="kpis">
    <div class="kpi"><div class="label">Health Grade</div><div class="val">${explained.healthGrade}</div></div>
    <div class="kpi"><div class="label">Total Study Time</div><div class="val">${formatDuration(diag.totalMinutes)}</div></div>
    <div class="kpi"><div class="label">Active Days</div><div class="val">${diag.activeDays}</div></div>
    <div class="kpi"><div class="label">Daily Load CV</div><div class="val">${diag.dailyLoadCv.toFixed(3)}</div></div>
    <div class="kpi"><div class="label">Weighted Recall</div><div class="val">${(readiness.overallWeightedRecall * 100).toFixed(1)}%</div></div>
    <div class="kpi"><div class="label">Balance Score</div><div class="val">${balance.balanceScore}/100</div></div>
  </section>
  <section class="card"><h2>Schedule Calendar</h2>${calSvg}</section>
  <section class="card"><h2>Daily Load Balance</h2>${balSvg}</section>
  <section class="card"><h2>Forgetting-Curve Readiness</h2>${retSvg}</section>
  ${ganttSvg ? `<section class="card"><h2>Topic Coverage Timeline</h2>${ganttSvg}</section>` : ""}
  <section class="card">
    <h2>Exam Readiness Summary</h2>
    <table><thead><tr><th>Exam</th><th>Day</th><th>Study Time</th><th>Weighted Recall</th><th>Min Topic Recall</th></tr></thead><tbody>${examRows}</tbody></table>
  </section>
  <section class="card">
    <h2>Diagnostics</h2>
    <table><thead><tr><th>Severity</th><th>Kind</th><th>Day</th><th>Detail &amp; Remediation</th></tr></thead><tbody>${issueRows}</tbody></table>
  </section>
  <section class="card">
    <h2>Sessions (first ${Math.min(60, blocks.length)} of ${blocks.length})</h2>
    <table><thead><tr><th>Day</th><th>Time</th><th>Topic</th><th>Duration</th><th>Exam</th></tr></thead><tbody>${sessionRows}</tbody></table>
  </section>
</div>
</body>
</html>`;
}
