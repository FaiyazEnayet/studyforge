/**
 * Pure TypeScript SVG data visualization builders: sparklines,
 * box-and-whisker distribution plots, and Sankey study-flow diagrams.
 */

function esc(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

/**
 * Render a compact inline SVG sparkline with optional endpoint marker.
 */
export function renderSparklineSvg(
  values: readonly number[],
  options?: { readonly width?: number; readonly height?: number; readonly color?: string },
): string {
  const w = Math.max(40, options?.width ?? 160);
  const h = Math.max(16, options?.height ?? 36);
  const color = options?.color ?? "#2563eb";
  if (values.length === 0) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"></svg>`;
  }

  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = Math.max(1e-6, max - min);
  const pad = 4;
  const stepX = values.length > 1 ? (w - pad * 2) / (values.length - 1) : 0;

  const pts = values.map((v, i) => {
    const x = pad + i * stepX;
    const y = h - pad - ((v - min) / span) * (h - pad * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const last = pts[pts.length - 1]!.split(",");

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="Sparkline">`,
    `  <polyline points="${pts.join(" ")}" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`,
    `  <circle cx="${last[0]}" cy="${last[1]}" r="2.5" fill="${color}"/>`,
    `</svg>`,
  ].join("\n");
}

export interface BoxPlotGroup {
  readonly label: string;
  readonly values: readonly number[];
}

/**
 * Render a horizontal SVG box-and-whisker plot comparing distributions.
 */
export function renderBoxPlotSvg(
  groups: readonly BoxPlotGroup[],
  options?: { readonly width?: number; readonly rowHeight?: number; readonly title?: string },
): string {
  const w = Math.max(260, options?.width ?? 480);
  const rowH = Math.max(28, options?.rowHeight ?? 36);
  const title = options?.title ?? "Distribution Comparison";
  const allVals = groups.flatMap((g) => g.values);
  const min = allVals.length > 0 ? Math.min(...allVals) : 0;
  const max = allVals.length > 0 ? Math.max(...allVals) : 100;
  const span = Math.max(1e-6, max - min);

  const labelW = 110;
  const padR = 20;
  const plotW = w - labelW - padR;
  const h = 44 + groups.length * rowH;
  const mapX = (v: number): number => labelW + ((v - min) / span) * plotW;

  const q = (sorted: readonly number[], p: number): number =>
    sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)))]!;

  const rows = groups.map((g, idx) => {
    const cy = 40 + idx * rowH + rowH / 2;
    if (g.values.length === 0) return "";
    const s = [...g.values].sort((a, b) => a - b);
    const xMin = mapX(s[0]!);
    const xQ1 = mapX(q(s, 0.25));
    const xMed = mapX(q(s, 0.5));
    const xQ3 = mapX(q(s, 0.75));
    const xMax = mapX(s[s.length - 1]!);
    return [
      `  <text x="12" y="${(cy + 4).toFixed(1)}" font-family="system-ui, sans-serif" font-size="11" fill="#334155">${esc(g.label)}</text>`,
      `  <line x1="${xMin.toFixed(1)}" y1="${cy.toFixed(1)}" x2="${xMax.toFixed(1)}" y2="${cy.toFixed(1)}" stroke="#64748b" stroke-width="1.5"/>`,
      `  <rect x="${xQ1.toFixed(1)}" y="${(cy - 8).toFixed(1)}" width="${Math.max(2, xQ3 - xQ1).toFixed(1)}" height="16" rx="2" fill="#dbeafe" stroke="#2563eb" stroke-width="1.5"/>`,
      `  <line x1="${xMed.toFixed(1)}" y1="${(cy - 8).toFixed(1)}" x2="${xMed.toFixed(1)}" y2="${(cy + 8).toFixed(1)}" stroke="#1e40af" stroke-width="2"/>`,
    ].join("\n");
  });

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="${esc(title)}">`,
    `  <rect width="${w}" height="${h}" rx="8" fill="#ffffff" stroke="#e2e8f0"/>`,
    `  <text x="12" y="22" font-family="system-ui, sans-serif" font-size="13" font-weight="600" fill="#0f172a">${esc(title)}</text>`,
    ...rows,
    `</svg>`,
  ].join("\n");
}

export interface SankeyFlow {
  readonly source: string;
  readonly target: string;
  readonly value: number;
}

/**
 * Render a clean two-column SVG Sankey diagram illustrating time allocation
 * from study categories to topics or exam goals.
 */
export function renderSankeySvg(
  flows: readonly SankeyFlow[],
  options?: { readonly width?: number; readonly height?: number; readonly title?: string },
): string {
  const w = Math.max(300, options?.width ?? 520);
  const h = Math.max(180, options?.height ?? 260);
  const title = options?.title ?? "Study Flow";

  const leftTotals = new Map<string, number>();
  const rightTotals = new Map<string, number>();
  for (const f of flows) {
    if (f.value <= 0) continue;
    leftTotals.set(f.source, (leftTotals.get(f.source) ?? 0) + f.value);
    rightTotals.set(f.target, (rightTotals.get(f.target) ?? 0) + f.value);
  }

  const totalFlow = Math.max(1, [...leftTotals.values()].reduce((a, b) => a + b, 0));
  const usableH = h - 60;
  const xLeft = 110;
  const xRight = w - 125;

  const leftY = new Map<string, { y: number; h: number; cursor: number }>();
  let cy = 40;
  for (const [k, val] of leftTotals.entries()) {
    const bh = Math.max(8, (val / totalFlow) * usableH);
    leftY.set(k, { y: cy, h: bh, cursor: cy });
    cy += bh + 6;
  }

  const rightY = new Map<string, { y: number; h: number; cursor: number }>();
  cy = 40;
  for (const [k, val] of rightTotals.entries()) {
    const bh = Math.max(8, (val / totalFlow) * usableH);
    rightY.set(k, { y: cy, h: bh, cursor: cy });
    cy += bh + 6;
  }

  const paths: string[] = [];
  for (const f of flows) {
    const l = leftY.get(f.source);
    const r = rightY.get(f.target);
    if (!l || !r || f.value <= 0) continue;
    const thick = Math.max(2, (f.value / totalFlow) * usableH);
    const y1 = l.cursor + thick / 2;
    const y2 = r.cursor + thick / 2;
    l.cursor += thick;
    r.cursor += thick;
    const mx = (xLeft + xRight) / 2;
    paths.push(
      `  <path d="M ${xLeft + 12} ${y1.toFixed(1)} C ${mx.toFixed(1)} ${y1.toFixed(1)}, ${mx.toFixed(1)} ${y2.toFixed(1)}, ${xRight} ${y2.toFixed(1)}" fill="none" stroke="#3b82f6" stroke-opacity="0.35" stroke-width="${thick.toFixed(1)}"/>`,
    );
  }

  const leftNodes = [...leftY.entries()].map(([label, pos]) =>
    `  <rect x="${xLeft}" y="${pos.y.toFixed(1)}" width="12" height="${pos.h.toFixed(1)}" rx="2" fill="#1d4ed8"/><text x="${xLeft - 6}" y="${(pos.y + pos.h / 2 + 4).toFixed(1)}" text-anchor="end" font-family="system-ui, sans-serif" font-size="11" fill="#334155">${esc(label)}</text>`,
  );
  const rightNodes = [...rightY.entries()].map(([label, pos]) =>
    `  <rect x="${xRight}" y="${pos.y.toFixed(1)}" width="12" height="${pos.h.toFixed(1)}" rx="2" fill="#059669"/><text x="${xRight + 18}" y="${(pos.y + pos.h / 2 + 4).toFixed(1)}" font-family="system-ui, sans-serif" font-size="11" fill="#334155">${esc(label)}</text>`,
  );

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="${esc(title)}">`,
    `  <rect width="${w}" height="${h}" rx="8" fill="#ffffff" stroke="#e2e8f0"/>`,
    `  <text x="14" y="22" font-family="system-ui, sans-serif" font-size="13" font-weight="600" fill="#0f172a">${esc(title)}</text>`,
    ...paths,
    ...leftNodes,
    ...rightNodes,
    `</svg>`,
  ].join("\n");
}
