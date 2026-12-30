/**
 * Minimum-cost study path planner over curriculum prerequisite DAGs.
 *
 * Computes ordered prerequisite closures for target exam topics while
 * optionally skipping already mastered prerequisites.
 */

import { buildAdjacency, collectPrerequisites, inducedSubgraph, topologicalSort } from "./topology.js";
import type { CurriculumGraph, StudyPathResult } from "./types.js";

export interface StudyPathOptions {
  readonly masteryThreshold?: number;
  readonly masteryOverrides?: ReadonlyMap<string, number>;
  readonly difficultyPenalty?: number;
}

/**
 * Compute an optimal ordered prerequisite study path ending at `targetNodeId`.
 */
export function computeStudyPath(
  graph: CurriculumGraph,
  targetNodeId: string,
  options?: StudyPathOptions,
): StudyPathResult {
  const masteryThreshold = options?.masteryThreshold ?? 0.85;
  const difficultyPenalty = options?.difficultyPenalty ?? 0.5;
  const adj = buildAdjacency(graph);

  if (!adj.nodeMap.has(targetNodeId)) {
    throw new Error(`Unknown target node '${targetNodeId}'`);
  }

  const prereqs = collectPrerequisites(graph, targetNodeId, new Set(["prerequisite"]));
  const includedIds = new Set<string>([...prereqs, targetNodeId]);
  const skippedMasteredIds: string[] = [];

  for (const id of includedIds) {
    if (id === targetNodeId) continue;
    const node = adj.nodeMap.get(id);
    if (!node) continue;
    const mastery = options?.masteryOverrides?.get(id) ?? node.mastery ?? 0;
    if (mastery >= masteryThreshold) {
      includedIds.delete(id);
      skippedMasteredIds.push(id);
    }
  }

  skippedMasteredIds.sort();
  const sub = inducedSubgraph(graph, includedIds, `path_to_${targetNodeId}`);
  const topo = topologicalSort(sub, new Set(["prerequisite"]));
  const pathIds = topo.isAcyclic ? topo.order : [...includedIds].sort();

  let totalMinutes = 0;
  let weightedCost = 0;
  for (const id of pathIds) {
    const node = adj.nodeMap.get(id);
    if (!node) continue;
    const mastery = options?.masteryOverrides?.get(id) ?? node.mastery ?? 0;
    const remainingFactor = Math.max(0.15, 1 - mastery * 0.7);
    const est = node.estimatedMinutes * remainingFactor;
    totalMinutes += Math.round(est);
    weightedCost += est * (1 + node.difficulty * difficultyPenalty);
  }

  return {
    targetNodeId,
    pathIds,
    totalMinutes,
    weightedCost: Math.round(weightedCost * 100) / 100,
    skippedMasteredIds,
  };
}

/**
 * Find the single shortest weighted chain between two connected topics using
 * Dijkstra's algorithm over nonnegative edge + node duration costs.
 */
export function shortestDependencyChain(
  graph: CurriculumGraph,
  fromNodeId: string,
  toNodeId: string,
): readonly string[] {
  const adj = buildAdjacency(graph, new Set(["prerequisite", "corequisite"]));
  if (!adj.nodeMap.has(fromNodeId) || !adj.nodeMap.has(toNodeId)) return [];
  if (fromNodeId === toNodeId) return [fromNodeId];

  const dist = new Map<string, number>();
  const prev = new Map<string, string>();
  const unvisited = new Set<string>(graph.nodes.map((n) => n.id));

  for (const id of unvisited) {
    dist.set(id, Number.POSITIVE_INFINITY);
  }
  dist.set(fromNodeId, 0);

  while (unvisited.size > 0) {
    let bestId: string | null = null;
    let bestDist = Number.POSITIVE_INFINITY;
    for (const id of unvisited) {
      const d = dist.get(id) ?? Number.POSITIVE_INFINITY;
      if (d < bestDist) {
        bestDist = d;
        bestId = id;
      }
    }
    if (bestId === null || bestDist === Number.POSITIVE_INFINITY) break;
    if (bestId === toNodeId) break;
    unvisited.delete(bestId);

    for (const edge of adj.outgoing.get(bestId) ?? []) {
      if (!unvisited.has(edge.to)) continue;
      const targetNode = adj.nodeMap.get(edge.to);
      const stepCost = Math.max(1, (targetNode?.estimatedMinutes ?? 1) / Math.max(0.1, edge.weight));
      const candidate = bestDist + stepCost;
      if (candidate < (dist.get(edge.to) ?? Number.POSITIVE_INFINITY)) {
        dist.set(edge.to, candidate);
        prev.set(edge.to, bestId);
      }
    }
  }

  if (!prev.has(toNodeId)) return [];
  const chain: string[] = [];
  let current: string | undefined = toNodeId;
  while (current !== undefined) {
    chain.push(current);
    if (current === fromNodeId) break;
    current = prev.get(current);
  }
  chain.reverse();
  return chain[0] === fromNodeId ? chain : [];
}

/**
 * Group topics by domain and compute aggregate duration and average difficulty.
 */
export function summarizeByDomain(
  graph: CurriculumGraph,
): Array<{
  readonly domain: string;
  readonly nodeCount: number;
  readonly totalMinutes: number;
  readonly averageDifficulty: number;
  readonly totalExamWeight: number;
}> {
  const buckets = new Map<
    string,
    { count: number; minutes: number; diffSum: number; weightSum: number }
  >();

  for (const node of graph.nodes) {
    const existing = buckets.get(node.domain) ?? {
      count: 0,
      minutes: 0,
      diffSum: 0,
      weightSum: 0,
    };
    existing.count += 1;
    existing.minutes += node.estimatedMinutes;
    existing.diffSum += node.difficulty;
    existing.weightSum += node.examWeight;
    buckets.set(node.domain, existing);
  }

  return [...buckets.entries()]
    .map(([domain, stats]) => ({
      domain,
      nodeCount: stats.count,
      totalMinutes: stats.minutes,
      averageDifficulty: Math.round((stats.diffSum / stats.count) * 1000) / 1000,
      totalExamWeight: Math.round(stats.weightSum * 1000) / 1000,
    }))
    .sort((a, b) => b.totalMinutes - a.totalMinutes || a.domain.localeCompare(b.domain));
}
