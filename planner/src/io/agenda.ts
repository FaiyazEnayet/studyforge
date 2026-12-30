/**
 * Printable plain-text and HTML agenda layout generators.
 */

import { addDays, formatDuration, formatMinutesAsClock, formatShortDate, parseIsoDate } from "../core/clock.js";
import type { ScheduledBlock } from "../core/types.js";
import { blockDurationMinutes, compareBlocks } from "../core/validation.js";
import { escapeXml } from "../render/svg_primitives.js";

/**
 * Render a compact plain-text daily agenda suitable for terminal or pocket printing.
 */
export function renderTextAgenda(
  blocks: readonly ScheduledBlock[],
  day0Iso = "2026-10-01",
  title = "StudyForge Agenda",
): string {
  const day0 = parseIsoDate(day0Iso);
  const byDay = new Map<number, ScheduledBlock[]>();
  for (const blk of blocks) {
    const arr = byDay.get(blk.dayIndex);
    if (arr) arr.push(blk);
    else byDay.set(blk.dayIndex, [blk]);
  }

  const lines: string[] = [title, "=".repeat(title.length), ""];
  for (const day of [...byDay.keys()].sort((a, b) => a - b)) {
    const sorted = [...(byDay.get(day) ?? [])].sort(compareBlocks);
    const total = sorted.reduce((acc, b) => acc + blockDurationMinutes(b), 0);
    lines.push(`Day ${day} (${formatShortDate(addDays(day0, day))}) | ${formatDuration(total)}`);
    lines.push("-".repeat(48));
    for (const b of sorted) {
      const clock = `${formatMinutesAsClock(b.startMinute)}-${formatMinutesAsClock(b.endMinute)}`;
      const status = b.completed ? "[x]" : "[ ]";
      lines.push(`  ${status} ${clock}  ${b.label ?? b.topicId} (${blockDurationMinutes(b)}m)`);
    }
    lines.push("");
  }
  return `${lines.join("\n").trimEnd()}\n`;
}

/**
 * Render a print-optimized HTML agenda sheet with clean `@media print` rules.
 */
export function renderPrintableAgendaHtml(
  blocks: readonly ScheduledBlock[],
  day0Iso = "2026-10-01",
  title = "Printable Study Agenda",
): string {
  const day0 = parseIsoDate(day0Iso);
  const byDay = new Map<number, ScheduledBlock[]>();
  for (const blk of blocks) {
    const arr = byDay.get(blk.dayIndex);
    if (arr) arr.push(blk);
    else byDay.set(blk.dayIndex, [blk]);
  }

  const daySections = [...byDay.keys()]
    .sort((a, b) => a - b)
    .map((day) => {
      const sorted = [...(byDay.get(day) ?? [])].sort(compareBlocks);
      const total = sorted.reduce((acc, b) => acc + blockDurationMinutes(b), 0);
      const rows = sorted
        .map(
          (b) =>
            `<tr><td class="chk">${b.completed ? "&#9745;" : "&#9744;"}</td><td class="time">${formatMinutesAsClock(b.startMinute)}-${formatMinutesAsClock(b.endMinute)}</td><td>${escapeXml(b.label ?? b.topicId)}</td><td class="dur">${blockDurationMinutes(b)}m</td><td class="exam">${escapeXml(b.examId ?? "")}</td></tr>`,
        )
        .join("\n");
      return `<section class="day-card"><h2>Day ${day} (${escapeXml(formatShortDate(addDays(day0, day)))}) <span>${formatDuration(total)}</span></h2><table><tbody>${rows}</tbody></table></section>`;
    })
    .join("\n");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${escapeXml(title)}</title>
<style>
  body { font-family: system-ui, sans-serif; color: #111; margin: 24px; line-height: 1.4; }
  h1 { font-size: 20px; margin: 0 0 16px; border-bottom: 2px solid #222; padding-bottom: 6px; }
  .day-card { break-inside: avoid; margin-bottom: 16px; border: 1px solid #ccc; border-radius: 6px; padding: 10px 12px; }
  .day-card h2 { font-size: 14px; margin: 0 0 8px; display: flex; justify-content: space-between; }
  table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
  td { padding: 4px 6px; border-top: 1px solid #eee; }
  .chk { width: 22px; }
  .time { width: 92px; font-family: ui-monospace, monospace; }
  .dur { width: 48px; text-align: right; }
  .exam { width: 140px; color: #555; font-size: 11px; text-align: right; }
  @media print { body { margin: 10mm; } .day-card { border-color: #999; } }
</style>
</head>
<body>
<h1>${escapeXml(title)}</h1>
${daySections || "<p>No scheduled sessions.</p>"}
</body>
</html>`;
}
