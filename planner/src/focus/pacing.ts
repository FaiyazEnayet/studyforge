/**
 * Burnout guardrails, weekly ramp-up limits, and pre-exam taper schedules.
 */

import { roundTo } from "../core/stats.js";

export interface DailyBudgetCurvePoint {
  readonly dayIndex: number;
  readonly recommendedMinutes: number;
  readonly isRestDay: boolean;
  readonly phase: "ramp" | "steady" | "taper" | "rest" | "exam_day";
}

/**
 * Generate a daily study-budget curve that ramps up smoothly, holds steady,
 * respects rest days, and tapers down right before exam day to prevent burnout.
 */
export function generatePacingCurve(
  horizonDays: number,
  targetDailyMinutes: number,
  restDays: readonly number[],
  examDays: readonly number[],
  options?: {
    readonly rampDays?: number;
    readonly taperDays?: number;
    readonly rampStartFactor?: number;
    readonly taperEndFactor?: number;
  },
): DailyBudgetCurvePoint[] {
  const restSet = new Set(restDays);
  const examSet = new Set(examDays);
  const rampDays = Math.max(0, options?.rampDays ?? 2);
  const taperDays = Math.max(0, options?.taperDays ?? 2);
  const rampStart = options?.rampStartFactor ?? 0.65;
  const taperEnd = options?.taperEndFactor ?? 0.55;

  const finalExam = examDays.length > 0 ? Math.max(...examDays) : horizonDays;
  const points: DailyBudgetCurvePoint[] = [];

  for (let d = 0; d < horizonDays; d += 1) {
    if (examSet.has(d)) {
      points.push({
        dayIndex: d,
        recommendedMinutes: Math.round(targetDailyMinutes * 0.25),
        isRestDay: false,
        phase: "exam_day",
      });
      continue;
    }
    if (restSet.has(d)) {
      points.push({
        dayIndex: d,
        recommendedMinutes: 0,
        isRestDay: true,
        phase: "rest",
      });
      continue;
    }

    let factor = 1.0;
    let phase: DailyBudgetCurvePoint["phase"] = "steady";

    if (rampDays > 0 && d < rampDays) {
      const t = d / Math.max(1, rampDays);
      factor = rampStart + (1 - rampStart) * t;
      phase = "ramp";
    } else if (taperDays > 0 && finalExam - d > 0 && finalExam - d <= taperDays) {
      const remaining = finalExam - d;
      const t = remaining / Math.max(1, taperDays);
      factor = taperEnd + (1 - taperEnd) * t;
      phase = "taper";
    }

    points.push({
      dayIndex: d,
      recommendedMinutes: Math.round((targetDailyMinutes * factor) / 5) * 5,
      isRestDay: false,
      phase,
    });
  }

  return points;
}

/**
 * Evaluate week-over-week study-load ramp rate to flag aggressive spikes (>20%).
 */
export function checkWeeklyRampRate(
  dailyMinutes: readonly number[],
): {
  readonly weeklyTotals: readonly number[];
  readonly maxIncreasePct: number;
  readonly hasSpike: boolean;
} {
  const weeklyTotals: number[] = [];
  for (let i = 0; i < dailyMinutes.length; i += 7) {
    const slice = dailyMinutes.slice(i, i + 7);
    weeklyTotals.push(slice.reduce((a, b) => a + b, 0));
  }

  let maxIncreasePct = 0;
  for (let i = 1; i < weeklyTotals.length; i += 1) {
    const prev = weeklyTotals[i - 1] ?? 0;
    const curr = weeklyTotals[i] ?? 0;
    if (prev > 0 && curr > prev) {
      const pct = ((curr - prev) / prev) * 100;
      if (pct > maxIncreasePct) maxIncreasePct = pct;
    }
  }

  return {
    weeklyTotals,
    maxIncreasePct: roundTo(maxIncreasePct, 1),
    hasSpike: maxIncreasePct > 20,
  };
}
