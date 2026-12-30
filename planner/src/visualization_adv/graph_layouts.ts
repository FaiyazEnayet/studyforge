/**
 * Graph SVG layout engines: Fruchterman-Reingold force-directed layout
 * and Sugiyama-style layered DAG layout with barycenter crossing reduction.
 */

export interface LayoutNode {
  readonly id: string;
  readonly label?: string;
}

export interface LayoutEdge {
  readonly from: string;
  readonly to: string;
}

export interface PositionedNode {
  readonly id: string;
  readonly label: string;
  readonly x: number;
  readonly y: number;
  readonly layer?: number;
}

export interface GraphLayoutResult {
  readonly width: number;
  readonly height: number;
  readonly nodes: readonly PositionedNode[];
  readonly edges: readonly LayoutEdge[];
}

function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Compute a deterministic Fruchterman-Reingold force-directed graph layout.
 */
export function layoutForceDirected(
  nodes: readonly LayoutNode[],
  edges: readonly LayoutEdge[],
  options: { width?: number; height?: number; iterations?: number } = {}
): GraphLayoutResult {
  const width = options.width ?? 640;
  const height = options.height ?? 420;
  const iterations = options.iterations ?? 60;
  const n = nodes.length;
  if (n === 0) return { width, height, nodes: [], edges };

  const padding = 48;
  const posX = new Float64Array(n);
  const posY = new Float64Array(n);
  const idToIdx = new Map<string, number>();

  for (let i = 0; i < n; i++) {
    idToIdx.set(nodes[i]!.id, i);
    const angle = (2 * Math.PI * i) / n;
    posX[i] = width / 2 + Math.cos(angle) * (width * 0.3);
    posY[i] = height / 2 + Math.sin(angle) * (height * 0.3);
  }

  const area = Math.max(1, (width - 2 * padding) * (height - 2 * padding));
  const k = Math.sqrt(area / n);
  let temp = Math.min(width, height) * 0.12;

  for (let iter = 0; iter < iterations; iter++) {
    const dispX = new Float64Array(n);
    const dispY = new Float64Array(n);

    // Repulsive forces between all pairs
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const dx = posX[i]! - posX[j]!;
        const dy = posY[i]! - posY[j]!;
        const dist = Math.max(0.01, Math.hypot(dx, dy));
        const force = (k * k) / dist;
        const fx = (dx / dist) * force;
        const fy = (dy / dist) * force;
        dispX[i]! += fx;
        dispY[i]! += fy;
        dispX[j]! -= fx;
        dispY[j]! -= fy;
      }
    }

    // Attractive forces along edges
    for (const e of edges) {
      const u = idToIdx.get(e.from);
      const v = idToIdx.get(e.to);
      if (u === undefined || v === undefined || u === v) continue;
      const dx = posX[u]! - posX[v]!;
      const dy = posY[u]! - posY[v]!;
      const dist = Math.max(0.01, Math.hypot(dx, dy));
      const force = (dist * dist) / k;
      const fx = (dx / dist) * force;
      const fy = (dy / dist) * force;
      dispX[u]! -= fx;
      dispY[u]! -= fy;
      dispX[v]! += fx;
      dispY[v]! += fy;
    }

    for (let i = 0; i < n; i++) {
      const d = Math.hypot(dispX[i]!, dispY[i]!) || 1;
      const step = Math.min(d, temp);
      posX[i] = Math.max(padding, Math.min(width - padding, posX[i]! + (dispX[i]! / d) * step));
      posY[i] = Math.max(padding, Math.min(height - padding, posY[i]! + (dispY[i]! / d) * step));
    }
    temp *= 0.94;
  }

  return {
    width,
    height,
    nodes: nodes.map((nd, i) => ({
      id: nd.id,
      label: nd.label ?? nd.id,
      x: posX[i]!,
      y: posY[i]!,
    })),
    edges,
  };
}

/**
 * Compute a Sugiyama-style layered DAG layout with longest-path layer
 * assignment and barycenter ordering to reduce edge crossings.
 */
