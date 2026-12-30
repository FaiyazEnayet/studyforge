/**
 * Daily workload balance analytics beyond scalar CV.
 *
 * Computes Gini index, normalized Shannon entropy, budget utilization,
 * peak-to-mean ratio, consecutive heavy-day streaks, and rest-day adherence.
 */

import {
  coefficientOfVariation,
  giniCoefficient,
  mean,
  median,
  normalizedEntropy,
  quantile,
  roundTo,
} from "../core/stats.js";
import type { ScheduledBlock } from "../core/types.js";
import { blockDurationMinutes } from "../core/validation.js";

export interface DailyLoadEntry {
  readonly dayIndex: number;
  readonly minutes: number;
  readonly blockCount: number;
  readonly isRestDay: boolean;
  readonly budgetUtilization: number;
  readonly status: "rest" | "under" | "balanced" | "heavy" | "over_budget";
}

export interface LoadBalanceReport {
  readonly horizonDays: number;
  readonly activeDays: number;
  readonly restDays: number;
  readonly totalMinutes: number;
  readonly meanActiveMinutes: number;
  readonly medianActiveMinutes: number;
  readonly p90ActiveMinutes: number;
  readonly maxDailyMinutes: number;
  readonly minActiveMinutes: number;
  readonly peakToMeanRatio: number;
  readonly cvActiveDays: number;
  readonly cvAllNonRestDays: number;
  readonly gini: number;
  readonly entropy: number;
  readonly longestActiveStreak: number;
  readonly restDayViolations: readonly number[];
  readonly overBudgetDays: readonly number[];
  readonly balanceScore: number;
  readonly dailyEntries: readonly DailyLoadEntry[];
}

export interface LoadBalanceOptions {
  readonly dailyBudgetMinutes?: number;
  readonly horizonDays?: number;
  readonly restDays?: readonly number[];
}

/**
 * Evaluate workload balance across an entire study horizon.
 */
export function analyzeLoadBalance(
  blocks: readonly ScheduledBlock[],
  options?: LoadBalanceOptions,
): LoadBalanceReport {
  const budget = Math.max(1, options?.dailyBudgetMinutes ?? 120);
  const restSet = new Set(options?.restDays ?? []);

  const byDayMinutes = new Map<number, number>();
  const byDayCount = new Map<number, number>();
  let maxObservedDay = -1;

  for (const blk of blocks) {
    byDayMinutes.set(blk.dayIndex, (byDayMinutes.get(blk.dayIndex) ?? 0) + blockDurationMinutes(blk));
    byDayCount.set(blk.dayIndex, (byDayCount.get(blk.dayIndex) ?? 0) + 1);
    if (blk.dayIndex > maxObservedDay) maxObservedDay = blk.dayIndex;
  }

  for (const rd of restSet) {
    if (rd > maxObservedDay) maxObservedDay = rd;
  }

  const horizonDays = options?.horizonDays ?? Math.max(1, maxObservedDay + 1);
  const dailyEntries: DailyLoadEntry[] = [];
  const activeTotals: number[] = [];
  const nonRestTotals: number[] = [];
  const restDayViolations: number[] = [];
  const overBudgetDays: number[] = [];

  let longestActiveStreak = 0;
  let currentStreak = 0;
  let totalMinutes = 0;

  for (let d = 0; d < horizonDays; d += 1) {
    const minutes = byDayMinutes.get(d) ?? 0;
    const blockCount = byDayCount.get(d) ?? 0;
    const isRest = restSet.has(d);
    const utilization = roundTo(minutes / budget, 3);

    totalMinutes += minutes;

    if (isRest && minutes > 0) {
      restDayViolations.push(d);
    }
    if (minutes > budget) {
      overBudgetDays.push(d);
    }

    let status: DailyLoadEntry["status"];
    if (isRest && minutes === 0) {
      status = "rest";
    } else if (minutes > budget) {
      status = "over_budget";
    } else if (minutes >= budget * 0.85) {
      status = "heavy";
    } else if (minutes >= budget * 0.45) {
      status = "balanced";
    } else {
      status = "under";
    }

    if (minutes > 0) {
      activeTotals.push(minutes);
      currentStreak += 1;
      if (currentStreak > longestActiveStreak) longestActiveStreak = currentStreak;
    } else {
      currentStreak = 0;
    }

    if (!isRest) {
      nonRestTotals.push(minutes);
    }

    dailyEntries.push({
      dayIndex: d,
      minutes,
      blockCount,
      isRestDay: isRest,
      budgetUtilization: utilization,
      status,
    });
  }

  const meanActive = mean(activeTotals);
  const maxDaily = activeTotals.length > 0 ? Math.max(...activeTotals) : 0;
  const minActive = activeTotals.length > 0 ? Math.min(...activeTotals) : 0;
  const cvActive = coefficientOfVariation(activeTotals);
  const cvNonRest = coefficientOfVariation(nonRestTotals);
  const gini = giniCoefficient(nonRestTotals);
  const entropy = normalizedEntropy(nonRestTotals);
  const peakToMean = meanActive > 0 ? maxDaily / meanActive : 0;

  // Composite 0-100 balance score penalizing imbalance, over-budget days, and rest violations.
  const cvPenalty = Math.min(40, cvActive * 65);
  const overPenalty = Math.min(25, overBudgetDays.length * 8);
  const restPenalty = Math.min(25, restDayViolations.length * 12);
  const balanceScore = roundTo(Math.max(0, 100 - cvPenalty - overPenalty - restPenalty), 1);

  return {
    horizonDays,
    activeDays: activeTotals.length,
    restDays: restSet.size,
    totalMinutes,
    meanActiveMinutes: roundTo(meanActive, 2),
    medianActiveMinutes: roundTo(median(activeTotals), 2),
    p90ActiveMinutes: roundTo(quantile(activeTotals, 0.9), 2),
    maxDailyMinutes: maxDaily,
    minActiveMinutes: minActive,
    peakToMeanRatio: roundTo(peakToMean, 3),
    cvActiveDays: roundTo(cvActive, 4),
    cvAllNonRestDays: roundTo(cvNonRest, 4),
    gini: roundTo(gini, 4),
    entropy: roundTo(entropy, 4),
    longestActiveStreak,
    restDayViolations,
    overBudgetDays,
    balanceScore,
    dailyEntries,
  };
}
