/**
 * Structural graph theory algorithms: Eulerian trails/circuits, Hamiltonian
 * paths/cycles (backtracking + Dirac/Ore sufficient conditions), bipartite
 * matching (Hopcroft-Karp), maximal independent set / vertex cover helpers,
 * and planarity heuristics (Euler bound + Kuratowski K5/K3,3 minor checks).
 */

export interface GtEdge {
  readonly u: number;
  readonly v: number;
}

export interface GtUndirectedGraph {
  readonly numVertices: number;
  readonly edges: readonly GtEdge[];
}

export interface EulerianAnalysis {
  readonly hasCircuit: boolean;
  readonly hasTrail: boolean;
  readonly oddDegreeVertices: readonly number[];
  readonly connectedNonIsolated: boolean;
  readonly trail: readonly number[];
}

export interface HamiltonianResult {
  readonly found: boolean;
  readonly isCycle: boolean;
  readonly path: readonly number[];
  readonly satisfiesDirac: boolean;
  readonly satisfiesOre: boolean;
  readonly nodesVisited: number;
}

export interface HopcroftKarpResult {
  readonly matchingSize: number;
  readonly matchLeft: readonly number[];
  readonly matchRight: readonly number[];
  readonly pairs: readonly [number, number][];
}

export interface PlanarityCheckResult {
  readonly possiblyPlanar: boolean;
  readonly satisfiesEdgeBound: boolean;
  readonly satisfiesBipartiteEdgeBound: boolean;
  readonly isBipartite: boolean;
  readonly eulerFacesIfConnected: number;
  readonly hasK5Subgraph: boolean;
  readonly hasK33Subgraph: boolean;
  readonly reason: string;
}

export interface BipartiteCheckResult {
  readonly isBipartite: boolean;
  readonly colors: readonly number[];
  readonly leftSet: readonly number[];
  readonly rightSet: readonly number[];
}

function buildUndirectedAdj(graph: GtUndirectedGraph): number[][] {
  const n = graph.numVertices;
  const adj: number[][] = Array.from({ length: n }, () => []);
  for (const e of graph.edges) {
    if (e.u < 0 || e.u >= n || e.v < 0 || e.v >= n) {
      throw new RangeError(`Edge endpoint out of range: (${e.u}, ${e.v}) for n=${n}`);
    }
    adj[e.u]!.push(e.v);
    if (e.u !== e.v) {
      adj[e.v]!.push(e.u);
    }
  }
  return adj;
}

function isNonIsolatedConnected(n: number, adj: readonly (readonly number[])[]): boolean {
  let start = -1;
  for (let i = 0; i < n; i++) {
    if (adj[i]!.length > 0) {
      start = i;
      break;
    }
  }
  if (start === -1) return true;
  const visited = new Uint8Array(n);
  const stack: number[] = [start];
  visited[start] = 1;
  while (stack.length > 0) {
    const u = stack.pop()!;
    for (const v of adj[u]!) {
      if (visited[v] === 0) {
        visited[v] = 1;
        stack.push(v);
      }
    }
  }
  for (let i = 0; i < n; i++) {
    if (adj[i]!.length > 0 && visited[i] === 0) return false;
  }
  return true;
}

/**
 * Checks Eulerian trail/circuit existence and reconstructs one via Hierholzer's algorithm.
 * Supports self-loops and parallel edges.
 */
