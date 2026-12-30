/**
 * Branch-and-bound combinatorial optimization solvers:
 * 0-1 Knapsack with fractional LP upper bound, and symmetric/asymmetric
 * Traveling Salesman Problem (TSP) with reduced-edge lower bounds.
 */

export interface KnapsackItem {
  readonly id: string;
  readonly weight: number;
  readonly value: number;
}

export interface KnapsackBbResult {
  readonly bestValue: number;
  readonly totalWeight: number;
  readonly selectedIds: readonly string[];
  readonly nodesExplored: number;
  readonly nodesPruned: number;
}

/**
 * Solve 0-1 Knapsack to proven optimality via best-first/DFS branch-and-bound
 * using the Dantzig fractional relaxation upper bound.
 */
export function solveKnapsackBranchBound(
  items: readonly KnapsackItem[],
  capacity: number
): KnapsackBbResult {
  const sorted = items
    .map((item, idx) => ({ item, ratio: item.weight > 0 ? item.value / item.weight : Infinity, idx }))
    .sort((a, b) => b.ratio - a.ratio);

  const n = sorted.length;
  let bestValue = 0;
  let bestWeight = 0;
  let bestMask: boolean[] = new Array<boolean>(n).fill(false);
  let nodesExplored = 0;
  let nodesPruned = 0;

  const upperBound = (level: number, curWeight: number, curValue: number): number => {
    if (curWeight > capacity) return -Infinity;
    let bound = curValue;
    let w = curWeight;
    for (let i = level; i < n; i++) {
      const it = sorted[i]!.item;
      if (w + it.weight <= capacity) {
        w += it.weight;
        bound += it.value;
      } else {
        const rem = capacity - w;
        if (it.weight > 0) bound += it.value * (rem / it.weight);
        break;
      }
    }
    return bound;
  };

  const chosen = new Array<boolean>(n).fill(false);

  const dfs = (level: number, curWeight: number, curValue: number): void => {
    nodesExplored++;
    if (curWeight <= capacity && curValue > bestValue) {
      bestValue = curValue;
      bestWeight = curWeight;
      bestMask = chosen.slice();
    }
    if (level >= n) return;

    const bound = upperBound(level, curWeight, curValue);
    if (bound <= bestValue + 1e-9) {
      nodesPruned++;
      return;
    }

    const item = sorted[level]!.item;
    if (curWeight + item.weight <= capacity) {
      chosen[level] = true;
      dfs(level + 1, curWeight + item.weight, curValue + item.value);
      chosen[level] = false;
    }

    if (upperBound(level + 1, curWeight, curValue) > bestValue + 1e-9) {
      dfs(level + 1, curWeight, curValue);
    } else {
      nodesPruned++;
    }
  };

  dfs(0, 0, 0);

  const selectedIds = sorted
    .filter((_, i) => bestMask[i])
    .map((entry) => entry.item.id)
    .sort();

  return {
    bestValue,
    totalWeight: bestWeight,
    selectedIds,
    nodesExplored,
    nodesPruned,
  };
}

export interface TspBbResult {
  readonly bestCost: number;
  readonly tour: readonly number[];
  readonly nodesExplored: number;
  readonly nodesPruned: number;
}

/**
 * Solve TSP to optimality via branch-and-bound using outgoing minimum-edge
 * lower bounds and nearest-neighbor warm start.
 */
export function solveTspBranchBound(dist: readonly (readonly number[])[]): TspBbResult {
  const n = dist.length;
  if (n <= 1) {
    return { bestCost: 0, tour: n === 1 ? [0] : [], nodesExplored: 1, nodesPruned: 0 };
  }

  // Precompute minimum outgoing edge cost for each vertex.
  const minOut = new Array<number>(n).fill(Number.POSITIVE_INFINITY);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      if (i !== j) {
        const d = dist[i]![j] ?? Number.POSITIVE_INFINITY;
        if (d < minOut[i]!) minOut[i] = d;
      }
    }
  }
  const totalMinOut = minOut.reduce((s, v) => s + v, 0);

  // Nearest-neighbor warm start
  let bestCost = 0;
  let bestTour: number[] = [0];
  const nnVisited = new Array<boolean>(n).fill(false);
  nnVisited[0] = true;
  let cur = 0;
  for (let step = 1; step < n; step++) {
    let next = -1;
    let bestD = Number.POSITIVE_INFINITY;
    for (let j = 0; j < n; j++) {
      if (!nnVisited[j] && (dist[cur]![j] ?? Infinity) < bestD) {
        bestD = dist[cur]![j]!;
        next = j;
      }
    }
    nnVisited[next] = true;
    bestCost += bestD;
    bestTour.push(next);
    cur = next;
  }
  bestCost += dist[cur]![0] ?? Infinity;

  let nodesExplored = 0;
  let nodesPruned = 0;
  const visited = new Array<boolean>(n).fill(false);
  visited[0] = true;
  const path: number[] = [0];

  const dfs = (u: number, depth: number, costSoFar: number, remMinBound: number): void => {
    nodesExplored++;
    if (depth === n) {
      const total = costSoFar + (dist[u]![0] ?? Infinity);
      if (total < bestCost) {
        bestCost = total;
        bestTour = path.slice();
      }
      return;
    }

    if (costSoFar + remMinBound >= bestCost - 1e-9) {
      nodesPruned++;
      return;
    }

    // Branch in ascending edge cost order for tighter early pruning.
    const candidates: Array<{ v: number; d: number }> = [];
    for (let v = 1; v < n; v++) {
      if (!visited[v]) {
        candidates.push({ v, d: dist[u]![v] ?? Infinity });
      }
    }
    candidates.sort((a, b) => a.d - b.d);

    const nextRem = remMinBound - minOut[u]!;
    for (const cand of candidates) {
      const newCost = costSoFar + cand.d;
      if (newCost + nextRem >= bestCost - 1e-9) {
        nodesPruned++;
        continue;
      }
      visited[cand.v] = true;
      path.push(cand.v);
      dfs(cand.v, depth + 1, newCost, nextRem);
      path.pop();
      visited[cand.v] = false;
    }
  };

  dfs(0, 1, 0, totalMinOut);

  return {
    bestCost,
    tour: bestTour,
    nodesExplored,
    nodesPruned,
  };
}
