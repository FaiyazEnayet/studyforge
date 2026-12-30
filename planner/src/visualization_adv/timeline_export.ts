/**
 * Accessible timeline and Gantt chart SVG/HTML report exporter for
 * study roadmaps, exam prep sprints, and project milestones.
 */

export interface GanttTask {
  readonly id: string;
  readonly label: string;
  readonly startDay: number;
  readonly durationDays: number;
  readonly group?: string;
  readonly progressPct?: number;
  readonly milestone?: boolean;
}

function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Render an accessible SVG Gantt chart with progress fill and milestone diamonds.
 */
export function renderGanttChartSvg(
  tasks: readonly GanttTask[],
  options: { width?: number; rowHeight?: number; title?: string } = {}
): string {
  const width = options.width ?? 760;
  const rowHeight = options.rowHeight ?? 32;
  const title = options.title ?? "Study Roadmap Gantt";
  const labelCol = 190;
  const headerH = 32;
  const height = headerH + Math.max(1, tasks.length) * rowHeight + 16;

  const maxDay = Math.max(
    1,
    ...tasks.map((t) => t.startDay + Math.max(1, t.durationDays))
  );
  const chartW = Math.max(120, width - labelCol - 24);
  const dayToX = (day: number): number => labelCol + (day / maxDay) * chartW;

  const parts: string[] = [
    `<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeXml(title)}" xmlns="http://www.w3.org/2000/svg">`,
    `<title>${escapeXml(title)}</title>`,
    `<rect x="0" y="0" width="${width}" height="${height}" fill="#ffffff" stroke="#cbd5e1" rx="8" />`,
    `<g font-family="system-ui, sans-serif" font-size="11" fill="#475569">`,
  ];

  // Grid ticks
  const tickCount = Math.min(8, maxDay);
  for (let i = 0; i <= tickCount; i++) {
    const day = Math.round((i / tickCount) * maxDay);
    const x = dayToX(day);
    parts.push(
      `<line x1="${x.toFixed(1)}" y1="${headerH - 6}" x2="${x.toFixed(1)}" y2="${height - 10}" stroke="#e2e8f0" />`,
      `<text x="${x.toFixed(1)}" y="20" text-anchor="middle">D${day}</text>`
    );
  }
  parts.push(`</g>`);

  tasks.forEach((task, idx) => {
    const yCenter = headerH + idx * rowHeight + rowHeight / 2;
    const xStart = dayToX(task.startDay);
    const barW = Math.max(8, dayToX(task.startDay + task.durationDays) - xStart);
    const pct = Math.max(0, Math.min(100, task.progressPct ?? 0));

    parts.push(
      `<text x="14" y="${(yCenter + 4).toFixed(1)}" font-family="system-ui, sans-serif" font-size="12" fill="#0f172a">${escapeXml(task.label)}</text>`
    );

    if (task.milestone) {
      const s = 8;
      parts.push(
        `<polygon points="${xStart.toFixed(1)},${(yCenter - s).toFixed(1)} ${(xStart + s).toFixed(1)},${yCenter.toFixed(1)} ${xStart.toFixed(1)},${(yCenter + s).toFixed(1)} ${(xStart - s).toFixed(1)},${yCenter.toFixed(1)}" fill="#d97706"><title>${escapeXml(task.label)} (Day ${task.startDay})</title></polygon>`
      );
    } else {
      parts.push(
        `<rect x="${xStart.toFixed(1)}" y="${(yCenter - 9).toFixed(1)}" width="${barW.toFixed(1)}" height="18" rx="4" fill="#bfdbfe"><title>${escapeXml(task.label)}: Day ${task.startDay}-${task.startDay + task.durationDays} (${pct}%)</title></rect>`,
        `<rect x="${xStart.toFixed(1)}" y="${(yCenter - 9).toFixed(1)}" width="${((barW * pct) / 100).toFixed(1)}" height="18" rx="4" fill="#2563eb" />`
      );
    }
  });

  parts.push(`</svg>`);
  return parts.join("");
}

/**
 * Export a standalone accessible HTML Gantt report with summary table.
 */
export function exportGanttTimelineHtml(
  tasks: readonly GanttTask[],
  title = "Study Timeline Report"
): string {
  const svg = renderGanttChartSvg(tasks, { title });
  const rows = tasks
    .map(
      (t) =>
        `<tr><td>${escapeXml(t.label)}</td><td>${escapeXml(t.group ?? "-")}</td><td>Day ${t.startDay}</td><td>${t.durationDays}d</td><td>${t.progressPct ?? 0}%</td></tr>`
    )
    .join("");

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${escapeXml(title)}</title>
  <style>
    body { font-family: system-ui, sans-serif; max-width: 820px; margin: 0 auto; padding: 24px; color: #0f172a; background: #f8fafc; }
    table { width: 100%; border-collapse: collapse; margin-top: 20px; background: #fff; }
    th, td { border: 1px solid #cbd5e1; padding: 8px 10px; text-align: left; font-size: 0.9rem; }
    th { background: #e2e8f0; }
  </style>
</head>
<body>
  <h1>${escapeXml(title)}</h1>
  ${svg}
  <table>
    <thead><tr><th>Task</th><th>Group</th><th>Start</th><th>Duration</th><th>Progress</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>
</body>
</html>`;
}