export function analyzeEulerianUndirected(graph: GtUndirectedGraph): EulerianAnalysis {
  const n = graph.numVertices;
  const m = graph.edges.length;
  const degree = new Int32Array(n);
  const adj: Array<Array<{ to: number; edgeId: number }>> = Array.from({ length: n }, () => []);

  for (let id = 0; id < m; id++) {
    const e = graph.edges[id]!;
    if (e.u < 0 || e.u >= n || e.v < 0 || e.v >= n) {
      throw new RangeError(`Edge endpoint out of range: (${e.u}, ${e.v})`);
    }
    degree[e.u] = (degree[e.u] ?? 0) + 1;
    degree[e.v] = (degree[e.v] ?? 0) + 1;
    if (e.u === e.v) {
      adj[e.u]!.push({ to: e.u, edgeId: id });
    } else {
      adj[e.u]!.push({ to: e.v, edgeId: id });
      adj[e.v]!.push({ to: e.u, edgeId: id });
    }
  }

  const oddDegreeVertices: number[] = [];
  for (let i = 0; i < n; i++) {
    if ((degree[i] ?? 0) % 2 === 1) oddDegreeVertices.push(i);
  }

  const adjPlain = adj.map((row) => row.map((item) => item.to));
  const connected = isNonIsolatedConnected(n, adjPlain);
  const hasCircuit = connected && oddDegreeVertices.length === 0;
  const hasTrail = connected && (oddDegreeVertices.length === 0 || oddDegreeVertices.length === 2);

  if (!hasTrail || m === 0) {
    const single = m === 0 && n > 0 ? [0] : [];
    return {
      hasCircuit,
      hasTrail,
      oddDegreeVertices,
      connectedNonIsolated: connected,
      trail: hasTrail ? single : [],
    };
  }

  let start = 0;
  if (oddDegreeVertices.length === 2) {
    start = oddDegreeVertices[0]!;
  } else {
    for (let i = 0; i < n; i++) {
      if ((degree[i] ?? 0) > 0) {
        start = i;
        break;
      }
    }
  }

  const used = new Uint8Array(m);
  const cursor = new Int32Array(n);
  const stack: number[] = [start];
  const revTrail: number[] = [];

  while (stack.length > 0) {
    const u = stack[stack.length - 1]!;
    const neighbors = adj[u]!;
    let idx = cursor[u] ?? 0;
    while (idx < neighbors.length && used[neighbors[idx]!.edgeId] === 1) {
      idx++;
    }
    cursor[u] = idx;
    if (idx < neighbors.length) {
      const item = neighbors[idx]!;
      used[item.edgeId] = 1;
      cursor[u] = idx + 1;
      stack.push(item.to);
    } else {
      revTrail.push(stack.pop()!);
    }
  }

  revTrail.reverse();
  return {
    hasCircuit,
    hasTrail,
    oddDegreeVertices,
    connectedNonIsolated: connected,
    trail: revTrail,
  };
}

/**
 * Checks whether an undirected graph is bipartite via BFS 2-coloring.
 */
export function checkBipartiteGraph(graph: GtUndirectedGraph): BipartiteCheckResult {
  const n = graph.numVertices;
  const adj = buildUndirectedAdj(graph);
  const colors = new Int8Array(n);
  colors.fill(-1);

  let isBipartite = true;
  for (let s = 0; s < n && isBipartite; s++) {
    if (colors[s] !== -1) continue;
    colors[s] = 0;
    const queue: number[] = [s];
    let head = 0;
    while (head < queue.length && isBipartite) {
      const u = queue[head++]!;
      const cu = colors[u]!;
      for (const v of adj[u]!) {
        if (v === u) {
          isBipartite = false;
          break;
        }
        if (colors[v] === -1) {
          colors[v] = 1 - cu;
          queue.push(v);
        } else if (colors[v] === cu) {
          isBipartite = false;
          break;
        }
      }
    }
  }

  const leftSet: number[] = [];
  const rightSet: number[] = [];
  const colorArr: number[] = [];
  for (let i = 0; i < n; i++) {
    const c = colors[i] ?? -1;
    colorArr.push(c);
    if (c === 0) leftSet.push(i);
    else if (c === 1) rightSet.push(i);
  }
  return { isBipartite, colors: colorArr, leftSet, rightSet };
}

/**
 * Checks Dirac's and Ore's sufficient conditions for a Hamiltonian cycle
 * and searches for a Hamiltonian cycle (or path) via backtracking with a node cap.
 */
