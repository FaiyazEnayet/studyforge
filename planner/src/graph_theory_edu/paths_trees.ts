/**
 * Shortest-path variants and tree LCA algorithms:
 * - Floyd-Warshall all-pairs shortest paths with negative-cycle detection
 * - Johnson's all-pairs shortest paths (Bellman-Ford reweighting + Dijkstra)
 * - 0-1 BFS shortest paths for {0, 1} edge weights
 * - Bellman-Ford single-source shortest paths with negative-cycle reconstruction
 * - Binary-lifting Lowest Common Ancestor (LCA) and tree distance queries
 */

export interface GtWeightedEdge {
  readonly from: number;
  readonly to: number;
  readonly weight: number;
}

export interface SingleSourceResult {
  readonly distances: readonly number[];
  readonly parents: readonly number[];
  readonly hasNegativeCycle: boolean;
  readonly negativeCycle: readonly number[];
}

export interface AllPairsResult {
  readonly distances: readonly (readonly number[])[];
  readonly next: readonly (readonly number[])[];
  readonly hasNegativeCycle: boolean;
}

/**
 * Bellman-Ford single-source shortest paths with negative-cycle detection and extraction.
 */
export function bellmanFordShortestPaths(
  numVertices: number,
  edges: readonly GtWeightedEdge[],
  source: number,
): SingleSourceResult {
  const dist = new Float64Array(numVertices).fill(Number.POSITIVE_INFINITY);
  const parent = new Int32Array(numVertices).fill(-1);
  dist[source] = 0;

  let lastUpdated = -1;
  for (let i = 0; i < numVertices; i++) {
    lastUpdated = -1;
    for (const e of edges) {
      const du = dist[e.from]!;
      if (du < Number.POSITIVE_INFINITY && du + e.weight < dist[e.to]! - 1e-12) {
        dist[e.to] = du + e.weight;
        parent[e.to] = e.from;
        lastUpdated = e.to;
      }
    }
    if (lastUpdated === -1) break;
  }

  if (lastUpdated === -1) {
    return {
      distances: Array.from(dist),
      parents: Array.from(parent),
      hasNegativeCycle: false,
      negativeCycle: [],
    };
  }

  // Step back n times to guarantee landing on the cycle
  let x = lastUpdated;
  for (let i = 0; i < numVertices; i++) {
    const px = parent[x]!;
    if (px === -1) break;
    x = px;
  }
  const cycle: number[] = [];
  let cur = x;
  const seen = new Set<number>();
  while (cur !== -1 && !seen.has(cur)) {
    seen.add(cur);
    cycle.push(cur);
    cur = parent[cur]!;
  }
  cycle.reverse();
  if (cycle.length > 0) cycle.push(cycle[0]!);

  return {
    distances: Array.from(dist),
    parents: Array.from(parent),
    hasNegativeCycle: true,
    negativeCycle: cycle,
  };
}

/**
 * 0-1 BFS for graphs whose edge weights are strictly 0 or 1. Runs in O(V + E).
 */
export function zeroOneBfs(
  numVertices: number,
  edges: readonly GtWeightedEdge[],
  source: number,
): { distances: readonly number[]; parents: readonly number[] } {
  const adj: Array<Array<{ to: number; w: number }>> = Array.from(
    { length: numVertices },
    () => [],
  );
  for (const e of edges) {
    if (e.weight !== 0 && e.weight !== 1) {
      throw new RangeError(`0-1 BFS requires edge weight 0 or 1, got ${e.weight}`);
    }
    adj[e.from]!.push({ to: e.to, w: e.weight });
  }

  const dist = new Float64Array(numVertices).fill(Number.POSITIVE_INFINITY);
  const parent = new Int32Array(numVertices).fill(-1);
  dist[source] = 0;

  // Double-ended queue implemented via array with head/tail offsets
  const cap = numVertices * 2 + edges.length * 2 + 16;
  const deque = new Int32Array(cap);
  let head = Math.floor(cap / 2);
  let tail = head;
  deque[tail++] = source;

  while (head < tail) {
    const u = deque[head++]!;
    const du = dist[u]!;
    for (const edge of adj[u]!) {
      const nd = du + edge.w;
      if (nd < dist[edge.to]!) {
        dist[edge.to] = nd;
        parent[edge.to] = u;
        if (edge.w === 0) {
          deque[--head] = edge.to;
        } else {
          deque[tail++] = edge.to;
        }
      }
    }
  }

  return { distances: Array.from(dist), parents: Array.from(parent) };
}

/**
 * Floyd-Warshall all-pairs shortest paths with path reconstruction matrix.
 */
