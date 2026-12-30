import type { WhiteboardScene } from "./scene_graph.js";

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export interface ForceLayoutOptions {
  iterations?: number;
  repulsion?: number;
  springLength?: number;
  springK?: number;
  damping?: number;
}

export function applyForceDirectedLayout(
  scene: WhiteboardScene,
  options: ForceLayoutOptions = {},
): void {
  const iterations = Math.max(1, options.iterations ?? 40);
  const repulsion = options.repulsion ?? 12000;
  const springLength = options.springLength ?? 180;
  const springK = options.springK ?? 0.04;
  const damping = options.damping ?? 0.85;

  const nodes = scene.listNodes();
  const edges = scene.listEdges();
  if (nodes.length <= 1) {
    return;
  }

  const pos = new Map<string, { x: number; y: number; vx: number; vy: number }>();
  for (const n of nodes) {
    pos.set(n.id, {
      x: n.x + n.width / 2,
      y: n.y + n.height / 2,
      vx: 0,
      vy: 0,
    });
  }

  for (let iter = 0; iter < iterations; iter += 1) {
    const forces = new Map<string, { fx: number; fy: number }>();
    for (const n of nodes) {
      forces.set(n.id, { fx: 0, fy: 0 });
    }

    for (let i = 0; i < nodes.length; i += 1) {
      for (let j = i + 1; j < nodes.length; j += 1) {
        const ni = nodes[i]!;
        const nj = nodes[j]!;
        const a = pos.get(ni.id)!;
        const b = pos.get(nj.id)!;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const distSq = Math.max(100, dx * dx + dy * dy);
        const dist = Math.sqrt(distSq);
        const force = repulsion / distSq;
        const fx = (force * dx) / dist;
        const fy = (force * dy) / dist;
        forces.get(ni.id)!.fx -= fx;
        forces.get(ni.id)!.fy -= fy;
        forces.get(nj.id)!.fx += fx;
        forces.get(nj.id)!.fy += fy;
      }
    }

    for (const edge of edges) {
      const a = pos.get(edge.fromId);
      const b = pos.get(edge.toId);
      if (!a || !b) {
        continue;
      }
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.max(1, Math.sqrt(dx * dx + dy * dy));
      const displacement = dist - springLength;
      const force = springK * displacement;
      const fx = (force * dx) / dist;
      const fy = (force * dy) / dist;
      forces.get(edge.fromId)!.fx += fx;
      forces.get(edge.fromId)!.fy += fy;
      forces.get(edge.toId)!.fx -= fx;
      forces.get(edge.toId)!.fy -= fy;
    }

    for (const n of nodes) {
      const p = pos.get(n.id)!;
      const f = forces.get(n.id)!;
      p.vx = (p.vx + f.fx) * damping;
      p.vy = (p.vy + f.fy) * damping;
      const maxStep = 25;
      p.x += Math.max(-maxStep, Math.min(maxStep, p.vx));
      p.y += Math.max(-maxStep, Math.min(maxStep, p.vy));
    }
  }

  for (const n of nodes) {
    const p = pos.get(n.id)!;
    scene.updateNode(n.id, {
      x: Math.round((p.x - n.width / 2) * 100) / 100,
      y: Math.round((p.y - n.height / 2) * 100) / 100,
    });
  }
}

export function exportSceneToSvg(
  scene: WhiteboardScene,
  padding = 24,
): string {
  const bounds = scene.computeBounds();
  const minX = bounds.minX - padding;
  const minY = bounds.minY - padding;
  const width = Math.max(100, bounds.width + padding * 2);
  const height = Math.max(100, bounds.height + padding * 2);

  const nodes = scene.listNodes();
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const edges = scene.listEdges();

  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${minX} ${minY} ${width} ${height}" width="${width}" height="${height}">`,
    `<defs><marker id="wb-arrow" markerWidth="10" markerHeight="10" refX="8" refY="3" orient="auto"><path d="M0,0 L0,6 L9,3 z" fill="#475569"/></marker></defs>`,
  ];

  for (const edge of edges) {
    const a = nodeMap.get(edge.fromId);
    const b = nodeMap.get(edge.toId);
    if (!a || !b) {
      continue;
    }
    const x1 = a.x + a.width / 2;
    const y1 = a.y + a.height / 2;
    const x2 = b.x + b.width / 2;
    const y2 = b.y + b.height / 2;
    const dash = edge.dashed ? ' stroke-dasharray="6,4"' : "";
    const marker = edge.directed ? ' marker-end="url(#wb-arrow)"' : "";
    parts.push(
      `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#475569" stroke-width="2"${dash}${marker}/>`,
    );
    if (edge.label) {
      const mx = (x1 + x2) / 2;
      const my = (y1 + y2) / 2 - 6;
      parts.push(
        `<text x="${mx}" y="${my}" text-anchor="middle" font-size="11" fill="#334155">${escapeXml(edge.label)}</text>`,
      );
    }
  }

  for (const n of nodes) {
    const cx = n.x + n.width / 2;
    const cy = n.y + n.height / 2;
    if (n.kind === "ellipse") {
      parts.push(
        `<ellipse cx="${cx}" cy="${cy}" rx="${n.width / 2}" ry="${n.height / 2}" fill="${escapeXml(n.fill)}" stroke="${escapeXml(n.stroke)}" stroke-width="2"/>`,
      );
    } else if (n.kind === "diamond") {
      const pts = `${cx},${n.y} ${n.x + n.width},${cy} ${cx},${n.y + n.height} ${n.x},${cy}`;
      parts.push(
        `<polygon points="${pts}" fill="${escapeXml(n.fill)}" stroke="${escapeXml(n.stroke)}" stroke-width="2"/>`,
      );
    } else {
      const rx = n.kind === "note" ? 4 : 8;
      parts.push(
        `<rect x="${n.x}" y="${n.y}" width="${n.width}" height="${n.height}" rx="${rx}" fill="${escapeXml(n.fill)}" stroke="${escapeXml(n.stroke)}" stroke-width="2"/>`,
      );
    }
    parts.push(
      `<text x="${cx}" y="${cy + 4}" text-anchor="middle" font-size="13" fill="#0f172a">${escapeXml(n.label)}</text>`,
    );
  }

  parts.push("</svg>");
  return parts.join("\n");
}
