/**
 * Prerequisite readiness propagation and next-topic recommendation engine.
 */

import { buildAdjacency } from "./topology.js";
import type {
  CurriculumGraph,
  ReadinessNodeStatus,
  ReadinessReport,
} from "./types.js";

export interface ReadinessOptions {
  readonly defaultMinMastery?: number;
  readonly masteredThreshold?: number;
  readonly almostReadyThreshold?: number;
  readonly maxRecommendations?: number;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

/**
 * Evaluate each topic's readiness from current mastery scores and incoming
 * prerequisite/recommended edge requirements.
 */
export function evaluateReadiness(
  graph: CurriculumGraph,
  masteryOverrides?: ReadonlyMap<string, number>,
  options?: ReadinessOptions,
): ReadinessReport {
  const defaultMin = options?.defaultMinMastery ?? 0.7;
  const masteredThreshold = options?.masteredThreshold ?? 0.85;
  const almostReadyThreshold = options?.almostReadyThreshold ?? 0.5;
  const maxRecs = options?.maxRecommendations ?? 5;

  const adj = buildAdjacency(graph);
  const statuses = new Map<string, ReadinessNodeStatus>();

  let unlockedCount = 0;
  let masteredCount = 0;
  let blockedCount = 0;
  let readinessSum = 0;

  for (const node of graph.nodes) {
    const mastery = clamp01(masteryOverrides?.get(node.id) ?? node.mastery ?? 0);
    const incoming = adj.incoming.get(node.id) ?? [];

    const blockingPrerequisites: string[] = [];
    const recommendedPrerequisites: string[] = [];
    let hardWeightedSum = 0;
    let hardWeightTotal = 0;
    let softWeightedSum = 0;
    let softWeightTotal = 0;

    for (const edge of incoming) {
      const prereqNode = adj.nodeMap.get(edge.from);
      if (!prereqNode) continue;
      const prereqMastery = clamp01(
        masteryOverrides?.get(edge.from) ?? prereqNode.mastery ?? 0,
      );
      const req = clamp01(edge.minMastery ?? defaultMin);
      const w = Math.max(0.1, edge.weight);

      if (edge.kind === "prerequisite" || edge.kind === "corequisite") {
        hardWeightedSum += Math.min(1, req > 0 ? prereqMastery / req : 1) * w;
        hardWeightTotal += w;
        if (prereqMastery < req) {
          blockingPrerequisites.push(edge.from);
        }
      } else {
        softWeightedSum += Math.min(1, req > 0 ? prereqMastery / req : 1) * w;
        softWeightTotal += w;
        if (prereqMastery < req) {
          recommendedPrerequisites.push(edge.from);
        }
      }
    }

    const hardScore = hardWeightTotal > 0 ? hardWeightedSum / hardWeightTotal : 1;
    const softScore = softWeightTotal > 0 ? softWeightedSum / softWeightTotal : 1;
    const effectiveReadiness = clamp01(0.8 * hardScore + 0.2 * softScore);
    const isUnlocked = blockingPrerequisites.length === 0;

    let readinessTier: ReadinessNodeStatus["readinessTier"];
    if (mastery >= masteredThreshold) {
      readinessTier = "mastered";
      masteredCount += 1;
    } else if (isUnlocked) {
      readinessTier = "ready";
      unlockedCount += 1;
    } else if (effectiveReadiness >= almostReadyThreshold) {
      readinessTier = "almost_ready";
      blockedCount += 1;
    } else {
      readinessTier = "blocked";
      blockedCount += 1;
    }

    readinessSum += mastery;
    statuses.set(node.id, {
      nodeId: node.id,
      mastery,
      effectiveReadiness,
      isUnlocked,
      blockingPrerequisites: blockingPrerequisites.sort(),
      recommendedPrerequisites: recommendedPrerequisites.sort(),
      readinessTier,
    });
  }

  const candidates = graph.nodes
    .filter((node) => {
      const s = statuses.get(node.id);
      return s !== undefined && s.isUnlocked && s.readinessTier !== "mastered";
    })
    .map((node) => {
      const status = statuses.get(node.id)!;
      const outDegree = adj.outgoing.get(node.id)?.length ?? 0;
      const urgency =
        node.deadlineDay !== null && node.deadlineDay !== undefined
          ? 1 / Math.max(1, node.deadlineDay + 1)
          : 0.1;
      const gap = 1 - status.mastery;
      const score =
        gap * 0.4 +
        Math.min(1, node.examWeight) * 0.25 +
        Math.min(1, outDegree / 4) * 0.2 +
        urgency * 0.15;
      return { id: node.id, score };
    })
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));

  return {
    overallReadiness: graph.nodes.length > 0 ? readinessSum / graph.nodes.length : 1,
    unlockedCount,
    masteredCount,
    blockedCount,
    statuses,
    nextBestTopics: candidates.slice(0, Math.max(0, maxRecs)).map((c) => c.id),
  };
}

/**
 * Propagate mastery decay/boost downstream through reinforcement edges to
 * highlight topics that should be reviewed after mastering a core concept.
 */
export function computeMasteryRipple(
  graph: CurriculumGraph,
  updatedNodeId: string,
  masteryDelta: number,
  damping = 0.35,
): Map<string, number> {
  const adj = buildAdjacency(graph);
  const ripple = new Map<string, number>();
  if (!adj.nodeMap.has(updatedNodeId) || masteryDelta === 0) return ripple;

  const queue: Array<{ readonly id: string; readonly delta: number }> = [
    { id: updatedNodeId, delta: masteryDelta },
  ];
  const seen = new Set<string>([updatedNodeId]);

  while (queue.length > 0) {
    const item = queue.shift();
    if (!item) break;
    for (const edge of adj.outgoing.get(item.id) ?? []) {
      const nextDelta = item.delta * damping * Math.min(1, Math.max(0.1, edge.weight));
      if (Math.abs(nextDelta) < 0.01) continue;
      ripple.set(edge.to, (ripple.get(edge.to) ?? 0) + nextDelta);
      if (!seen.has(edge.to)) {
        seen.add(edge.to);
        queue.push({ id: edge.to, delta: nextDelta });
      }
    }
  }

  return ripple;
}