export function floydWarshallAllPairs(
  numVertices: number,
  edges: readonly GtWeightedEdge[],
): AllPairsResult {
  const dist: number[][] = Array.from({ length: numVertices }, (_, i) =>
    Array.from({ length: numVertices }, (_, j) => (i === j ? 0 : Number.POSITIVE_INFINITY)),
  );
  const next: number[][] = Array.from({ length: numVertices }, (_, i) =>
    Array.from({ length: numVertices }, (_, j) => (i === j ? i : -1)),
  );

  for (const e of edges) {
    if (e.weight < dist[e.from]![e.to]!) {
      dist[e.from]![e.to] = e.weight;
      next[e.from]![e.to] = e.to;
    }
  }

  for (let k = 0; k < numVertices; k++) {
    for (let i = 0; i < numVertices; i++) {
      const dik = dist[i]![k]!;
      if (dik === Number.POSITIVE_INFINITY) continue;
      for (let j = 0; j < numVertices; j++) {
        const dkj = dist[k]![j]!;
        if (dkj === Number.POSITIVE_INFINITY) continue;
        const cand = dik + dkj;
        if (cand < dist[i]![j]!) {
          dist[i]![j] = cand;
          next[i]![j] = next[i]![k]!;
        }
      }
    }
  }

  let hasNegativeCycle = false;
  for (let i = 0; i < numVertices; i++) {
    if (dist[i]![i]! < -1e-12) {
      hasNegativeCycle = true;
      break;
    }
  }

  return { distances: dist, next, hasNegativeCycle };
}

/**
 * Reconstructs the shortest path from u to v from a Floyd-Warshall/Johnson `next` matrix.
 */
export function reconstructAllPairsPath(
  next: readonly (readonly number[])[],
  u: number,
  v: number,
): number[] {
  if (next[u]![v] === -1) return [];
  const path: number[] = [u];
  let cur = u;
  const maxSteps = next.length + 2;
  let steps = 0;
  while (cur !== v && steps++ < maxSteps) {
    cur = next[cur]![v]!;
    if (cur === -1) return [];
    path.push(cur);
  }
  return path;
}

/**
 * Simple binary min-heap for Dijkstra inside Johnson's algorithm.
 */
class MinHeap {
  private readonly items: Array<{ node: number; dist: number }> = [];

  push(node: number, dist: number): void {
    this.items.push({ node, dist });
    let i = this.items.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.items[p]!.dist <= this.items[i]!.dist) break;
      const tmp = this.items[p]!;
      this.items[p] = this.items[i]!;
      this.items[i] = tmp;
      i = p;
    }
  }

  pop(): { node: number; dist: number } | undefined {
    if (this.items.length === 0) return undefined;
    const top = this.items[0]!;
    const last = this.items.pop()!;
    if (this.items.length > 0) {
      this.items[0] = last;
      let i = 0;
      const n = this.items.length;
      while (true) {
        const l = i * 2 + 1;
        const r = i * 2 + 2;
        let s = i;
        if (l < n && this.items[l]!.dist < this.items[s]!.dist) s = l;
        if (r < n && this.items[r]!.dist < this.items[s]!.dist) s = r;
        if (s === i) break;
        const tmp = this.items[i]!;
        this.items[i] = this.items[s]!;
        this.items[s] = tmp;
        i = s;
      }
    }
    return top;
  }

  get size(): number {
    return this.items.length;
  }
}

/**
 * Johnson's all-pairs shortest paths for sparse graphs with possible negative edge weights.
 * Uses Bellman-Ford vertex potentials followed by Dijkstra from each vertex.
 */
export function johnsonAllPairs(
  numVertices: number,
  edges: readonly GtWeightedEdge[],
): AllPairsResult {
  const superSource = numVertices;
  const augEdges: GtWeightedEdge[] = [...edges];
  for (let i = 0; i < numVertices; i++) {
    augEdges.push({ from: superSource, to: i, weight: 0 });
  }
  const bf = bellmanFordShortestPaths(numVertices + 1, augEdges, superSource);
  if (bf.hasNegativeCycle) {
    return {
      distances: [],
      next: [],
      hasNegativeCycle: true,
    };
  }
  const h = bf.distances;
  const adj: Array<Array<{ to: number; w: number }>> = Array.from(
    { length: numVertices },
    () => [],
  );
  for (const e of edges) {
    const rw = e.weight + h[e.from]! - h[e.to]!;
    adj[e.from]!.push({ to: e.to, w: rw < 0 && rw > -1e-12 ? 0 : rw });
  }

  const distances: number[][] = [];
  const next: number[][] = Array.from({ length: numVertices }, () =>
    Array.from({ length: numVertices }, () => -1),
  );

  for (let src = 0; src < numVertices; src++) {
    const d = new Float64Array(numVertices).fill(Number.POSITIVE_INFINITY);
    const parent = new Int32Array(numVertices).fill(-1);
    d[src] = 0;
    const heap = new MinHeap();
    heap.push(src, 0);

    while (heap.size > 0) {
      const top = heap.pop()!;
      if (top.dist > d[top.node]! + 1e-12) continue;
      for (const e of adj[top.node]!) {
        const nd = top.dist + e.w;
        if (nd < d[e.to]! - 1e-12) {
          d[e.to] = nd;
          parent[e.to] = top.node;
          heap.push(e.to, nd);
        }
      }
    }

    const row: number[] = new Array(numVertices);
    for (let dst = 0; dst < numVertices; dst++) {
      if (d[dst] === Number.POSITIVE_INFINITY) {
        row[dst] = Number.POSITIVE_INFINITY;
      } else {
        row[dst] = d[dst]! - h[src]! + h[dst]!;
        if (dst === src) {
          next[src]![dst] = src;
        } else {
          let cur = dst;
          while (parent[cur] !== -1 && parent[cur] !== src) {
            cur = parent[cur]!;
          }
          if (parent[cur] === src) next[src]![dst] = cur;
        }
      }
    }
    distances.push(row);
  }

  return { distances, next, hasNegativeCycle: false };
}

