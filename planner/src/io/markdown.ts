/**
 * Rich Markdown study guide, daily checklist, and diagnostics report exporter.
 */

import { addDays, formatDuration, formatMinutesAsClock, formatShortDate, parseIsoDate } from "../core/clock.js";
import type { ScheduledBlock, StudyScenario } from "../core/types.js";
import { blockDurationMinutes, compareBlocks } from "../core/validation.js";
import { diagnoseSchedule } from "../diagnostics/diagnostics.js";
import { explainDiagnosticsReport } from "../diagnostics/explain.js";
import { projectPlanReadiness } from "../forgetting/recall.js";

/**
 * Render a complete Markdown study guide for a scenario and its scheduled blocks.
 */
export function exportStudyGuideMarkdown(
  scenario: StudyScenario,
  blocks: readonly ScheduledBlock[],
  day0Iso = "2026-10-01",
): string {
  const day0 = parseIsoDate(day0Iso);
  const diag = diagnoseSchedule(blocks, { minBreakMinutes: scenario.breakMinutes });
  const explained = explainDiagnosticsReport(diag);
  const readiness = projectPlanReadiness(scenario.exams, blocks);

  const lines: string[] = [
    `# ${scenario.title}`,
    "",
    scenario.description,
    "",
    "## Summary",
    "",
    `- **Health grade**: ${explained.healthGrade}`,
    `- **Total study time**: ${formatDuration(diag.totalMinutes)} across ${diag.activeDays} active day(s)`,
    `- **Daily load CV**: ${diag.dailyLoadCv.toFixed(3)}`,
    `- **Weighted exam recall**: ${(readiness.overallWeightedRecall * 100).toFixed(1)}%`,
    `- **Diagnostic issues**: ${diag.issues.length}`,
    "",
    "## Exam Readiness",
    "",
    "| Exam | Exam Day | Study Time | Weighted Recall | Weakest Topic |",
    "| --- | --- | --- | --- | --- |",
  ];

  for (const exam of readiness.exams) {
    lines.push(
      `| ${exam.examName} | Day ${exam.examDay} | ${formatDuration(exam.totalStudyMinutes)} | ${(exam.weightedRecall * 100).toFixed(1)}% | ${exam.weakestTopicId ?? "none"} |`,
    );
  }

  lines.push("", "## Daily Study Checklist", "");

  const byDay = new Map<number, ScheduledBlock[]>();
  for (const blk of blocks) {
    const arr = byDay.get(blk.dayIndex);
    if (arr) arr.push(blk);
    else byDay.set(blk.dayIndex, [blk]);
  }

  for (const day of [...byDay.keys()].sort((a, b) => a - b)) {
    const label = formatShortDate(addDays(day0, day));
    const dayBlocks = [...(byDay.get(day) ?? [])].sort(compareBlocks);
    const total = dayBlocks.reduce((acc, b) => acc + blockDurationMinutes(b), 0);
    lines.push(`### Day ${day} (${label}) - ${formatDuration(total)}`, "");
    for (const b of dayBlocks) {
      const check = b.completed ? "x" : " ";
      const time = `${formatMinutesAsClock(b.startMinute)}-${formatMinutesAsClock(b.endMinute)}`;
      const examTag = b.examId ? ` [${b.examId}]` : "";
      lines.push(`- [${check}] ${time} (${blockDurationMinutes(b)}m): ${b.label ?? b.topicId}${examTag}`);
    }
    lines.push("");
  }

  if (explained.explained.length > 0) {
    lines.push("## Diagnostics & Remediation", "");
    for (const ex of explained.explained) {
      lines.push(`- **${ex.issue.severity.toUpperCase()} (${ex.issue.kind})**: ${ex.headline}. ${ex.remediation}`);
    }
    lines.push("");
  }

  return `${lines.join("\n").trimEnd()}\n`;
}

/**
 * Render a compact diagnostic briefing in Markdown.
 */
export function exportDiagnosticsMarkdown(blocks: readonly ScheduledBlock[]): string {
  const report = diagnoseSchedule(blocks);
  const explained = explainDiagnosticsReport(report);
  const lines = [
    `## Schedule Diagnostics (Grade ${explained.healthGrade})`,
    "",
    explained.summary,
    "",
  ];
  if (explained.explained.length > 0) {
    lines.push("| Severity | Kind | Day | Detail | Remediation |");
    lines.push("| --- | --- | --- | --- | --- |");
    for (const ex of explained.explained) {
      lines.push(
        `| ${ex.issue.severity} | ${ex.issue.kind} | ${ex.issue.dayIndex} | ${ex.issue.detail} | ${ex.remediation} |`,
      );
    }
  }
  return `${lines.join("\n").trimEnd()}\n`;
}
