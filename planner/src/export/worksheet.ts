/**
 * Standalone printable weekly worksheet HTML generator with checkboxes,
 * Pomodoro dots, and Cornell-style reflection notes sidebar.
 */

import { formatMinutesAsClock } from "../core/clock.js";
import type { ScheduledBlock } from "../core/types.js";

export interface WorksheetOptions {
  readonly title: string;
  readonly weekStartDay?: number;
  readonly subtitle?: string;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/**
 * Render a print-ready weekly study worksheet HTML page (zero JavaScript).
 */
export function renderPrintableWorksheetHtml(
  blocks: readonly ScheduledBlock[],
  options: WorksheetOptions,
): string {
  const startDay = options.weekStartDay ?? 0;
  const endDay = startDay + 6;
  const weekBlocks = blocks
    .filter((b) => b.dayIndex >= startDay && b.dayIndex <= endDay && b.kind !== "break")
    .sort((a, b) => a.dayIndex - b.dayIndex || a.startMinute - b.startMinute);

  const byDay = new Map<number, ScheduledBlock[]>();
  for (let d = startDay; d <= endDay; d += 1) {
    byDay.set(d, []);
  }
  for (const b of weekBlocks) {
    byDay.get(b.dayIndex)?.push(b);
  }

  const daySections = [...byDay.entries()].map(([day, list]) => {
    const items = list.length > 0
      ? list.map((b) => {
          const dur = Math.max(0, b.endMinute - b.startMinute);
          const pomos = Math.max(1, Math.min(8, Math.round(dur / 25)));
          const dots = "o ".repeat(pomos).trim();
          const check = b.completed ? "&#9745;" : "&#9744;";
          return `<li><span class="chk">${check}</span> <strong>${formatMinutesAsClock(b.startMinute)}-${formatMinutesAsClock(b.endMinute)}</strong> ${escapeHtml(b.label ?? b.topicId)} <span class="dots">${dots}</span></li>`;
        }).join("\n        ")
      : `<li class="empty">Rest / buffer day</li>`;

    return [
      `<section class="day">`,
      `  <h3>Day ${day}</h3>`,
      `  <ul>`,
      `    ${items}`,
      `  </ul>`,
      `</section>`,
    ].join("\n");
  }).join("\n");

  return [
    `<!DOCTYPE html>`,
    `<html lang="en">`,
    `<head>`,
    `  <meta charset="utf-8"/>`,
    `  <title>${escapeHtml(options.title)}</title>`,
    `  <style>`,
    `    body { font-family: system-ui, sans-serif; margin: 20px; color: #0f172a; background: #ffffff; }`,
    `    .layout { display: grid; grid-template-columns: 2fr 1fr; gap: 20px; max-width: 1000px; margin: 0 auto; }`,
    `    .day { border: 1px solid #cbd5e1; border-radius: 6px; padding: 10px 12px; margin-bottom: 10px; break-inside: avoid; }`,
    `    .day h3 { margin: 0 0 6px; font-size: 13px; text-transform: uppercase; color: #334155; }`,
    `    ul { list-style: none; padding: 0; margin: 0; font-size: 12px; }`,
    `    li { margin: 4px 0; }`,
    `    .dots { color: #64748b; float: right; font-family: monospace; }`,
    `    .notes { border: 1px solid #cbd5e1; border-radius: 6px; padding: 12px; }`,
    `    .line { border-bottom: 1px solid #e2e8f0; height: 22px; }`,
    `    @media print { body { margin: 0; } }`,
    `  </style>`,
    `</head>`,
    `<body>`,
    `  <header style="max-width:1000px;margin:0 auto 14px;">`,
    `    <h1 style="margin:0;font-size:20px;">${escapeHtml(options.title)}</h1>`,
    options.subtitle ? `    <p style="margin:4px 0 0;color:#475569;font-size:13px;">${escapeHtml(options.subtitle)}</p>` : "",
    `  </header>`,
    `  <div class="layout">`,
    `    <div>${daySections}</div>`,
    `    <aside class="notes">`,
    `      <h3 style="margin-top:0;font-size:13px;text-transform:uppercase;">Key Takeaways &amp; Questions</h3>`,
    `      ${Array.from({ length: 16 }, () => `<div class="line"></div>`).join("\n      ")}`,
    `    </aside>`,
    `  </div>`,
    `</body>`,
    `</html>`,
  ].join("\n");
}