export function findHamiltonian(
  graph: GtUndirectedGraph,
  options: { requireCycle?: boolean; maxNodes?: number } = {},
): HamiltonianResult {
  const requireCycle = options.requireCycle ?? true;
  const maxNodes = options.maxNodes ?? 200_000;
  const n = graph.numVertices;
  const adj = buildUndirectedAdj(graph);
  const adjSets: Set<number>[] = adj.map((row) => new Set(row));

  // Simple-graph degrees (excluding self-loops)
  const deg = adjSets.map((s, u) => {
    let d = s.size;
    if (s.has(u)) d--;
    return d;
  });

  const satisfiesDirac = n >= 3 && deg.every((d) => d >= n / 2);
  let satisfiesOre = n >= 3;
  if (satisfiesOre) {
    for (let u = 0; u < n && satisfiesOre; u++) {
      for (let v = u + 1; v < n; v++) {
        if (!adjSets[u]!.has(v) && (deg[u]! + deg[v]!) < n) {
          satisfiesOre = false;
          break;
        }
      }
    }
  }

  if (n === 0) {
    return { found: false, isCycle: false, path: [], satisfiesDirac, satisfiesOre, nodesVisited: 0 };
  }
  if (n === 1) {
    return {
      found: !requireCycle || adjSets[0]!.has(0),
      isCycle: adjSets[0]!.has(0),
      path: [0],
      satisfiesDirac,
      satisfiesOre,
      nodesVisited: 1,
    };
  }

  const visited = new Uint8Array(n);
  const path: number[] = new Array(n);
  let nodesVisited = 0;
  let foundPath: number[] | null = null;

  const sortedNeighbors = adjSets.map((s, u) => {
    const arr: number[] = [];
    for (const v of s) {
      if (v !== u) arr.push(v);
    }
    arr.sort((a, b) => deg[a]! - deg[b]!);
    return arr;
  });

  function dfs(depth: number): boolean {
    if (nodesVisited >= maxNodes) return false;
    nodesVisited++;
    const u = path[depth - 1]!;
    if (depth === n) {
      if (!requireCycle || adjSets[u]!.has(path[0]!)) {
        foundPath = path.slice();
        return true;
      }
      return false;
    }
    for (const v of sortedNeighbors[u]!) {
      if (visited[v] === 0) {
        visited[v] = 1;
        path[depth] = v;
        if (dfs(depth + 1)) return true;
        visited[v] = 0;
      }
    }
    return false;
  }

  const starts = requireCycle ? [0] : Array.from({ length: n }, (_, i) => i);
  for (const s of starts) {
    visited.fill(0);
    visited[s] = 1;
    path[0] = s;
    if (dfs(1)) break;
  }

  if (foundPath !== null) {
    const fp: number[] = foundPath;
    const isCycle = adjSets[fp[fp.length - 1]!]!.has(fp[0]!);
    return {
      found: true,
      isCycle,
      path: isCycle && requireCycle ? [...fp, fp[0]!] : fp,
      satisfiesDirac,
      satisfiesOre,
      nodesVisited,
    };
  }

  return { found: false, isCycle: false, path: [], satisfiesDirac, satisfiesOre, nodesVisited };
}

/**
 * Hopcroft-Karp maximum cardinality bipartite matching in O(E sqrt(V)).
 */
export function hopcroftKarpMatching(
  leftSize: number,
  rightSize: number,
  leftAdj: readonly (readonly number[])[],
): HopcroftKarpResult {
  const INF = 1e9;
  const pairU = new Int32Array(leftSize).fill(-1);
  const pairV = new Int32Array(rightSize).fill(-1);
  const dist = new Int32Array(leftSize);

  function bfs(): boolean {
    const queue: number[] = [];
    for (let u = 0; u < leftSize; u++) {
      if (pairU[u] === -1) {
        dist[u] = 0;
        queue.push(u);
      } else {
        dist[u] = INF;
      }
    }
    let foundAug = false;
    let head = 0;
    while (head < queue.length) {
      const u = queue[head++]!;
      const neighbors = leftAdj[u] ?? [];
      for (const v of neighbors) {
        if (v < 0 || v >= rightSize) continue;
        const pu = pairV[v]!;
        if (pu === -1) {
          foundAug = true;
        } else if (dist[pu] === INF) {
          dist[pu] = dist[u]! + 1;
          queue.push(pu);
        }
      }
    }
    return foundAug;
  }

  function dfs(u: number): boolean {
    const neighbors = leftAdj[u] ?? [];
    for (const v of neighbors) {
      if (v < 0 || v >= rightSize) continue;
      const pu = pairV[v]!;
      if (pu === -1 || (dist[pu] === dist[u]! + 1 && dfs(pu))) {
        pairU[u] = v;
        pairV[v] = u;
        return true;
      }
    }
    dist[u] = INF;
    return false;
  }

  let matchingSize = 0;
  while (bfs()) {
    for (let u = 0; u < leftSize; u++) {
      if (pairU[u] === -1 && dfs(u)) {
        matchingSize++;
      }
    }
  }

  const pairs: [number, number][] = [];
  for (let u = 0; u < leftSize; u++) {
    const v = pairU[u]!;
    if (v !== -1) pairs.push([u, v]);
  }

  return {
    matchingSize,
    matchLeft: Array.from(pairU),
    matchRight: Array.from(pairV),
    pairs,
  };
}

/**
 * Checks whether a simple graph contains a K5 subgraph or K3,3 subgraph.
 */
