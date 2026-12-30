/**
 * CSV and Markdown invoice/summary formatters for focused and billable time entries.
 */

import type { ProjectTimeSummary, TimeLedgerEntry } from "./ledger.js";

function escapeCsvCell(val: string | number | boolean): string {
  const s = String(val);
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function formatTimeLedgerCsv(entries: readonly TimeLedgerEntry[]): string {
  const header = "id,date,project,category,minutes,billable,hourly_rate,note";
  const rows = entries.map((e) =>
    [
      escapeCsvCell(e.id),
      escapeCsvCell(e.dateIso),
      escapeCsvCell(e.project),
      escapeCsvCell(e.category),
      escapeCsvCell(e.minutes),
      escapeCsvCell(e.billable),
      escapeCsvCell(e.hourlyRate ?? 0),
      escapeCsvCell(e.note ?? ""),
    ].join(","),
  );
  return [header, ...rows].join("\n");
}

export function formatInvoiceMarkdown(
  title: string,
  summaries: readonly ProjectTimeSummary[],
  currency = "USD",
): string {
  const totalMinutes = summaries.reduce((s, r) => s + r.totalMinutes, 0);
  const totalAmount = summaries.reduce((s, r) => s + r.totalAmount, 0);
  const lines = [
    `# ${title}`,
    "",
    "| Project | Total Hours | Billable Hours | Amount |",
    "| --- | ---: | ---: | ---: |",
    ...summaries.map(
      (r) =>
        `| ${r.project} | ${(r.totalMinutes / 60).toFixed(2)} | ${(r.billableMinutes / 60).toFixed(2)} | ${currency} ${r.totalAmount.toFixed(2)} |`,
    ),
    "",
    `Total Hours: ${(totalMinutes / 60).toFixed(2)}`,
    `Total Due: ${currency} ${totalAmount.toFixed(2)}`,
  ];
  return lines.join("\n");
}
