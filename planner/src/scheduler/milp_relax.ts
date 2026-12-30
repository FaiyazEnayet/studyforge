/**
 * Continuous relaxation upper-bound estimator (water-filling dual) for study plans.
 *
 * Computes a fast concave relaxation upper bound on achievable weighted exam
 * recall given total available study minutes, reporting the optimality gap of
 * any discrete schedule.
 */

import { roundTo } from "../core/stats.js";
import type { ScheduledBlock, StudyScenario } from "../core/types.js";
import { projectPlanReadiness } from "../forgetting/recall.js";
import { collectScenarioTopics } from "./greedy.js";

export interface OptimalityBoundReport {
  readonly totalBudgetMinutes: number;
  readonly achievedWeightedRecall: number;
  readonly upperBoundWeightedRecall: number;
  readonly absoluteGap: number;
  readonly relativeGapPct: number;
  readonly dualMultiplier: number;
  readonly allocations: readonly { topicId: string; relaxedMinutes: number }[];
}

/**
 * Compute concave relaxation bound using binary search over the Lagrange multiplier.
 *
 * Topic recall surrogate: `R_i(x_i) = 1 - exp(-x_i / tau_i)` where `tau_i` scales
 * linearly with difficulty.
 */
export function estimateOptimalityBound(
  scenario: StudyScenario,
  blocks: readonly ScheduledBlock[],
): OptimalityBoundReport {
  const restSet = new Set(scenario.restDays);
  let activeDays = 0;
  for (let d = 0; d < scenario.horizonDays; d += 1) {
    if (!restSet.has(d)) activeDays += 1;
  }
  const totalBudgetMinutes = activeDays * scenario.dailyBudgetMinutes;

  const topics = collectScenarioTopics(scenario);
  const weightSum = topics.reduce((acc, t) => acc + t.weight, 0) || 1;
  const taus = topics.map((t) => 35 + t.difficulty * 22);

  // For objective sum w_i (1 - exp(-x_i / tau_i)), derivative wrt x_i is (w_i / tau_i) exp(-x_i / tau_i) = lambda.
  const solveForLambda = (lambda: number): number[] =>
    topics.map((t, idx) => {
      const tau = taus[idx] ?? 80;
      const wNorm = t.weight / weightSum;
      const ratio = wNorm / (tau * Math.max(1e-12, lambda));
      if (ratio <= 1) return 0;
      return tau * Math.log(ratio);
    });

  let lo = 1e-8;
  let hi = 1.0;
  for (let i = 0; i < 60; i += 1) {
    const mid = Math.sqrt(lo * hi);
    const alloc = solveForLambda(mid);
    const used = alloc.reduce((a, b) => a + b, 0);
    if (used > totalBudgetMinutes) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  const optimalAlloc = solveForLambda(hi);
  let upperBound = 0;
  for (let i = 0; i < topics.length; i += 1) {
    const wNorm = (topics[i]?.weight ?? 0) / weightSum;
    const x = optimalAlloc[i] ?? 0;
    const tau = taus[i] ?? 80;
    upperBound += wNorm * (1 - Math.exp(-x / tau));
  }

  const achieved = projectPlanReadiness(scenario.exams, blocks).overallWeightedRecall;
  const boundedUpper = Math.max(achieved, Math.min(1, upperBound));
  const absGap = Math.max(0, boundedUpper - achieved);
  const relGapPct = boundedUpper > 1e-9 ? (absGap / boundedUpper) * 100 : 0;

  return {
    totalBudgetMinutes,
    achievedWeightedRecall: roundTo(achieved, 4),
    upperBoundWeightedRecall: roundTo(boundedUpper, 4),
    absoluteGap: roundTo(absGap, 4),
    relativeGapPct: roundTo(relGapPct, 2),
    dualMultiplier: roundTo(hi, 8),
    allocations: topics.map((t, idx) => ({
      topicId: t.id,
      relaxedMinutes: roundTo(optimalAlloc[idx] ?? 0, 1),
    })),
  };
}
