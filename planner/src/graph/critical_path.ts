/**
 * Critical Path Method (CPM) analysis for study curricula.
 *
 * Computes earliest/latest start and finish times, total float, free float,
 * critical chains, and bottleneck topics across prerequisite DAGs.
 */

import { buildAdjacency, topologicalSort } from "./topology.js";
import type {
  CriticalPathNodeMetrics,
  CriticalPathReport,
  CurriculumEdge,
  CurriculumGraph,
  EdgeKind,
} from "./types.js";

export interface CriticalPathOptions {
  readonly edgeKinds?: ReadonlySet<EdgeKind>;
  readonly ignoreCompletedAboveMastery?: number;
  readonly floatTolerance?: number;
}

/**
 * Run forward and backward CPM passes on an acyclic curriculum graph.
 */
export function analyzeCriticalPath(
  graph: CurriculumGraph,
  options?: CriticalPathOptions,
): CriticalPathReport {
  const edgeKinds = options?.edgeKinds ?? new Set<EdgeKind>(["prerequisite"]);
  const masteryCutoff = options?.ignoreCompletedAboveMastery;
  const tol = options?.floatTolerance ?? 1e-6;

  const topo = topologicalSort(graph, edgeKinds);
  if (!topo.isAcyclic) {
    throw new Error(
      `Critical path analysis requires an acyclic graph; cycle nodes: ${topo.cycleNodes.join(", ")}`,
    );
  }

  const adj = buildAdjacency(graph, edgeKinds);
  const durationOf = (nodeId: string): number => {
    const node = adj.nodeMap.get(nodeId);
    if (!node) return 0;
    if (masteryCutoff !== undefined && (node.mastery ?? 0) >= masteryCutoff) {
      return 0;
    }
    return Math.max(0, node.estimatedMinutes);
  };

  const earliestStart = new Map<string, number>();
  const earliestFinish = new Map<string, number>();

  for (const id of topo.order) {
    let es = 0;
    for (const edge of adj.incoming.get(id) ?? []) {
      const predEf = earliestFinish.get(edge.from) ?? 0;
      if (predEf > es) es = predEf;
    }
    const dur = durationOf(id);
    earliestStart.set(id, es);
    earliestFinish.set(id, es + dur);
  }

  let totalDurationMinutes = 0;
  for (const ef of earliestFinish.values()) {
    if (ef > totalDurationMinutes) totalDurationMinutes = ef;
  }

  const latestStart = new Map<string, number>();
  const latestFinish = new Map<string, number>();

  for (let i = topo.order.length - 1; i >= 0; i -= 1) {
    const id = topo.order[i]!;
    let lf = totalDurationMinutes;
    const outs = adj.outgoing.get(id) ?? [];
    if (outs.length > 0) {
      let minSuccLs = totalDurationMinutes;
      for (const edge of outs) {
        const succLs = latestStart.get(edge.to) ?? totalDurationMinutes;
        if (succLs < minSuccLs) minSuccLs = succLs;
      }
      lf = minSuccLs;
    }
    const dur = durationOf(id);
    latestFinish.set(id, lf);
    latestStart.set(id, lf - dur);
  }

  const metricsByNode = new Map<string, CriticalPathNodeMetrics>();
  const criticalNodeSet = new Set<string>();

  for (const id of topo.order) {
    const dur = durationOf(id);
    const es = earliestStart.get(id) ?? 0;
    const ef = earliestFinish.get(id) ?? 0;
    const ls = latestStart.get(id) ?? 0;
    const lf = latestFinish.get(id) ?? 0;
    const totalFloat = Math.max(0, ls - es);

    const outs = adj.outgoing.get(id) ?? [];
    let freeFloat = Math.max(0, totalDurationMinutes - ef);
    if (outs.length > 0) {
      let minSuccEs = Number.POSITIVE_INFINITY;
      for (const edge of outs) {
        const succEs = earliestStart.get(edge.to) ?? 0;
        if (succEs < minSuccEs) minSuccEs = succEs;
      }
      freeFloat = Math.max(0, minSuccEs - ef);
    }

    const isCritical = totalFloat <= tol;
    if (isCritical) criticalNodeSet.add(id);

    metricsByNode.set(id, {
      nodeId: id,
      durationMinutes: dur,
      earliestStart: es,
      earliestFinish: ef,
      latestStart: ls,
      latestFinish: lf,
      totalFloat,
      freeFloat,
      isCritical,
    });
  }

  const criticalEdges: CurriculumEdge[] = [];
  for (const edge of graph.edges) {
    if (!edgeKinds.has(edge.kind)) continue;
    const uEf = earliestFinish.get(edge.from) ?? 0;
    const vEs = earliestStart.get(edge.to) ?? 0;
    if (criticalNodeSet.has(edge.from) && criticalNodeSet.has(edge.to) && Math.abs(vEs - uEf) <= tol) {
      criticalEdges.push(edge);
    }
  }

  const criticalPathIds = extractPrimaryCriticalPath(topo.order, adj.outgoing, criticalEdges, earliestStart, earliestFinish, totalDurationMinutes, tol);

  const bottleneckNodeIds = topo.order
    .filter((id) => {
      const m = metricsByNode.get(id);
      if (!m || !m.isCritical) return false;
      const inCount = adj.incoming.get(id)?.length ?? 0;
      const outCount = adj.outgoing.get(id)?.length ?? 0;
      return inCount + outCount >= 2;
    });

  return {
    totalDurationMinutes,
    criticalPathIds,
    criticalEdges,
    metricsByNode,
    bottleneckNodeIds,
    parallelizableGroups: topo.levels,
  };
}

