/**
 * Pure TypeScript SVG radar chart widget for comparing topic mastery scores.
 */

import { WIDGET_THEMES, type WidgetTheme } from "./themes.js";

export interface RadarAxis {
  readonly label: string;
  readonly value: number;
  readonly target?: number;
}

export interface RadarChartOptions {
  readonly size?: number;
  readonly title?: string;
  readonly rings?: number;
  readonly theme?: WidgetTheme;
}

function escapeXml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function polarToCartesian(
  cx: number,
  cy: number,
  radius: number,
  angleRad: number,
): readonly [number, number] {
  return [cx + radius * Math.cos(angleRad), cy + radius * Math.sin(angleRad)];
}

/**
 * Render an accessible SVG mastery radar chart with optional target overlay.
 */
export function renderMasteryRadarSvg(
  axes: readonly RadarAxis[],
  options?: RadarChartOptions,
): string {
  const size = Math.max(220, Math.floor(options?.size ?? 320));
  const rings = Math.max(2, Math.min(6, Math.floor(options?.rings ?? 4)));
  const theme = options?.theme ?? WIDGET_THEMES.editorial_light!;
  const title = options?.title ?? "Topic Mastery Radar";

  const cx = size / 2;
  const cy = size / 2 + 10;
  const maxR = size * 0.34;
  const n = Math.max(3, axes.length);

  const lines: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" role="img" aria-label="${escapeXml(title)}">`,
    `  <rect width="${size}" height="${size}" rx="12" fill="${theme.surface}" stroke="${theme.border}"/>`,
    `  <text x="16" y="24" font-family="system-ui, sans-serif" font-size="13" font-weight="600" fill="${theme.textPrimary}">${escapeXml(title)}</text>`,
  ];

  for (let r = 1; r <= rings; r += 1) {
    const rad = (maxR * r) / rings;
    const pts: string[] = [];
    for (let i = 0; i < n; i += 1) {
      const angle = (Math.PI * 2 * i) / n - Math.PI / 2;
      const [x, y] = polarToCartesian(cx, cy, rad, angle);
      pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
    }
    lines.push(
      `  <polygon points="${pts.join(" ")}" fill="none" stroke="${theme.border}" stroke-width="1"/>`,
    );
  }

  for (let i = 0; i < axes.length; i += 1) {
    const axis = axes[i]!;
    const angle = (Math.PI * 2 * i) / n - Math.PI / 2;
    const [x, y] = polarToCartesian(cx, cy, maxR, angle);
    const [lx, ly] = polarToCartesian(cx, cy, maxR + 18, angle);
    lines.push(
      `  <line x1="${cx.toFixed(1)}" y1="${cy.toFixed(1)}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" stroke="${theme.border}" stroke-width="1"/>`,
    );
    lines.push(
      `  <text x="${lx.toFixed(1)}" y="${(ly + 3).toFixed(1)}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="10" fill="${theme.textSecondary}">${escapeXml(axis.label)}</text>`,
    );
  }

  if (axes.length >= 3) {
    const targetPts: string[] = [];
    const valuePts: string[] = [];
    let hasTarget = false;

    for (let i = 0; i < axes.length; i += 1) {
      const axis = axes[i]!;
      const angle = (Math.PI * 2 * i) / n - Math.PI / 2;
      const [vx, vy] = polarToCartesian(cx, cy, maxR * clamp01(axis.value), angle);
      valuePts.push(`${vx.toFixed(1)},${vy.toFixed(1)}`);
      if (axis.target !== undefined) hasTarget = true;
      const [tx, ty] = polarToCartesian(cx, cy, maxR * clamp01(axis.target ?? 0.8), angle);
      targetPts.push(`${tx.toFixed(1)},${ty.toFixed(1)}`);
    }

    if (hasTarget) {
      lines.push(
        `  <polygon points="${targetPts.join(" ")}" fill="none" stroke="${theme.success}" stroke-width="1.5" stroke-dasharray="4 3"/>`,
      );
    }
    lines.push(
      `  <polygon points="${valuePts.join(" ")}" fill="${theme.accent}" fill-opacity="0.22" stroke="${theme.accent}" stroke-width="2"/>`,
    );
  }

  lines.push(`</svg>`);
  return lines.join("\n");
}
