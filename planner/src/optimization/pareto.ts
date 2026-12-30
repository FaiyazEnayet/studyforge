/**
 * Multi-objective Pareto frontier solver for study schedule candidates.
 *
 * Evaluates competing plans across utility (higher is better), fatigue
 * (lower is better), and deadline risk (lower is better) using exact
 * non-dominated sorting, crowding distance, and knee-point selection.
 */

import { diagnoseSchedule } from "../diagnostics/diagnostics.js";
import type { ScheduledBlock } from "../core/types.js";
import { simulateBurnoutDynamics } from "../sim/burnout.js";

export interface ObjectiveVector {
  /** Expected learning utility or weighted study value (higher is better). */
  readonly utility: number;
  /** Peak or cumulative cognitive fatigue penalty (lower is better). */
  readonly fatigue: number;
  /** Deadline overrun and tight-buffer risk score (lower is better). */
  readonly deadlineRisk: number;
}

export interface EvaluatedCandidate<T = readonly ScheduledBlock[]> {
  readonly id: string;
  readonly payload: T;
  readonly objectives: ObjectiveVector;
  readonly rank?: number;
  readonly crowdingDistance?: number;
}

export interface ParetoFrontResult<T = readonly ScheduledBlock[]> {
  readonly fronts: readonly (readonly EvaluatedCandidate<T>[])[];
  readonly frontier: readonly EvaluatedCandidate<T>[];
  readonly dominated: readonly EvaluatedCandidate<T>[];
  readonly kneePoint: EvaluatedCandidate<T> | null;
  readonly hypervolumeApprox: number;
}

/**
 * Return true if objective vector `a` strictly Pareto-dominates `b`.
 * Maximizes `utility`, minimizes `fatigue` and `deadlineRisk`.
 */
export function dominates(a: ObjectiveVector, b: ObjectiveVector): boolean {
  const noWorse =
    a.utility >= b.utility &&
    a.fatigue <= b.fatigue &&
    a.deadlineRisk <= b.deadlineRisk;
  const strictlyBetter =
    a.utility > b.utility ||
    a.fatigue < b.fatigue ||
    a.deadlineRisk < b.deadlineRisk;
  return noWorse && strictlyBetter;
}

/**
 * Evaluate a `ScheduledBlock[]` candidate into the 3-objective vector used by
 * the Pareto solver.
 */
export function evaluateScheduleObjectives(
  blocks: readonly ScheduledBlock[],
  targetTotalMinutes?: number,
): ObjectiveVector {
  const report = diagnoseSchedule(blocks);
  const burnout = simulateBurnoutDynamics(blocks);

  let weightedUtility = 0;
  let missedDeadlines = 0;
  let tightDeadlines = 0;
  let overlaps = 0;

  for (const b of blocks) {
    if (b.kind === "break") continue;
    const dur = Math.max(0, b.endMinute - b.startMinute);
    const diffBoost = 0.75 + 0.5 * Math.min(1, Math.max(0, b.difficulty ?? 0.5));
    const kindBoost =
      b.kind === "mock_exam" ? 1.25 : b.kind === "practice" ? 1.12 : 1.0;
    weightedUtility += dur * diffBoost * kindBoost;
  }

  for (const issue of report.issues) {
    if (issue.kind === "missed_deadline") missedDeadlines += 1;
    else if (issue.kind === "tight_deadline") tightDeadlines += 1;
    else if (issue.kind === "overlap") overlaps += 1;
  }

  const denom = Math.max(60, targetTotalMinutes ?? Math.max(60, report.totalMinutes));
  const utility = Math.round((weightedUtility / denom) * 10000) / 10000;
  const fatigue =
    Math.round((burnout.peakFatigue * 0.65 + (1 - burnout.averageEfficiency) * 0.35) * 10000) /
    10000;
  const deadlineRisk =
    Math.round(
      Math.min(1, missedDeadlines * 0.35 + tightDeadlines * 0.12 + overlaps * 0.2) * 10000,
    ) / 10000;

  return { utility, fatigue, deadlineRisk };
}

/**
 * Compute NSGA-II style non-dominated fronts and crowding distances.
 */
export function solveParetoFrontier<T>(
  candidates: readonly EvaluatedCandidate<T>[],
): ParetoFrontResult<T> {
  if (candidates.length === 0) {
    return {
      fronts: [],
      frontier: [],
      dominated: [],
      kneePoint: null,
      hypervolumeApprox: 0,
    };
  }

  const n = candidates.length;
  const dominatedSets: number[][] = Array.from({ length: n }, () => []);
  const dominationCounts = new Array<number>(n).fill(0);
  const frontIndices: number[][] = [[]];

  for (let p = 0; p < n; p += 1) {
    const candP = candidates[p]!;
    for (let q = 0; q < n; q += 1) {
      if (p === q) continue;
      const candQ = candidates[q]!;
      if (dominates(candP.objectives, candQ.objectives)) {
        dominatedSets[p]!.push(q);
      } else if (dominates(candQ.objectives, candP.objectives)) {
        dominationCounts[p] = (dominationCounts[p] ?? 0) + 1;
      }
    }
    if ((dominationCounts[p] ?? 0) === 0) {
      frontIndices[0]!.push(p);
    }
  }

  let currentFront = 0;
  while (frontIndices[currentFront] && frontIndices[currentFront]!.length > 0) {
    const nextFront: number[] = [];
    for (const p of frontIndices[currentFront]!) {
      for (const q of dominatedSets[p]!) {
        const nextCount = (dominationCounts[q] ?? 0) - 1;
        dominationCounts[q] = nextCount;
        if (nextCount === 0) nextFront.push(q);
      }
    }
    currentFront += 1;
    if (nextFront.length > 0) frontIndices.push(nextFront);
  }

  const fronts: EvaluatedCandidate<T>[][] = frontIndices.map((indices, rank) => {
    const group = indices.map((idx) => ({ ...candidates[idx]!, rank }));
    assignCrowdingDistances(group);
    return group;
  });

  const frontier = fronts[0] ?? [];
  const dominated = fronts.slice(1).flat();
  const kneePoint = selectKneePoint(frontier);
  const hypervolumeApprox = computeUtilityFatigueHypervolume(frontier);

  return {
    fronts,
    frontier,
    dominated,
    kneePoint,
    hypervolumeApprox,
  };
}

