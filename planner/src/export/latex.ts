/**
 * LaTeX study-plan and syllabus generator with safe text escaping, booktabs
 * tables, and diagnostic summary sections.
 */

import { formatMinutesAsClock } from "../core/clock.js";
import { diagnoseSchedule } from "../diagnostics/diagnostics.js";
import type { ScheduledBlock } from "../core/types.js";

export interface LatexExportOptions {
  readonly title: string;
  readonly author?: string;
  readonly term?: string;
  readonly standalone?: boolean;
}

/**
 * Escape LaTeX special characters safely for tabular and prose output.
 */
export function escapeLatex(text: string): string {
  return text
    .replaceAll("\\", "\\textbackslash{}")
    .replaceAll("&", "\\&")
    .replaceAll("%", "\\%")
    .replaceAll("$", "\\$")
    .replaceAll("#", "\\#")
    .replaceAll("_", "\\_")
    .replaceAll("{", "\\{")
    .replaceAll("}", "\\}")
    .replaceAll("~", "\\textasciitilde{}")
    .replaceAll("^", "\\textasciicircum{}");
}

/**
 * Generate a clean booktabs LaTeX study schedule document or embeddable body.
 */
export function exportScheduleToLatex(
  blocks: readonly ScheduledBlock[],
  options: LatexExportOptions,
): string {
  const report = diagnoseSchedule(blocks);
  const sorted = [...blocks].sort(
    (a, b) => a.dayIndex - b.dayIndex || a.startMinute - b.startMinute || a.blockId.localeCompare(b.blockId),
  );

  const rows = sorted.map((b) => {
    const start = formatMinutesAsClock(b.startMinute);
    const end = formatMinutesAsClock(b.endMinute);
    const dur = Math.max(0, b.endMinute - b.startMinute);
    const label = escapeLatex(b.label ?? b.topicId);
    const kind = escapeLatex(b.kind ?? "study");
    const status = b.completed ? "Done" : "Planned";
    return `Day ${b.dayIndex} & ${start}--${end} & ${label} & ${kind} & ${dur} min & ${status} \\\\`;
  });

  const body = [
    `\\section*{${escapeLatex(options.title)}}`,
    options.term ? `\\textbf{Term:} ${escapeLatex(options.term)}\\\\` : "",
    `\\textbf{Total Planned:} ${(report.totalMinutes / 60).toFixed(1)} hours across ${report.activeDays} active day(s). `,
    `\\textbf{Diagnostics:} ${report.isClean ? "Clean" : `${report.issues.length} issue(s)`}.`,
    ``,
    `\\begin{table}[htbp]`,
    `\\centering`,
    `\\small`,
    `\\begin{tabular}{ll l l r l}`,
    `\\toprule`,
    `Day & Time & Topic & Kind & Duration & Status \\\\`,
    `\\midrule`,
    ...rows,
    `\\bottomrule`,
    `\\end{tabular}`,
    `\\end{table}`,
  ].filter((line) => line !== "");

  if (options.standalone === false) {
    return body.join("\n");
  }

  return [
    `\\documentclass[11pt]{article}`,
    `\\usepackage[margin=0.8in]{geometry}`,
    `\\usepackage{booktabs}`,
    `\\title{${escapeLatex(options.title)}}`,
    options.author ? `\\author{${escapeLatex(options.author)}}` : `\\author{StudyForge Planner}`,
    `\\date{}`,
    `\\begin{document}`,
    `\\maketitle`,
    ...body,
    `\\end{document}`,
  ].join("\n");
}