export function layoutLayeredDag(
  nodes: readonly LayoutNode[],
  edges: readonly LayoutEdge[],
  options: { width?: number; height?: number } = {}
): GraphLayoutResult {
  const width = options.width ?? 680;
  const height = options.height ?? 380;
  if (nodes.length === 0) return { width, height, nodes: [], edges };

  const inDeg = new Map<string, number>();
  const parents = new Map<string, string[]>();
  const children = new Map<string, string[]>();
  for (const n of nodes) {
    inDeg.set(n.id, 0);
    parents.set(n.id, []);
    children.set(n.id, []);
  }
  for (const e of edges) {
    if (inDeg.has(e.to) && children.has(e.from)) {
      inDeg.set(e.to, (inDeg.get(e.to) ?? 0) + 1);
      children.get(e.from)!.push(e.to);
      parents.get(e.to)!.push(e.from);
    }
  }

  const queue: string[] = nodes.filter((n) => (inDeg.get(n.id) ?? 0) === 0).map((n) => n.id);
  const layerMap = new Map<string, number>();
  for (const id of queue) layerMap.set(id, 0);

  while (queue.length > 0) {
    const u = queue.shift()!;
    const uLayer = layerMap.get(u) ?? 0;
    for (const v of children.get(u) ?? []) {
      layerMap.set(v, Math.max(layerMap.get(v) ?? 0, uLayer + 1));
      const d = (inDeg.get(v) ?? 0) - 1;
      inDeg.set(v, d);
      if (d === 0) queue.push(v);
    }
  }

  const maxLayer = Math.max(0, ...Array.from(layerMap.values()));
  const layers: string[][] = Array.from({ length: maxLayer + 1 }, () => []);
  for (const n of nodes) {
    const l = layerMap.get(n.id) ?? 0;
    layers[l]!.push(n.id);
  }

  // Barycenter crossing reduction sweep
  const orderIdx = new Map<string, number>();
  const updateOrder = (layer: string[]): void => {
    layer.forEach((id, i) => orderIdx.set(id, i));
  };
  layers.forEach((l) => updateOrder(l));
  for (let l = 1; l <= maxLayer; l++) {
    layers[l]!.sort((a, b) => {
      const pa = parents.get(a) ?? [];
      const pb = parents.get(b) ?? [];
      const ba = pa.length > 0 ? pa.reduce((s, p) => s + (orderIdx.get(p) ?? 0), 0) / pa.length : 0;
      const bb = pb.length > 0 ? pb.reduce((s, p) => s + (orderIdx.get(p) ?? 0), 0) / pb.length : 0;
      return ba - bb || a.localeCompare(b);
    });
    updateOrder(layers[l]!);
  }

  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const positioned: PositionedNode[] = [];
  const padX = 64;
  const padY = 52;

  for (let l = 0; l <= maxLayer; l++) {
    const row = layers[l]!;
    const y = maxLayer === 0 ? height / 2 : padY + (l / maxLayer) * (height - 2 * padY);
    row.forEach((id, idx) => {
      const x =
        row.length === 1
          ? width / 2
          : padX + (idx / (row.length - 1)) * (width - 2 * padX);
      const node = nodeById.get(id)!;
      positioned.push({ id, label: node.label ?? id, x, y, layer: l });
    });
  }

  return { width, height, nodes: positioned, edges };
}

/**
 * Render a computed GraphLayoutResult as an accessible standalone SVG diagram.
 */
export function renderGraphLayoutSvg(layout: GraphLayoutResult, title = "Study Dependency Graph"): string {
  const byId = new Map(layout.nodes.map((n) => [n.id, n]));
  const parts: string[] = [
    `<svg width="${layout.width}" height="${layout.height}" viewBox="0 0 ${layout.width} ${layout.height}" role="img" aria-label="${escapeXml(title)}" xmlns="http://www.w3.org/2000/svg">`,
    `<title>${escapeXml(title)}</title>`,
    `<rect x="0" y="0" width="${layout.width}" height="${layout.height}" fill="#f8fafc" rx="10" />`,
    `<g stroke="#64748b" stroke-width="1.6" fill="none">`,
  ];

  for (const e of layout.edges) {
    const a = byId.get(e.from);
    const b = byId.get(e.to);
    if (!a || !b) continue;
    parts.push(`<line x1="${a.x.toFixed(1)}" y1="${a.y.toFixed(1)}" x2="${b.x.toFixed(1)}" y2="${b.y.toFixed(1)}" />`);
  }
  parts.push(`</g><g font-family="system-ui, sans-serif" font-size="11">`);

  for (const n of layout.nodes) {
    parts.push(
      `<circle cx="${n.x.toFixed(1)}" cy="${n.y.toFixed(1)}" r="16" fill="#2563eb" />`,
      `<text x="${n.x.toFixed(1)}" y="${(n.y + 4).toFixed(1)}" text-anchor="middle" fill="#ffffff" font-weight="600">${escapeXml(n.label.slice(0, 6))}</text>`
    );
  }
  parts.push(`</g></svg>`);
  return parts.join("");
}
