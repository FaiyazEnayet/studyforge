/**
 * A/B schedule comparator and sensitivity sweep utilities.
 *
 * Compares competing schedules (such as spaced vs. crammed study plans)
 * across diagnostics, burnout, and Monte Carlo exam performance.
 */

import { diagnoseSchedule } from "../diagnostics/diagnostics.js";
import type { ScheduledBlock } from "../core/types.js";
import { simulateBurnoutDynamics } from "./burnout.js";
import { runMonteCarloExamSim, type SimTopicSpec } from "./monte_carlo.js";

export interface PlanComparisonMetrics {
  readonly label: string;
  readonly totalMinutes: number;
  readonly activeDays: number;
  readonly issueCount: number;
  readonly meanExamScore: number;
  readonly p10ExamScore: number;
  readonly passProbability: number;
  readonly peakFatigue: number;
  readonly averageEfficiency: number;
}

export interface PlanComparisonResult {
  readonly variantA: PlanComparisonMetrics;
  readonly variantB: PlanComparisonMetrics;
  readonly deltaMeanScore: number;
  readonly deltaPassProbability: number;
  readonly deltaPeakFatigue: number;
  readonly winner: "A" | "B" | "tie";
  readonly rationale: string;
}

function evaluatePlan(
  label: string,
  blocks: readonly ScheduledBlock[],
  topics: readonly SimTopicSpec[],
  examDay: number,
  seed: number,
): PlanComparisonMetrics {
  const diag = diagnoseSchedule(blocks);
  const mc = runMonteCarloExamSim(topics, blocks, { examDay, trials: 250, seed });
  const burnout = simulateBurnoutDynamics(blocks, { horizonDays: examDay + 1 });

  return {
    label,
    totalMinutes: diag.totalMinutes,
    activeDays: diag.activeDays,
    issueCount: diag.issues.length,
    meanExamScore: mc.meanScore,
    p10ExamScore: mc.p10Score,
    passProbability: mc.passProbability,
    peakFatigue: burnout.peakFatigue,
    averageEfficiency: burnout.averageEfficiency,
  };
}

/**
 * Compare two candidate schedules on identical topic specs and simulation seed.
 */
export function compareStudyPlans(
  labelA: string,
  blocksA: readonly ScheduledBlock[],
  labelB: string,
  blocksB: readonly ScheduledBlock[],
  topics: readonly SimTopicSpec[],
  examDay: number,
  seed = 1337,
): PlanComparisonResult {
  const variantA = evaluatePlan(labelA, blocksA, topics, examDay, seed);
  const variantB = evaluatePlan(labelB, blocksB, topics, examDay, seed);

  const deltaMeanScore = round4(variantB.meanExamScore - variantA.meanExamScore);
  const deltaPassProbability = round4(variantB.passProbability - variantA.passProbability);
  const deltaPeakFatigue = round4(variantB.peakFatigue - variantA.peakFatigue);

  const scoreA =
    variantA.meanExamScore * 0.55 +
    variantA.passProbability * 0.25 +
    variantA.averageEfficiency * 0.2 -
    variantA.issueCount * 0.03;
  const scoreB =
    variantB.meanExamScore * 0.55 +
    variantB.passProbability * 0.25 +
    variantB.averageEfficiency * 0.2 -
    variantB.issueCount * 0.03;

  let winner: PlanComparisonResult["winner"] = "tie";
  let rationale = "Both plans achieve equivalent composite readiness and fatigue profiles.";
  if (scoreB - scoreA > 0.015) {
    winner = "B";
    rationale = `${labelB} outperforms ${labelA} on composite score, retention, and fatigue balance.`;
  } else if (scoreA - scoreB > 0.015) {
    winner = "A";
    rationale = `${labelA} outperforms ${labelB} on composite score, retention, and fatigue balance.`;
  }

  return {
    variantA,
    variantB,
    deltaMeanScore,
    deltaPassProbability,
    deltaPeakFatigue,
    winner,
    rationale,
  };
}

/**
 * Sweep daily study caps across a plan to observe score and burnout elasticity.
 */
export function runSensitivitySweep(
  topics: readonly SimTopicSpec[],
  blocks: readonly ScheduledBlock[],
  examDay: number,
  sleepLevels: readonly number[] = [0.6, 0.75, 0.85, 0.95],
): Array<{
  readonly sleepQuality: number;
  readonly meanScore: number;
  readonly passProbability: number;
}> {
  return sleepLevels.map((sleepQuality) => {
    const mc = runMonteCarloExamSim(topics, blocks, {
      examDay,
      trials: 180,
      sleepQuality,
      seed: 9001,
    });
    return {
      sleepQuality,
      meanScore: mc.meanScore,
      passProbability: mc.passProbability,
    };
  });
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}
