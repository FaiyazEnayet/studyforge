/**
 * Edmonds-Karp maximum-flow / minimum-cut solver for study-capacity networks
 * (e.g., matching topic demand minutes to available time slots).
 */

export interface FlowEdgeSpec {
  readonly from: string;
  readonly to: string;
  readonly capacity: number;
}

export interface MaxFlowResult {
  readonly maxFlow: number;
  readonly sourceSideCut: readonly string[];
  readonly flowByEdge: ReadonlyMap<string, number>;
}

/**
 * Compute max flow from `source` to `sink` using BFS augmenting paths.
 */
export function computeEdmondsKarpMaxFlow(
  edges: readonly FlowEdgeSpec[],
  source: string,
  sink: string,
): MaxFlowResult {
  const nodes = new Set<string>([source, sink]);
  const cap = new Map<string, Map<string, number>>();
  const flow = new Map<string, Map<string, number>>();

  const ensureNode = (u: string) => {
    nodes.add(u);
    if (!cap.has(u)) cap.set(u, new Map());
    if (!flow.has(u)) flow.set(u, new Map());
  };

  for (const e of edges) {
    if (e.capacity <= 0) continue;
    ensureNode(e.from);
    ensureNode(e.to);
    cap.get(e.from)!.set(e.to, (cap.get(e.from)!.get(e.to) ?? 0) + e.capacity);
    if (!cap.get(e.to)!.has(e.from)) cap.get(e.to)!.set(e.from, 0);
  }

  let maxFlow = 0;

  while (true) {
    const parent = new Map<string, string>();
    const queue: string[] = [source];
    parent.set(source, source);

    while (queue.length > 0 && !parent.has(sink)) {
      const u = queue.shift()!;
      for (const [v, c] of cap.get(u)?.entries() ?? []) {
        const used = flow.get(u)?.get(v) ?? 0;
        if (!parent.has(v) && c - used > 1e-9) {
          parent.set(v, u);
          queue.push(v);
        }
      }
    }

    if (!parent.has(sink)) break;

    let bottleneck = Number.POSITIVE_INFINITY;
    for (let v = sink; v !== source; v = parent.get(v)!) {
      const u = parent.get(v)!;
      const resid = (cap.get(u)?.get(v) ?? 0) - (flow.get(u)?.get(v) ?? 0);
      if (resid < bottleneck) bottleneck = resid;
    }

    for (let v = sink; v !== source; v = parent.get(v)!) {
      const u = parent.get(v)!;
      flow.get(u)!.set(v, (flow.get(u)!.get(v) ?? 0) + bottleneck);
      flow.get(v)!.set(u, (flow.get(v)!.get(u) ?? 0) - bottleneck);
    }
    maxFlow += bottleneck;
  }

  // Residual BFS for min-cut source side
  const reachable = new Set<string>([source]);
  const bfs: string[] = [source];
  while (bfs.length > 0) {
    const u = bfs.shift()!;
    for (const [v, c] of cap.get(u)?.entries() ?? []) {
      const used = flow.get(u)?.get(v) ?? 0;
      if (!reachable.has(v) && c - used > 1e-9) {
        reachable.add(v);
        bfs.push(v);
      }
    }
  }

  const flowByEdge = new Map<string, number>();
  for (const e of edges) {
    const val = Math.max(0, flow.get(e.from)?.get(e.to) ?? 0);
    flowByEdge.set(`${e.from}->${e.to}`, Math.round(val * 10000) / 10000);
  }

  return {
    maxFlow: Math.round(maxFlow * 10000) / 10000,
    sourceSideCut: [...reachable].sort(),
    flowByEdge,
  };
}
