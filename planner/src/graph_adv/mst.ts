/**
 * Minimum Spanning Tree algorithms (Kruskal with Union-Find and Prim) for
 * constructing compact concept-learning roadmaps.
 */

export interface WeightedUndirectedEdge {
  readonly u: string;
  readonly v: string;
  readonly weight: number;
}

export interface MstResult {
  readonly edges: readonly WeightedUndirectedEdge[];
  readonly totalWeight: number;
  readonly componentCount: number;
}

class UnionFind {
  private readonly parent = new Map<string, string>();
  private readonly rank = new Map<string, number>();

  constructor(nodes: readonly string[]) {
    for (const n of nodes) {
      this.parent.set(n, n);
      this.rank.set(n, 0);
    }
  }

  find(x: string): string {
    const p = this.parent.get(x)!;
    if (p !== x) {
      const root = this.find(p);
      this.parent.set(x, root);
      return root;
    }
    return x;
  }

  union(a: string, b: string): boolean {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra === rb) return false;
    const rankA = this.rank.get(ra) ?? 0;
    const rankB = this.rank.get(rb) ?? 0;
    if (rankA < rankB) this.parent.set(ra, rb);
    else if (rankA > rankB) this.parent.set(rb, ra);
    else {
      this.parent.set(rb, ra);
      this.rank.set(ra, rankA + 1);
    }
    return true;
  }
}

/**
 * Compute minimum spanning forest using Kruskal's algorithm.
 */
export function computeKruskalMst(
  nodes: readonly string[],
  edges: readonly WeightedUndirectedEdge[],
): MstResult {
  const uf = new UnionFind(nodes);
  const sorted = [...edges].sort((a, b) => a.weight - b.weight);
  const chosen: WeightedUndirectedEdge[] = [];
  let totalWeight = 0;

  for (const e of sorted) {
    if (uf.union(e.u, e.v)) {
      chosen.push(e);
      totalWeight += e.weight;
    }
  }
  const roots = new Set(nodes.map((n) => uf.find(n)));
  return {
    edges: chosen,
    totalWeight: Math.round(totalWeight * 10000) / 10000,
    componentCount: roots.size,
  };
}

/**
 * Compute minimum spanning forest using Prim's algorithm.
 */
export function computePrimMst(
  nodes: readonly string[],
  edges: readonly WeightedUndirectedEdge[],
): MstResult {
  const adj = new Map<string, WeightedUndirectedEdge[]>();
  for (const n of nodes) adj.set(n, []);
  for (const e of edges) {
    adj.get(e.u)?.push(e);
    adj.get(e.v)?.push({ u: e.v, v: e.u, weight: e.weight });
  }

  const visited = new Set<string>();
  const chosen: WeightedUndirectedEdge[] = [];
  let totalWeight = 0;
  let componentCount = 0;

  for (const start of nodes) {
    if (visited.has(start)) continue;
    componentCount++;
    visited.add(start);
    const frontier: WeightedUndirectedEdge[] = [...(adj.get(start) ?? [])];

    while (frontier.length > 0) {
      let bestIdx = 0;
      for (let i = 1; i < frontier.length; i++) {
        if (frontier[i]!.weight < frontier[bestIdx]!.weight) bestIdx = i;
      }
      const edge = frontier.splice(bestIdx, 1)[0]!;
      if (visited.has(edge.v)) continue;
      visited.add(edge.v);
      chosen.push(edge);
      totalWeight += edge.weight;
      for (const nxt of adj.get(edge.v) ?? []) {
        if (!visited.has(nxt.v)) frontier.push(nxt);
      }
    }
  }

  return {
    edges: chosen,
    totalWeight: Math.round(totalWeight * 10000) / 10000,
    componentCount,
  };
}