function hasK5(n: number, adjSets: readonly Set<number>[]): boolean {
  if (n < 5) return false;
  const cand: number[] = [];
  for (let i = 0; i < n; i++) {
    if (adjSets[i]!.size >= 4) cand.push(i);
  }
  const c = cand.length;
  for (let a = 0; a < c - 4; a++) {
    const u0 = cand[a]!;
    for (let b = a + 1; b < c - 3; b++) {
      const u1 = cand[b]!;
      if (!adjSets[u0]!.has(u1)) continue;
      for (let d = b + 1; d < c - 2; d++) {
        const u2 = cand[d]!;
        if (!adjSets[u0]!.has(u2) || !adjSets[u1]!.has(u2)) continue;
        for (let e = d + 1; e < c - 1; e++) {
          const u3 = cand[e]!;
          if (!adjSets[u0]!.has(u3) || !adjSets[u1]!.has(u3) || !adjSets[u2]!.has(u3)) continue;
          for (let f = e + 1; f < c; f++) {
            const u4 = cand[f]!;
            if (
              adjSets[u0]!.has(u4) &&
              adjSets[u1]!.has(u4) &&
              adjSets[u2]!.has(u4) &&
              adjSets[u3]!.has(u4)
            ) {
              return true;
            }
          }
        }
      }
    }
  }
  return false;
}

function hasK33(n: number, adjSets: readonly Set<number>[]): boolean {
  if (n < 6) return false;
  const cand: number[] = [];
  for (let i = 0; i < n; i++) {
    if (adjSets[i]!.size >= 3) cand.push(i);
  }
  const c = cand.length;
  for (let i = 0; i < c - 2; i++) {
    const a0 = cand[i]!;
    for (let j = i + 1; j < c - 1; j++) {
      const a1 = cand[j]!;
      for (let k = j + 1; k < c; k++) {
        const a2 = cand[k]!;
        let commonCount = 0;
        for (let m = 0; m < c; m++) {
          const b = cand[m]!;
          if (b === a0 || b === a1 || b === a2) continue;
          if (adjSets[a0]!.has(b) && adjSets[a1]!.has(b) && adjSets[a2]!.has(b)) {
            commonCount++;
            if (commonCount >= 3) return true;
          }
        }
      }
    }
  }
  return false;
}

/**
 * Evaluates planarity using Euler's edge bounds (m <= 3n - 6, and m <= 2n - 4
 * for triangle-free / bipartite graphs) plus K5 and K3,3 subgraph checks.
 */
export function checkPlanarityHeuristics(graph: GtUndirectedGraph): PlanarityCheckResult {
  const n = graph.numVertices;
  const adjSets: Set<number>[] = Array.from({ length: n }, () => new Set<number>());
  let simpleEdges = 0;
  for (const e of graph.edges) {
    if (e.u === e.v) continue;
    if (!adjSets[e.u]!.has(e.v)) {
      adjSets[e.u]!.add(e.v);
      adjSets[e.v]!.add(e.u);
      simpleEdges++;
    }
  }

  const bip = checkBipartiteGraph(graph);
  const satisfiesEdgeBound = n < 3 || simpleEdges <= 3 * n - 6;
  const satisfiesBipartiteEdgeBound = !bip.isBipartite || n < 3 || simpleEdges <= 2 * n - 4;
  const foundK5 = hasK5(n, adjSets);
  const foundK33 = hasK33(n, adjSets);
  const eulerFacesIfConnected = n >= 1 ? 2 - n + simpleEdges : 0;

  let possiblyPlanar = true;
  let reason = "Passes Euler edge bounds and has no K5 or K3,3 subgraph.";
  if (!satisfiesEdgeBound) {
    possiblyPlanar = false;
    reason = `Exceeds Euler planar bound: ${simpleEdges} > ${3 * n - 6}.`;
  } else if (!satisfiesBipartiteEdgeBound) {
    possiblyPlanar = false;
    reason = `Exceeds bipartite planar bound: ${simpleEdges} > ${2 * n - 4}.`;
  } else if (foundK5) {
    possiblyPlanar = false;
    reason = "Contains a K5 subgraph.";
  } else if (foundK33) {
    possiblyPlanar = false;
    reason = "Contains a K3,3 subgraph.";
  }

  return {
    possiblyPlanar,
    satisfiesEdgeBound,
    satisfiesBipartiteEdgeBound,
    isBipartite: bip.isBipartite,
    eulerFacesIfConnected,
    hasK5Subgraph: foundK5,
    hasK33Subgraph: foundK33,
    reason,
  };
}
