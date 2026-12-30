/**
 * Connectivity and flow-cut duality algorithms:
 * - Tarjan's strongly connected components + condensation DAG
 * - Articulation points, bridges, and biconnected components
 * - Dinic's maximum flow algorithm with minimum s-t cut extraction
 */

export interface GtDirectedEdge {
  readonly from: number;
  readonly to: number;
  readonly capacity?: number;
}

export interface TarjanSccResult {
  readonly components: readonly (readonly number[])[];
  readonly componentOf: readonly number[];
  readonly condensationEdges: readonly [number, number][];
}

export interface BiconnectivityResult {
  readonly articulationPoints: readonly number[];
  readonly bridges: readonly [number, number][];
  readonly biconnectedComponents: readonly (readonly [number, number][])[];
}

export interface DinicFlowResult {
  readonly maxFlow: number;
  readonly sourceSideCut: readonly number[];
  readonly sinkSideCut: readonly number[];
  readonly cutEdges: readonly { from: number; to: number; capacity: number }[];
  readonly cutCapacitySum: number;
  readonly edgeFlows: readonly { from: number; to: number; flow: number; capacity: number }[];
}

/**
 * Computes strongly connected components in reverse topological order using
 * iterative Tarjan's algorithm, plus the deduplicated condensation DAG edges.
 */
export function tarjanSccAndCondensation(
  numVertices: number,
  edges: readonly GtDirectedEdge[],
): TarjanSccResult {
  const adj: number[][] = Array.from({ length: numVertices }, () => []);
  for (const e of edges) {
    if (e.from < 0 || e.from >= numVertices || e.to < 0 || e.to >= numVertices) {
      throw new RangeError(`Edge (${e.from}, ${e.to}) out of bounds for n=${numVertices}`);
    }
    adj[e.from]!.push(e.to);
  }

  let index = 0;
  const indices = new Int32Array(numVertices).fill(-1);
  const lowlink = new Int32Array(numVertices).fill(-1);
  const onStack = new Uint8Array(numVertices);
  const tarjanStack: number[] = [];
  const components: number[][] = [];
  const componentOf = new Int32Array(numVertices).fill(-1);

  interface Frame {
    u: number;
    nextIdx: number;
  }

  for (let start = 0; start < numVertices; start++) {
    if (indices[start] !== -1) continue;
    indices[start] = index;
    lowlink[start] = index;
    index++;
    tarjanStack.push(start);
    onStack[start] = 1;
    const callStack: Frame[] = [{ u: start, nextIdx: 0 }];

    while (callStack.length > 0) {
      const frame = callStack[callStack.length - 1]!;
      const neighbors = adj[frame.u]!;
      if (frame.nextIdx < neighbors.length) {
        const w = neighbors[frame.nextIdx++]!;
        if (indices[w] === -1) {
          indices[w] = index;
          lowlink[w] = index;
          index++;
          tarjanStack.push(w);
          onStack[w] = 1;
          callStack.push({ u: w, nextIdx: 0 });
        } else if (onStack[w] === 1) {
          if (indices[w]! < lowlink[frame.u]!) {
            lowlink[frame.u] = indices[w]!;
          }
        }
      } else {
        callStack.pop();
        if (callStack.length > 0) {
          const parent = callStack[callStack.length - 1]!.u;
          if (lowlink[frame.u]! < lowlink[parent]!) {
            lowlink[parent] = lowlink[frame.u]!;
          }
        }
        if (lowlink[frame.u] === indices[frame.u]) {
          const comp: number[] = [];
          const compId = components.length;
          while (true) {
            const w = tarjanStack.pop()!;
            onStack[w] = 0;
            componentOf[w] = compId;
            comp.push(w);
            if (w === frame.u) break;
          }
          comp.sort((a, b) => a - b);
          components.push(comp);
        }
      }
    }
  }

  const dagSeen = new Set<string>();
  const condensationEdges: [number, number][] = [];
  for (const e of edges) {
    const cu = componentOf[e.from]!;
    const cv = componentOf[e.to]!;
    if (cu !== cv) {
      const key = `${cu}:${cv}`;
      if (!dagSeen.has(key)) {
        dagSeen.add(key);
        condensationEdges.push([cu, cv]);
      }
    }
  }

  return {
    components,
    componentOf: Array.from(componentOf),
    condensationEdges,
  };
}