function extractPrimaryCriticalPath(
  topoOrder: readonly string[],
  outgoing: ReadonlyMap<string, readonly CurriculumEdge[]>,
  criticalEdges: readonly CurriculumEdge[],
  earliestStart: ReadonlyMap<string, number>,
  earliestFinish: ReadonlyMap<string, number>,
  totalDuration: number,
  tol: number,
): string[] {
  if (topoOrder.length === 0) return [];
  const criticalEdgeKeys = new Set(criticalEdges.map((e) => `${e.from}\u0000${e.to}`));

  const startCandidates = topoOrder.filter((id) => (earliestStart.get(id) ?? 0) <= tol);
  let bestPath: string[] = [];

  const dfs = (current: string, path: string[], elapsed: number): void => {
    const outs = (outgoing.get(current) ?? []).filter((e) =>
      criticalEdgeKeys.has(`${e.from}\u0000${e.to}`),
    );
    if (outs.length === 0) {
      if (path.length > bestPath.length && Math.abs(elapsed - totalDuration) <= tol) {
        bestPath = [...path];
      }
      return;
    }
    for (const edge of outs) {
      path.push(edge.to);
      dfs(edge.to, path, earliestFinish.get(edge.to) ?? elapsed);
      path.pop();
    }
  };

  for (const startId of startCandidates) {
    dfs(startId, [startId], earliestFinish.get(startId) ?? 0);
    if (bestPath.length > 0) break;
  }

  if (bestPath.length === 0 && topoOrder.length > 0) {
    return topoOrder.filter((id) => (earliestStart.get(id) ?? 0) === 0).slice(0, 1);
  }
  return bestPath;
}

/**
 * Estimate compression savings if a set of critical topics are studied faster
 * by a given percentage factor (0..0.9).
 */
export function simulateCrashSavings(
  graph: CurriculumGraph,
  crashNodeIds: readonly string[],
  reductionFraction: number,
): { readonly baselineMinutes: number; readonly crashedMinutes: number; readonly savedMinutes: number } {
  const frac = Math.min(0.9, Math.max(0, reductionFraction));
  const crashSet = new Set(crashNodeIds);
  const baseline = analyzeCriticalPath(graph);

  const modified: CurriculumGraph = {
    ...graph,
    nodes: graph.nodes.map((node) =>
      crashSet.has(node.id)
        ? { ...node, estimatedMinutes: Math.max(5, Math.round(node.estimatedMinutes * (1 - frac))) }
        : node,
    ),
  };

  const crashed = analyzeCriticalPath(modified);
  return {
    baselineMinutes: baseline.totalDurationMinutes,
    crashedMinutes: crashed.totalDurationMinutes,
    savedMinutes: Math.max(0, baseline.totalDurationMinutes - crashed.totalDurationMinutes),
  };
}
