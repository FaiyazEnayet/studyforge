/**
 * Terminal UI helpers: aligned ASCII/Unicode tables, inline sparklines,
 * and compact month-grid calendar renderer.
 */

const SPARK_BLOCKS = ["\u2581", "\u2582", "\u2583", "\u2584", "\u2585", "\u2586", "\u2587", "\u2588"];

export interface AnsiTableColumn {
  readonly key: string;
  readonly header: string;
  readonly align?: "left" | "right";
  readonly maxWidth?: number;
}

function truncateText(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  if (maxLen <= 3) return text.slice(0, maxLen);
  return `${text.slice(0, maxLen - 3)}...`;
}

/**
 * Render a Unicode sparkline string from numeric values.
 */
export function renderUnicodeSparkline(values: readonly number[]): string {
  if (values.length === 0) return "";
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min;
  if (span < 1e-12) {
    return SPARK_BLOCKS[3]!.repeat(values.length);
  }
  return values
    .map((v) => {
      const idx = Math.round(((v - min) / span) * (SPARK_BLOCKS.length - 1));
      return SPARK_BLOCKS[Math.max(0, Math.min(SPARK_BLOCKS.length - 1, idx))]!;
    })
    .join("");
}

/**
 * Render an aligned plain-text table suitable for terminals or Markdown logs.
 */
export function renderTerminalTable(
  columns: readonly AnsiTableColumn[],
  rows: readonly Readonly<Record<string, string | number | boolean>>[],
): string {
  if (columns.length === 0) return "";
  const widths = columns.map((col) => {
    const cap = col.maxWidth ?? 40;
    let w = col.header.length;
    for (const r of rows) {
      const cell = String(r[col.key] ?? "");
      w = Math.max(w, cell.length);
    }
    return Math.min(cap, Math.max(col.header.length, w));
  });

  const pad = (text: string, width: number, align: "left" | "right" = "left") => {
    const clipped = truncateText(text, width);
    return align === "right" ? clipped.padStart(width) : clipped.padEnd(width);
  };

  const sep = `+${widths.map((w) => "-".repeat(w + 2)).join("+")}+`;
  const headerLine = `| ${columns.map((c, i) => pad(c.header, widths[i]!, c.align)).join(" | ")} |`;
  const bodyLines = rows.map(
    (r) =>
      `| ${columns
        .map((c, i) => pad(String(r[c.key] ?? ""), widths[i]!, c.align))
        .join(" | ")} |`,
  );

  return [sep, headerLine, sep, ...bodyLines, sep].join("\n");
}

/**
 * Render a compact ASCII month calendar highlighting study-active dates.
 */
export function renderMonthCalendarGrid(
  year: number,
  month: number, // 1..12
  highlightedDays: readonly number[] = [],
): string {
  const firstWeekday = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const marks = new Set(highlightedDays);
  const title = `${year}-${String(month).padStart(2, "0")}`;
  const header = `    ${title}\nSu Mo Tu We Th Fr Sa`;
  const cells: string[] = [];

  for (let i = 0; i < firstWeekday; i++) {
    cells.push("  ");
  }
  for (let d = 1; d <= daysInMonth; d++) {
    const str = String(d).padStart(2, " ");
    cells.push(marks.has(d) ? `*${d < 10 ? String(d) : String(d).slice(-1)}` : str);
  }

  const lines: string[] = [header];
  for (let i = 0; i < cells.length; i += 7) {
    lines.push(cells.slice(i, i + 7).join(" "));
  }
  return lines.join("\n");
}
