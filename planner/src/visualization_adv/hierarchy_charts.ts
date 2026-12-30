/**
 * Hierarchical and spatial SVG chart builders:
 * slice-and-dice treemap, radial sunburst chart, and grid choropleth heatmap.
 */

export interface HierarchyLeaf {
  readonly id: string;
  readonly label: string;
  readonly value: number;
  readonly color?: string;
}

export interface HierarchyGroup {
  readonly id: string;
  readonly label: string;
  readonly children: readonly HierarchyLeaf[];
  readonly color?: string;
}

export interface TreemapRect {
  readonly id: string;
  readonly label: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly value: number;
  readonly color: string;
}

function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const DEFAULT_PALETTE = ["#2563eb", "#0891b2", "#16a34a", "#d97706", "#7c3aed", "#dc2626"];

/**
 * Compute slice-and-dice treemap rectangle coordinates for study topic allocation.
 */
export function computeTreemapRects(
  items: readonly HierarchyLeaf[],
  width = 520,
  height = 280
): TreemapRect[] {
  const positive = items.filter((it) => it.value > 0).slice().sort((a, b) => b.value - a.value);
  const total = positive.reduce((s, it) => s + it.value, 0);
  if (positive.length === 0 || total <= 0) return [];

  const rects: TreemapRect[] = [];
  const subdivide = (
    subset: readonly HierarchyLeaf[],
    x: number,
    y: number,
    w: number,
    h: number,
    colorOffset: number
  ): void => {
    if (subset.length === 0) return;
    if (subset.length === 1) {
      const item = subset[0]!;
      rects.push({
        id: item.id,
        label: item.label,
        x,
        y,
        w,
        h,
        value: item.value,
        color: item.color ?? DEFAULT_PALETTE[colorOffset % DEFAULT_PALETTE.length]!,
      });
      return;
    }

    const subTotal = subset.reduce((s, it) => s + it.value, 0);
    let acc = 0;
    let splitIdx = 1;
    for (let i = 0; i < subset.length - 1; i++) {
      acc += subset[i]!.value;
      if (acc >= subTotal * 0.5) {
        splitIdx = i + 1;
        break;
      }
      splitIdx = i + 1;
    }
    const left = subset.slice(0, splitIdx);
    const right = subset.slice(splitIdx);
    const ratio = left.reduce((s, it) => s + it.value, 0) / subTotal;

    if (w >= h) {
      const lw = w * ratio;
      subdivide(left, x, y, lw, h, colorOffset);
      subdivide(right, x + lw, y, w - lw, h, colorOffset + left.length);
    } else {
      const lh = h * ratio;
      subdivide(left, x, y, w, lh, colorOffset);
      subdivide(right, x, y + lh, w, h - lh, colorOffset + left.length);
    }
  };

  subdivide(positive, 0, 0, width, height, 0);
  return rects;
}

export function renderTreemapSvg(
  items: readonly HierarchyLeaf[],
  width = 520,
  height = 280,
  title = "Study Allocation Treemap"
): string {
  const rects = computeTreemapRects(items, width, height);
  const parts = [
    `<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeXml(title)}" xmlns="http://www.w3.org/2000/svg">`,
    `<title>${escapeXml(title)}</title>`,
  ];
  for (const r of rects) {
    parts.push(
      `<rect x="${r.x.toFixed(1)}" y="${r.y.toFixed(1)}" width="${Math.max(0, r.w - 2).toFixed(1)}" height="${Math.max(0, r.h - 2).toFixed(1)}" rx="4" fill="${r.color}" opacity="0.9"><title>${escapeXml(r.label)}: ${r.value}</title></rect>`
    );
    if (r.w > 54 && r.h > 26) {
      parts.push(
        `<text x="${(r.x + 8).toFixed(1)}" y="${(r.y + 18).toFixed(1)}" font-family="system-ui, sans-serif" font-size="11" fill="#ffffff" font-weight="600">${escapeXml(r.label)}</text>`
      );
    }
  }
  parts.push(`</svg>`);
  return parts.join("");
}

