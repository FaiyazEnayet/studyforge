/**
 * Pure TypeScript SVG study-intensity heatmap widget (GitHub-style daily grid).
 */

import type { ScheduledBlock } from "../core/types.js";
import { WIDGET_THEMES, type WidgetTheme } from "./themes.js";

export interface HeatmapOptions {
  readonly weeks?: number;
  readonly cellSize?: number;
  readonly cellGap?: number;
  readonly title?: string;
  readonly theme?: WidgetTheme;
}

function escapeXml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/**
 * Aggregate daily study minutes and pick a quantized color bucket (0..4).
 */
export function computeHeatmapBuckets(
  blocks: readonly ScheduledBlock[],
  totalDays: number,
): Array<{ readonly dayIndex: number; readonly minutes: number; readonly level: 0 | 1 | 2 | 3 | 4 }> {
  const byDay = new Map<number, number>();
  let maxMinutes = 0;

  for (const b of blocks) {
    if (b.kind === "break") continue;
    const dur = Math.max(0, b.endMinute - b.startMinute);
    const next = (byDay.get(b.dayIndex) ?? 0) + dur;
    byDay.set(b.dayIndex, next);
    if (next > maxMinutes) maxMinutes = next;
  }

  const out: Array<{ dayIndex: number; minutes: number; level: 0 | 1 | 2 | 3 | 4 }> = [];
  for (let d = 0; d < totalDays; d += 1) {
    const minutes = byDay.get(d) ?? 0;
    let level: 0 | 1 | 2 | 3 | 4 = 0;
    if (minutes > 0 && maxMinutes > 0) {
      const ratio = minutes / maxMinutes;
      if (ratio >= 0.75) level = 4;
      else if (ratio >= 0.5) level = 3;
      else if (ratio >= 0.25) level = 2;
      else level = 1;
    }
    out.push({ dayIndex: d, minutes, level });
  }
  return out;
}

/**
 * Render a responsive SVG study intensity heatmap.
 */
export function renderStudyHeatmapSvg(
  blocks: readonly ScheduledBlock[],
  options?: HeatmapOptions,
): string {
  const weeks = Math.max(1, Math.min(52, Math.floor(options?.weeks ?? 12)));
  const cellSize = Math.max(8, Math.floor(options?.cellSize ?? 14));
  const cellGap = Math.max(2, Math.floor(options?.cellGap ?? 3));
  const theme = options?.theme ?? WIDGET_THEMES.editorial_light!;
  const title = options?.title ?? "Study Intensity Heatmap";

  const totalDays = weeks * 7;
  const buckets = computeHeatmapBuckets(blocks, totalDays);

  const padX = 20;
  const padTop = 36;
  const padBottom = 26;
  const width = padX * 2 + weeks * (cellSize + cellGap);
  const height = padTop + 7 * (cellSize + cellGap) + padBottom;

  const rects: string[] = [];
  for (const bucket of buckets) {
    const col = Math.floor(bucket.dayIndex / 7);
    const row = bucket.dayIndex % 7;
    const x = padX + col * (cellSize + cellGap);
    const y = padTop + row * (cellSize + cellGap);
    const fill = theme.heatmapScale[bucket.level] ?? theme.heatmapScale[0]!;
    rects.push(
      `  <rect x="${x}" y="${y}" width="${cellSize}" height="${cellSize}" rx="3" fill="${fill}" stroke="${theme.border}" stroke-width="0.5"><title>Day ${bucket.dayIndex}: ${bucket.minutes} min</title></rect>`,
    );
  }

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${escapeXml(title)}">`,
    `  <rect width="${width}" height="${height}" rx="10" fill="${theme.surface}" stroke="${theme.border}"/>`,
    `  <text x="${padX}" y="22" font-family="system-ui, sans-serif" font-size="13" font-weight="600" fill="${theme.textPrimary}">${escapeXml(title)}</text>`,
    ...rects,
    `  <text x="${padX}" y="${height - 8}" font-family="system-ui, sans-serif" font-size="10" fill="${theme.textSecondary}">Less</text>`,
    ...theme.heatmapScale.map((color, idx) =>
      `  <rect x="${padX + 28 + idx * 14}" y="${height - 17}" width="10" height="10" rx="2" fill="${color}"/>`,
    ),
    `  <text x="${padX + 28 + theme.heatmapScale.length * 14 + 4}" y="${height - 8}" font-family="system-ui, sans-serif" font-size="10" fill="${theme.textSecondary}">More</text>`,
    `</svg>`,
  ].join("\n");
}
