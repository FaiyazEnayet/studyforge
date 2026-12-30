export interface WeightedEdge {
  readonly to: string;
  readonly weight: number;
}

export interface GraphSearchTrace {
  readonly algorithm: "bfs" | "dfs" | "dijkstra";
  readonly visitOrder: string[];
  readonly path: string[];
  readonly totalCost: number | null;
}

export function traceBfs(
  adj: Readonly<Record<string, ReadonlyArray<string>>>,
  start: string,
  goal?: string,
): GraphSearchTrace {
  const visited = new Set<string>([start]);
  const parent = new Map<string, string>();
  const queue: string[] = [start];
  const visitOrder: string[] = [];

  while (queue.length > 0) {
    const curr = queue.shift()!;
    visitOrder.push(curr);
    if (goal !== undefined && curr === goal) break;
    for (const next of adj[curr] ?? []) {
      if (!visited.has(next)) {
        visited.add(next);
        parent.set(next, curr);
        queue.push(next);
      }
    }
  }

  const path: string[] = [];
  if (goal !== undefined && visited.has(goal)) {
    let curr: string | undefined = goal;
    while (curr !== undefined) {
      path.unshift(curr);
      curr = parent.get(curr);
    }
  }
  return {
    algorithm: "bfs",
    visitOrder,
    path,
    totalCost: goal !== undefined && path.length > 0 ? path.length - 1 : null,
  };
}

export function traceDfs(
  adj: Readonly<Record<string, ReadonlyArray<string>>>,
  start: string,
  goal?: string,
): GraphSearchTrace {
  const visited = new Set<string>();
  const parent = new Map<string, string>();
  const stack: string[] = [start];
  const visitOrder: string[] = [];

  while (stack.length > 0) {
    const curr = stack.pop()!;
    if (visited.has(curr)) continue;
    visited.add(curr);
    visitOrder.push(curr);
    if (goal !== undefined && curr === goal) break;
    const neighbors = [...(adj[curr] ?? [])].reverse();
    for (const next of neighbors) {
      if (!visited.has(next)) {
        if (!parent.has(next)) parent.set(next, curr);
        stack.push(next);
      }
    }
  }

  const path: string[] = [];
  if (goal !== undefined && visited.has(goal)) {
    let curr: string | undefined = goal;
    while (curr !== undefined) {
      path.unshift(curr);
      curr = parent.get(curr);
    }
  }
  return {
    algorithm: "dfs",
    visitOrder,
    path,
    totalCost: goal !== undefined && path.length > 0 ? path.length - 1 : null,
  };
}

export function traceDijkstra(
  adj: Readonly<Record<string, ReadonlyArray<WeightedEdge>>>,
  start: string,
  goal: string,
): GraphSearchTrace {
  const dist = new Map<string, number>([[start, 0]]);
  const parent = new Map<string, string>();
  const visited = new Set<string>();
  const visitOrder: string[] = [];
  const frontier: Array<{ node: string; cost: number }> = [{ node: start, cost: 0 }];

  while (frontier.length > 0) {
    frontier.sort((a, b) => a.cost - b.cost);
    const curr = frontier.shift()!;
    if (visited.has(curr.node)) continue;
    visited.add(curr.node);
    visitOrder.push(curr.node);
    if (curr.node === goal) break;

    for (const edge of adj[curr.node] ?? []) {
      const nextCost = curr.cost + edge.weight;
      if (nextCost < (dist.get(edge.to) ?? Infinity)) {
        dist.set(edge.to, nextCost);
        parent.set(edge.to, curr.node);
        frontier.push({ node: edge.to, cost: nextCost });
      }
    }
  }

  if (!dist.has(goal)) {
    return { algorithm: "dijkstra", visitOrder, path: [], totalCost: null };
  }
  const path: string[] = [];
  let curr: string | undefined = goal;
  while (curr !== undefined) {
    path.unshift(curr);
    curr = parent.get(curr);
  }
  return { algorithm: "dijkstra", visitOrder, path, totalCost: dist.get(goal) ?? null };
}

export function traceLcsTable(
  a: string,
  b: string,
): { length: number; subsequence: string; table: number[][] } {
  const m = a.length;
  const n = b.length;
  const table: number[][] = Array.from({ length: m + 1 }, () =>
    Array.from({ length: n + 1 }, () => 0),
  );
  for (let i = 1; i <= m; i += 1) {
    for (let j = 1; j <= n; j += 1) {
      if (a[i - 1] === b[j - 1]) {
        table[i]![j] = (table[i - 1]![j - 1] ?? 0) + 1;
      } else {
        table[i]![j] = Math.max(table[i - 1]![j] ?? 0, table[i]![j - 1] ?? 0);
      }
    }
  }

  let i = m;
  let j = n;
  const chars: string[] = [];
  while (i > 0 && j > 0) {
    if (a[i - 1] === b[j - 1]) {
      chars.unshift(a[i - 1]!);
      i -= 1;
      j -= 1;
    } else if ((table[i - 1]![j] ?? 0) >= (table[i]![j - 1] ?? 0)) {
      i -= 1;
    } else {
      j -= 1;
    }
  }
  return { length: table[m]![n] ?? 0, subsequence: chars.join(""), table };
}

export function traceKnapsack01(
  items: ReadonlyArray<{ readonly id: string; readonly weight: number; readonly value: number }>,
  capacity: number,
): { maxValue: number; chosenIds: string[]; table: number[][] } {
  const n = items.length;
  const cap = Math.max(0, Math.floor(capacity));
  const table: number[][] = Array.from({ length: n + 1 }, () =>
    Array.from({ length: cap + 1 }, () => 0),
  );

  for (let i = 1; i <= n; i += 1) {
    const item = items[i - 1]!;
    for (let w = 0; w <= cap; w += 1) {
      const skip = table[i - 1]![w] ?? 0;
      const take =
        item.weight <= w ? (table[i - 1]![w - item.weight] ?? 0) + item.value : -Infinity;
      table[i]![w] = Math.max(skip, take);
    }
  }

  const chosenIds: string[] = [];
  let rem = cap;
  for (let i = n; i >= 1; i -= 1) {
    const item = items[i - 1]!;
    if ((table[i]![rem] ?? 0) !== (table[i - 1]![rem] ?? 0)) {
      chosenIds.unshift(item.id);
      rem -= item.weight;
    }
  }
  return { maxValue: table[n]![cap] ?? 0, chosenIds, table };
}

export function traceEditDistanceTable(
  a: string,
  b: string,
): { distance: number; table: number[][] } {
  const m = a.length;
  const n = b.length;
  const table: number[][] = Array.from({ length: m + 1 }, (_, i) =>
    Array.from({ length: n + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)),
  );
  for (let i = 1; i <= m; i += 1) {
    for (let j = 1; j <= n; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      table[i]![j] = Math.min(
        (table[i - 1]![j] ?? 0) + 1,
        (table[i]![j - 1] ?? 0) + 1,
        (table[i - 1]![j - 1] ?? 0) + cost,
      );
    }
  }
  return { distance: table[m]![n] ?? 0, table };
}