function arcPath(
  cx: number,
  cy: number,
  rInner: number,
  rOuter: number,
  startAng: number,
  endAng: number
): string {
  const large = endAng - startAng > Math.PI ? 1 : 0;
  const x0 = cx + rOuter * Math.cos(startAng);
  const y0 = cy + rOuter * Math.sin(startAng);
  const x1 = cx + rOuter * Math.cos(endAng);
  const y1 = cy + rOuter * Math.sin(endAng);
  const x2 = cx + rInner * Math.cos(endAng);
  const y2 = cy + rInner * Math.sin(endAng);
  const x3 = cx + rInner * Math.cos(startAng);
  const y3 = cy + rInner * Math.sin(startAng);
  return `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${rOuter} ${rOuter} 0 ${large} 1 ${x1.toFixed(2)} ${y1.toFixed(2)} L ${x2.toFixed(2)} ${y2.toFixed(2)} A ${rInner} ${rInner} 0 ${large} 0 ${x3.toFixed(2)} ${y3.toFixed(2)} Z`;
}

/**
 * Render a two-ring sunburst SVG chart for grouped curriculum hours.
 */
export function renderSunburstSvg(
  groups: readonly HierarchyGroup[],
  size = 280,
  title = "Curriculum Sunburst"
): string {
  const cx = size / 2;
  const cy = size / 2;
  const total = groups.reduce(
    (sum, g) => sum + g.children.reduce((s, c) => s + Math.max(0, c.value), 0),
    0
  );
  const parts = [
    `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" role="img" aria-label="${escapeXml(title)}" xmlns="http://www.w3.org/2000/svg">`,
    `<title>${escapeXml(title)}</title>`,
  ];
  if (total <= 0) {
    parts.push(`</svg>`);
    return parts.join("");
  }

  let angle = -Math.PI / 2;
  groups.forEach((g, gi) => {
    const gVal = g.children.reduce((s, c) => s + Math.max(0, c.value), 0);
    if (gVal <= 0) return;
    const sweep = (gVal / total) * 2 * Math.PI;
    const color = g.color ?? DEFAULT_PALETTE[gi % DEFAULT_PALETTE.length]!;
    parts.push(
      `<path d="${arcPath(cx, cy, size * 0.16, size * 0.30, angle, angle + sweep - 0.01)}" fill="${color}"><title>${escapeXml(g.label)}: ${gVal}</title></path>`
    );

    let childAng = angle;
    for (const c of g.children) {
      if (c.value <= 0) continue;
      const cSweep = (c.value / total) * 2 * Math.PI;
      parts.push(
        `<path d="${arcPath(cx, cy, size * 0.31, size * 0.45, childAng, childAng + cSweep - 0.01)}" fill="${c.color ?? color}" opacity="0.72"><title>${escapeXml(c.label)}: ${c.value}</title></path>`
      );
      childAng += cSweep;
    }
    angle += sweep;
  });

  parts.push(`</svg>`);
  return parts.join("");
}

/**
 * Render a choropleth-style grid intensity matrix SVG for mastery or activity.
 */
export function renderChoroplethGridSvg(
  matrix: readonly (readonly number[])[],
  cellSize = 24,
  title = "Mastery Intensity Grid"
): string {
  const rows = matrix.length;
  const cols = matrix[0]?.length ?? 0;
  const width = cols * cellSize;
  const height = rows * cellSize;
  let maxVal = 0;
  for (const row of matrix) {
    for (const v of row) if (v > maxVal) maxVal = v;
  }

  const parts = [
    `<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeXml(title)}" xmlns="http://www.w3.org/2000/svg">`,
    `<title>${escapeXml(title)}</title>`,
  ];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const v = matrix[r]?.[c] ?? 0;
      const ratio = maxVal > 0 ? Math.max(0, Math.min(1, v / maxVal)) : 0;
      const color =
        ratio === 0 ? "#e2e8f0" : ratio < 0.33 ? "#93c5fd" : ratio < 0.66 ? "#3b82f6" : "#1d4ed8";
      parts.push(
        `<rect x="${c * cellSize}" y="${r * cellSize}" width="${cellSize - 2}" height="${cellSize - 2}" rx="3" fill="${color}"><title>R${r + 1}C${c + 1}: ${v}</title></rect>`
      );
    }
  }
  parts.push(`</svg>`);
  return parts.join("");
}