/**
 * Finds articulation points, bridges, and edge-biconnected components of an
 * undirected graph using Tarjan's low-link DFS.
 */
export function findArticulationAndBridges(
  numVertices: number,
  edges: readonly { u: number; v: number }[],
): BiconnectivityResult {
  const adj: Array<Array<{ to: number; id: number }>> = Array.from(
    { length: numVertices },
    () => [],
  );
  for (let id = 0; id < edges.length; id++) {
    const e = edges[id]!;
    if (e.u < 0 || e.u >= numVertices || e.v < 0 || e.v >= numVertices) {
      throw new RangeError(`Edge (${e.u}, ${e.v}) out of bounds for n=${numVertices}`);
    }
    if (e.u === e.v) continue;
    adj[e.u]!.push({ to: e.v, id });
    adj[e.v]!.push({ to: e.u, id });
  }

  const disc = new Int32Array(numVertices).fill(-1);
  const low = new Int32Array(numVertices).fill(-1);
  const isArt = new Uint8Array(numVertices);
  const bridges: [number, number][] = [];
  const edgeStack: [number, number][] = [];
  const biconnectedComponents: [number, number][][] = [];
  let timer = 0;

  function dfs(u: number, parentEdgeId: number): void {
    disc[u] = timer;
    low[u] = timer;
    timer++;
    let childCount = 0;

    for (const item of adj[u]!) {
      if (item.id === parentEdgeId) continue;
      const v = item.to;
      if (disc[v] === -1) {
        childCount++;
        edgeStack.push([u, v]);
        dfs(v, item.id);
        if (low[v]! < low[u]!) low[u] = low[v]!;

        if (low[v]! > disc[u]!) {
          const a = Math.min(u, v);
          const b = Math.max(u, v);
          bridges.push([a, b]);
        }

        if ((parentEdgeId !== -1 && low[v]! >= disc[u]!) || (parentEdgeId === -1 && childCount > 1)) {
          isArt[u] = 1;
        }

        if (low[v]! >= disc[u]!) {
          const comp: [number, number][] = [];
          while (edgeStack.length > 0) {
            const top = edgeStack.pop()!;
            comp.push(top);
            if (top[0] === u && top[1] === v) break;
          }
          biconnectedComponents.push(comp);
        }
      } else if (disc[v]! < disc[u]!) {
        edgeStack.push([u, v]);
        if (disc[v]! < low[u]!) low[u] = disc[v]!;
      }
    }
  }

  for (let i = 0; i < numVertices; i++) {
    if (disc[i] === -1) {
      dfs(i, -1);
      if (edgeStack.length > 0) {
        biconnectedComponents.push(edgeStack.splice(0));
      }
    }
  }

  const articulationPoints: number[] = [];
  for (let i = 0; i < numVertices; i++) {
    if (isArt[i] === 1) articulationPoints.push(i);
  }
  bridges.sort((a, b) => (a[0] !== b[0] ? a[0] - b[0] : a[1] - b[1]));

  return { articulationPoints, bridges, biconnectedComponents };
}

interface DinicEdge {
  to: number;
  rev: number;
  cap: number;
  origCap: number;
  origIdx: number;
}

/**
 * Dinic's maximum flow algorithm O(V^2 E) with min-cut extraction verifying
 * max-flow = min-cut duality.
 */