function assignCrowdingDistances<T>(front: Array<{ -readonly [K in keyof EvaluatedCandidate<T>]: EvaluatedCandidate<T>[K] }>): void {
  const m = front.length;
  if (m === 0) return;
  for (const item of front) item.crowdingDistance = 0;
  if (m <= 2) {
    for (const item of front) item.crowdingDistance = Number.POSITIVE_INFINITY;
    return;
  }

  const dims: Array<keyof ObjectiveVector> = ["utility", "fatigue", "deadlineRisk"];
  for (const dim of dims) {
    front.sort((a, b) => a.objectives[dim] - b.objectives[dim]);
    const minVal = front[0]!.objectives[dim];
    const maxVal = front[m - 1]!.objectives[dim];
    const span = maxVal - minVal;
    front[0]!.crowdingDistance = Number.POSITIVE_INFINITY;
    front[m - 1]!.crowdingDistance = Number.POSITIVE_INFINITY;
    if (span <= 1e-9) continue;

    for (let i = 1; i < m - 1; i += 1) {
      if (!Number.isFinite(front[i]!.crowdingDistance ?? 0)) continue;
      const diff = front[i + 1]!.objectives[dim] - front[i - 1]!.objectives[dim];
      front[i]!.crowdingDistance = (front[i]!.crowdingDistance ?? 0) + diff / span;
    }
  }
}

/**
 * Select the balanced compromise (knee) solution closest to the ideal point
 * `(maxUtility, minFatigue, minDeadlineRisk)` in normalized objective space.
 */
export function selectKneePoint<T>(
  frontier: readonly EvaluatedCandidate<T>[],
): EvaluatedCandidate<T> | null {
  if (frontier.length === 0) return null;
  if (frontier.length === 1) return frontier[0]!;

  let maxU = Number.NEGATIVE_INFINITY;
  let minU = Number.POSITIVE_INFINITY;
  let maxF = Number.NEGATIVE_INFINITY;
  let minF = Number.POSITIVE_INFINITY;
  let maxR = Number.NEGATIVE_INFINITY;
  let minR = Number.POSITIVE_INFINITY;

  for (const c of frontier) {
    maxU = Math.max(maxU, c.objectives.utility);
    minU = Math.min(minU, c.objectives.utility);
    maxF = Math.max(maxF, c.objectives.fatigue);
    minF = Math.min(minF, c.objectives.fatigue);
    maxR = Math.max(maxR, c.objectives.deadlineRisk);
    minR = Math.min(minR, c.objectives.deadlineRisk);
  }

  let best = frontier[0]!;
  let bestDist = Number.POSITIVE_INFINITY;

  for (const c of frontier) {
    const du = maxU > minU ? (maxU - c.objectives.utility) / (maxU - minU) : 0;
    const df = maxF > minF ? (c.objectives.fatigue - minF) / (maxF - minF) : 0;
    const dr = maxR > minR ? (c.objectives.deadlineRisk - minR) / (maxR - minR) : 0;
    const dist = Math.sqrt(du * du + df * df + dr * dr);
    if (dist < bestDist) {
      bestDist = dist;
      best = c;
    }
  }

  return best;
}

/**
 * Compute exact 2D hypervolume projection in (utility, 1 - fatigue) space
 * relative to reference point (0, 0).
 */
export function computeUtilityFatigueHypervolume<T>(
  frontier: readonly EvaluatedCandidate<T>[],
): number {
  if (frontier.length === 0) return 0;
  const pts = frontier
    .map((c) => ({
      x: Math.max(0, c.objectives.utility),
      y: Math.max(0, 1 - c.objectives.fatigue),
    }))
    .sort((a, b) => a.x - b.x || b.y - a.y);

  let hv = 0;
  let prevX = 0;
  for (let i = 0; i < pts.length; i += 1) {
    const cur = pts[i]!;
    let maxY = cur.y;
    for (let j = i + 1; j < pts.length; j += 1) {
      if (pts[j]!.y > maxY) maxY = pts[j]!.y;
    }
    const width = Math.max(0, cur.x - prevX);
    hv += width * maxY;
    prevX = cur.x;
  }
  return Math.round(hv * 10000) / 10000;
}

/**
 * Deduplicate a Pareto frontier keeping at most one representative per
 * normalized epsilon grid cell.
 */
export function pruneEpsilonFrontier<T>(
  frontier: readonly EvaluatedCandidate<T>[],
  epsilon = 0.05,
): EvaluatedCandidate<T>[] {
  const eps = Math.max(1e-4, epsilon);
  const kept = new Map<string, EvaluatedCandidate<T>>();

  for (const c of frontier) {
    const ku = Math.floor(c.objectives.utility / eps);
    const kf = Math.floor(c.objectives.fatigue / eps);
    const kr = Math.floor(c.objectives.deadlineRisk / eps);
    const key = `${ku}:${kf}:${kr}`;
    const existing = kept.get(key);
    if (!existing || c.objectives.utility > existing.objectives.utility) {
      kept.set(key, c);
    }
  }

  return [...kept.values()].sort((a, b) => b.objectives.utility - a.objectives.utility);
}
