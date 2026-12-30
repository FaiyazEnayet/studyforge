/**
 * Composite HTML dashboard assembler combining KPI cards, heatmap SVG,
 * mastery radar SVG, and theme CSS variables.
 */

import { diagnoseSchedule } from "../diagnostics/diagnostics.js";
import type { ScheduledBlock } from "../core/types.js";
import { renderStudyHeatmapSvg } from "./heatmap.js";
import { renderMasteryRadarSvg, type RadarAxis } from "./radar.js";
import { themeToCssVars, WIDGET_THEMES, type WidgetTheme } from "./themes.js";

export interface DashboardOptions {
  readonly title: string;
  readonly theme?: WidgetTheme;
  readonly masteryAxes?: readonly RadarAxis[];
  readonly heatmapWeeks?: number;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/**
 * Render a standalone, zero-JS HTML dashboard embedding themed SVG widgets.
 */
export function renderCompositeDashboardHtml(
  blocks: readonly ScheduledBlock[],
  options: DashboardOptions,
): string {
  const theme = options.theme ?? WIDGET_THEMES.editorial_light!;
  const report = diagnoseSchedule(blocks);
  const completedCount = blocks.filter((b) => b.completed).length;
  const completionPct =
    blocks.length > 0 ? Math.round((completedCount / blocks.length) * 100) : 0;

  const heatmapSvg = renderStudyHeatmapSvg(blocks, {
    weeks: options.heatmapWeeks ?? 10,
    theme,
    title: "Weekly Study Intensity",
  });

  const axes: readonly RadarAxis[] =
    options.masteryAxes && options.masteryAxes.length >= 3
      ? options.masteryAxes
      : buildFallbackAxes(blocks);

  const radarSvg = renderMasteryRadarSvg(axes, {
    theme,
    title: "Topic Coverage Radar",
  });

  const kpis = [
    { label: "Total Hours", value: `${(report.totalMinutes / 60).toFixed(1)}h` },
    { label: "Active Days", value: String(report.activeDays) },
    { label: "Completion", value: `${completionPct}%` },
    { label: "Issues", value: String(report.issues.length) },
  ];

  const kpiCards = kpis
    .map(
      (k) =>
        `<div class="sf-card"><div class="sf-kpi-label">${escapeHtml(k.label)}</div><div class="sf-kpi-value">${escapeHtml(k.value)}</div></div>`,
    )
    .join("\n      ");

  return [
    `<!DOCTYPE html>`,
    `<html lang="en">`,
    `<head>`,
    `  <meta charset="utf-8"/>`,
    `  <meta name="viewport" content="width=device-width, initial-scale=1"/>`,
    `  <title>${escapeHtml(options.title)}</title>`,
    `  <style>`,
    themeToCssVars(theme),
    `    body { margin: 0; font-family: system-ui, sans-serif; background: var(--sf-bg); color: var(--sf-text); padding: 24px; }`,
    `    .sf-wrap { max-width: 1040px; margin: 0 auto; display: grid; gap: 18px; }`,
    `    .sf-kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 12px; }`,
    `    .sf-card { background: var(--sf-surface); border: 1px solid var(--sf-border); border-radius: 10px; padding: 14px 16px; }`,
    `    .sf-kpi-label { font-size: 12px; color: var(--sf-text-muted); margin-bottom: 4px; }`,
    `    .sf-kpi-value { font-size: 24px; font-weight: 700; color: var(--sf-text); }`,
    `    .sf-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: 16px; align-items: start; }`,
    `  </style>`,
    `</head>`,
    `<body>`,
    `  <main class="sf-wrap">`,
    `    <h1>${escapeHtml(options.title)}</h1>`,
    `    <section class="sf-kpis">`,
    `      ${kpiCards}`,
    `    </section>`,
    `    <section class="sf-grid">`,
    `      <div class="sf-card">${heatmapSvg}</div>`,
    `      <div class="sf-card">${radarSvg}</div>`,
    `    </section>`,
    `  </main>`,
    `</body>`,
    `</html>`,
  ].join("\n");
}

function buildFallbackAxes(blocks: readonly ScheduledBlock[]): RadarAxis[] {
  const totals = new Map<string, number>();
  let max = 1;
  for (const b of blocks) {
    if (b.kind === "break") continue;
    const next = (totals.get(b.topicId) ?? 0) + Math.max(0, b.endMinute - b.startMinute);
    totals.set(b.topicId, next);
    if (next > max) max = next;
  }
  const entries = [...totals.entries()].slice(0, 6);
  while (entries.length < 3) {
    entries.push([`Slot ${entries.length + 1}`, 0]);
  }
  return entries.map(([label, minutes]) => ({
    label,
    value: minutes / max,
    target: 0.75,
  }));
}
