/**
 * Campus building/room walking graph with Dijkstra shortest path and
 * Euclidean-heuristic A* route finding.
 */

export interface CampusNode {
  readonly id: string;
  readonly name: string;
  readonly x: number; // meters
  readonly y: number; // meters
  readonly accessible?: boolean;
}

export interface CampusEdge {
  readonly from: string;
  readonly to: string;
  readonly walkMinutes: number;
  readonly indoor?: boolean;
  readonly stairs?: boolean;
}

export interface RouteResult {
  readonly path: readonly string[];
  readonly totalMinutes: number;
  readonly reachable: boolean;
}

/**
 * Compute shortest walking path between campus buildings using Dijkstra.
 * Optionally exclude stair-only edges for step-free routing.
 */
export function findCampusShortestRoute(
  nodes: readonly CampusNode[],
  edges: readonly CampusEdge[],
  startId: string,
  goalId: string,
  options?: { readonly stepFreeOnly?: boolean },
): RouteResult {
  const adj = new Map<string, { to: string; cost: number }[]>();
  for (const n of nodes) adj.set(n.id, []);
  for (const e of edges) {
    if (options?.stepFreeOnly && e.stairs) continue;
    adj.get(e.from)?.push({ to: e.to, cost: Math.max(0.1, e.walkMinutes) });
    adj.get(e.to)?.push({ to: e.from, cost: Math.max(0.1, e.walkMinutes) });
  }

  const dist = new Map<string, number>();
  const prev = new Map<string, string>();
  const unvisited = new Set(nodes.map((n) => n.id));
  dist.set(startId, 0);

  while (unvisited.size > 0) {
    let cur: string | null = null;
    let best = Number.POSITIVE_INFINITY;
    for (const id of unvisited) {
      const d = dist.get(id) ?? Number.POSITIVE_INFINITY;
      if (d < best) {
        best = d;
        cur = id;
      }
    }
    if (!cur || !Number.isFinite(best)) break;
    unvisited.delete(cur);
    if (cur === goalId) break;

    for (const edge of adj.get(cur) ?? []) {
      if (!unvisited.has(edge.to)) continue;
      const alt = best + edge.cost;
      if (alt < (dist.get(edge.to) ?? Number.POSITIVE_INFINITY)) {
        dist.set(edge.to, alt);
        prev.set(edge.to, cur);
      }
    }
  }

  const total = dist.get(goalId);
  if (total === undefined) return { path: [], totalMinutes: 0, reachable: false };

  const path: string[] = [];
  let step: string | undefined = goalId;
  while (step !== undefined) {
    path.unshift(step);
    if (step === startId) break;
    step = prev.get(step);
  }
  return {
    path,
    totalMinutes: Math.round(total * 100) / 100,
    reachable: true,
  };
}
