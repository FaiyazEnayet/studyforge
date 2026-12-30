/**
 * Terminal table, JSON, and CSV formatters for CLI output.
 */

import { formatDuration, formatMinutesAsClock } from "../core/clock.js";
import type { ScheduledBlock, ScheduleDiagnosticsReport } from "../core/types.js";
import { blockDurationMinutes } from "../core/validation.js";

/**
 * Render an aligned ASCII table from column headers and string rows.
 */
export function formatTable(
  headers: readonly string[],
  rows: readonly (readonly string[])[],
): string {
  const widths = headers.map((h) => h.length);
  for (const row of rows) {
    for (let i = 0; i < headers.length; i += 1) {
      const len = (row[i] ?? "").length;
      if (len > (widths[i] ?? 0)) widths[i] = len;
    }
  }

  const fmtRow = (cells: readonly string[]): string =>
    cells.map((c, i) => (c ?? "").padEnd(widths[i] ?? 0)).join("  ");

  const sep = widths.map((w) => "-".repeat(w)).join("  ");
  return [fmtRow(headers), sep, ...rows.map(fmtRow)].join("\n");
}

/**
 * Format scheduled blocks as a readable terminal table.
 */
export function formatBlocksTable(blocks: readonly ScheduledBlock[]): string {
  const rows = blocks.map((b) => [
    b.blockId,
    `D${b.dayIndex}`,
    `${formatMinutesAsClock(b.startMinute)}-${formatMinutesAsClock(b.endMinute)}`,
    formatDuration(blockDurationMinutes(b)),
    b.label ?? b.topicId,
    b.examId ?? "",
  ]);
  return formatTable(["ID", "Day", "Time", "Dur", "Topic", "Exam"], rows);
}

/**
 * Format scheduled blocks as RFC 4180 CSV.
 */
export function formatBlocksCsv(blocks: readonly ScheduledBlock[]): string {
  const esc = (s: string): string =>
    /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  const header = "block_id,topic_id,day_index,start_minute,end_minute,duration_minutes,exam_id,deadline_day";
  const lines = blocks.map((b) =>
    [
      esc(b.blockId),
      esc(b.topicId),
      String(b.dayIndex),
      String(b.startMinute),
      String(b.endMinute),
      String(blockDurationMinutes(b)),
      esc(b.examId ?? ""),
      b.deadlineDay !== undefined && b.deadlineDay !== null ? String(b.deadlineDay) : "",
    ].join(","),
  );
  return `${[header, ...lines].join("\n")}\n`;
}

/**
 * Format a ScheduleDiagnosticsReport as concise terminal text.
 */
export function formatDiagnosticsText(report: ScheduleDiagnosticsReport): string {
  const lines = [
    `Blocks: ${report.nBlocks} | Total: ${formatDuration(report.totalMinutes)} | Active days: ${report.activeDays} | Max daily: ${formatDuration(report.maxDailyMinutes)} | Load CV: ${report.dailyLoadCv.toFixed(4)} | Clean: ${report.isClean ? "yes" : "no"}`,
  ];
  if (report.issues.length > 0) {
    lines.push("");
    const rows = report.issues.map((i) => [
      i.severity.toUpperCase(),
      i.kind,
      `D${i.dayIndex}`,
      i.blockIds.join(","),
      i.detail,
    ]);
    lines.push(formatTable(["Severity", "Kind", "Day", "Blocks", "Detail"], rows));
  }
  return lines.join("\n");
}