/**
 * Binary-lifting Lowest Common Ancestor (LCA) structure for rooted trees.
 * Preprocessing: O(N log N). Query: O(log N).
 */
export class BinaryLiftingLca {
  private readonly n: number;
  private readonly logN: number;
  private readonly depth: Int32Array;
  private readonly distFromRoot: Float64Array;
  private readonly up: Int32Array[];

  constructor(
    numVertices: number,
    edges: readonly { u: number; v: number; weight?: number }[],
    root = 0,
  ) {
    this.n = numVertices;
    this.logN = Math.max(1, Math.ceil(Math.log2(Math.max(2, numVertices))) + 1);
    this.depth = new Int32Array(numVertices);
    this.distFromRoot = new Float64Array(numVertices);
    this.up = Array.from({ length: this.logN }, () => new Int32Array(numVertices).fill(-1));

    const adj: Array<Array<{ to: number; w: number }>> = Array.from(
      { length: numVertices },
      () => [],
    );
    for (const e of edges) {
      const w = e.weight ?? 1;
      adj[e.u]!.push({ to: e.v, w });
      adj[e.v]!.push({ to: e.u, w });
    }

    const visited = new Uint8Array(numVertices);
    const stack: number[] = [root];
    visited[root] = 1;
    this.up[0]![root] = root;
    this.depth[root] = 0;
    this.distFromRoot[root] = 0;

    while (stack.length > 0) {
      const u = stack.pop()!;
      for (const e of adj[u]!) {
        if (visited[e.to] === 0) {
          visited[e.to] = 1;
          this.up[0]![e.to] = u;
          this.depth[e.to] = this.depth[u]! + 1;
          this.distFromRoot[e.to] = this.distFromRoot[u]! + e.w;
          stack.push(e.to);
        }
      }
    }

    for (let k = 1; k < this.logN; k++) {
      const prev = this.up[k - 1]!;
      const curr = this.up[k]!;
      for (let v = 0; v < numVertices; v++) {
        const mid = prev[v]!;
        curr[v] = mid === -1 ? -1 : prev[mid]!;
      }
    }
  }

  getDepth(u: number): number {
    return this.depth[u] ?? 0;
  }

  kthAncestor(u: number, k: number): number {
    let cur = u;
    for (let j = 0; j < this.logN; j++) {
      if ((k & (1 << j)) !== 0) {
        cur = this.up[j]![cur]!;
        if (cur === -1) return -1;
      }
    }
    return cur;
  }

  lca(u: number, v: number): number {
    if (u < 0 || u >= this.n || v < 0 || v >= this.n) {
      throw new RangeError(`Node out of range: (${u}, ${v})`);
    }
    let a = u;
    let b = v;
    if (this.depth[a]! < this.depth[b]!) {
      const tmp = a;
      a = b;
      b = tmp;
    }
    const diff = this.depth[a]! - this.depth[b]!;
    a = this.kthAncestor(a, diff);
    if (a === b) return a;
    for (let j = this.logN - 1; j >= 0; j--) {
      if (this.up[j]![a] !== this.up[j]![b]) {
        a = this.up[j]![a]!;
        b = this.up[j]![b]!;
      }
    }
    return this.up[0]![a]!;
  }

  distance(u: number, v: number): number {
    const ancestor = this.lca(u, v);
    return this.distFromRoot[u]! + this.distFromRoot[v]! - 2 * this.distFromRoot[ancestor]!;
  }

  edgeCountDistance(u: number, v: number): number {
    const ancestor = this.lca(u, v);
    return this.depth[u]! + this.depth[v]! - 2 * this.depth[ancestor]!;
  }
}