export function dinicMaxFlowMinCut(
  numVertices: number,
  edges: readonly { from: number; to: number; capacity: number }[],
  source: number,
  sink: number,
): DinicFlowResult {
  if (source < 0 || source >= numVertices || sink < 0 || sink >= numVertices) {
    throw new RangeError("Source or sink out of bounds");
  }
  const graph: DinicEdge[][] = Array.from({ length: numVertices }, () => []);
  const edgeRefs: Array<{ u: number; idx: number; from: number; to: number; cap: number }> = [];

  for (let i = 0; i < edges.length; i++) {
    const e = edges[i]!;
    if (e.capacity < 0) {
      throw new RangeError(`Negative capacity not supported: ${e.capacity}`);
    }
    const fwdIdx = graph[e.from]!.length;
    const revIdx = graph[e.to]!.length;
    graph[e.from]!.push({ to: e.to, rev: revIdx, cap: e.capacity, origCap: e.capacity, origIdx: i });
    graph[e.to]!.push({ to: e.from, rev: fwdIdx, cap: 0, origCap: 0, origIdx: -1 });
    edgeRefs.push({ u: e.from, idx: fwdIdx, from: e.from, to: e.to, cap: e.capacity });
  }

  const level = new Int32Array(numVertices);
  const iter = new Int32Array(numVertices);

  function bfs(): boolean {
    level.fill(-1);
    level[source] = 0;
    const queue: number[] = [source];
    let head = 0;
    while (head < queue.length) {
      const u = queue[head++]!;
      for (const e of graph[u]!) {
        if (e.cap > 1e-12 && level[e.to] === -1) {
          level[e.to] = level[u]! + 1;
          queue.push(e.to);
        }
      }
    }
    return level[sink] !== -1;
  }

  function dfs(u: number, pushed: number): number {
    if (u === sink || pushed <= 1e-12) return pushed;
    const adj = graph[u]!;
    for (let i = iter[u]!; i < adj.length; i++) {
      iter[u] = i;
      const e = adj[i]!;
      if (e.cap > 1e-12 && level[e.to] === level[u]! + 1) {
        const tr = dfs(e.to, Math.min(pushed, e.cap));
        if (tr > 1e-12) {
          e.cap -= tr;
          graph[e.to]![e.rev]!.cap += tr;
          return tr;
        }
      }
    }
    return 0;
  }

  let maxFlow = 0;
  if (source !== sink) {
    while (bfs()) {
      iter.fill(0);
      while (true) {
        const pushed = dfs(source, Number.POSITIVE_INFINITY);
        if (pushed <= 1e-12) break;
        maxFlow += pushed;
      }
    }
  }

  // BFS on residual graph for min s-t cut
  const reachable = new Uint8Array(numVertices);
  reachable[source] = 1;
  const rQueue: number[] = [source];
  let rHead = 0;
  while (rHead < rQueue.length) {
    const u = rQueue[rHead++]!;
    for (const e of graph[u]!) {
      if (e.cap > 1e-12 && reachable[e.to] === 0) {
        reachable[e.to] = 1;
        rQueue.push(e.to);
      }
    }
  }

  const sourceSideCut: number[] = [];
  const sinkSideCut: number[] = [];
  for (let i = 0; i < numVertices; i++) {
    if (reachable[i] === 1) sourceSideCut.push(i);
    else sinkSideCut.push(i);
  }

  const cutEdges: { from: number; to: number; capacity: number }[] = [];
  let cutCapacitySum = 0;
  const edgeFlows = edgeRefs.map((ref) => {
    const edge = graph[ref.u]![ref.idx]!;
    const flow = ref.cap - edge.cap;
    if (reachable[ref.from] === 1 && reachable[ref.to] === 0) {
      cutEdges.push({ from: ref.from, to: ref.to, capacity: ref.cap });
      cutCapacitySum += ref.cap;
    }
    return { from: ref.from, to: ref.to, flow, capacity: ref.cap };
  });

  return {
    maxFlow,
    sourceSideCut,
    sinkSideCut,
    cutEdges,
    cutCapacitySum,
    edgeFlows,
  };
}

/**
 * Checks whether a directed graph is strongly connected (every vertex reaches
 * every other vertex).
 */
export function isStronglyConnected(
  numVertices: number,
  edges: readonly GtDirectedEdge[],
): boolean {
  if (numVertices <= 1) return true;
  const res = tarjanSccAndCondensation(numVertices, edges);
  return res.components.length === 1;
}
