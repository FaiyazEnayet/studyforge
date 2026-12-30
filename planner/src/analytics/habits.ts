/**
 * Deep study habit analytics: interleaving index, context-switching cost,
 * goal burn-down series, moving averages, and load anomaly detection.
 */

import type { ScheduledBlock } from "../core/types.js";

export interface InterleavingReport {
  readonly totalTransitions: number;
  readonly topicSwitches: number;
  readonly interleavingIndex: number;
  readonly estimatedSwitchPenaltyMinutes: number;
  readonly longestSingleTopicRun: number;
}

export interface BurnDownPoint {
  readonly dayIndex: number;
  readonly remainingTargetMinutes: number;
  readonly idealRemainingMinutes: number;
  readonly completedMinutesCumulative: number;
  readonly varianceMinutes: number;
}

export interface LoadAnomaly {
  readonly dayIndex: number;
  readonly minutes: number;
  readonly zScore: number;
  readonly kind: "spike" | "dip";
}

export interface StudyHabitScorecard {
  readonly consistencyScore: number;
  readonly interleavingScore: number;
  readonly completionRate: number;
  readonly morningPreferenceRatio: number;
  readonly overallGrade: "A" | "B" | "C" | "D" | "F";
  readonly overallScore: number;
}

/**
 * Measure topic interleaving and estimated cognitive context-switching cost.
 */
export function analyzeInterleaving(
  blocks: readonly ScheduledBlock[],
  switchPenaltyMinutes = 6,
): InterleavingReport {
  const study = blocks
    .filter((b) => b.kind !== "break")
    .sort((a, b) => a.dayIndex - b.dayIndex || a.startMinute - b.startMinute);

  let totalTransitions = 0;
  let topicSwitches = 0;
  let longestRun = study.length > 0 ? 1 : 0;
  let currentRun = study.length > 0 ? 1 : 0;

  for (let i = 1; i < study.length; i += 1) {
    const prev = study[i - 1]!;
    const curr = study[i]!;
    if (curr.dayIndex !== prev.dayIndex) {
      currentRun = 1;
      continue;
    }
    totalTransitions += 1;
    if (curr.topicId !== prev.topicId) {
      topicSwitches += 1;
      currentRun = 1;
    } else {
      currentRun += 1;
      if (currentRun > longestRun) longestRun = currentRun;
    }
  }

  const interleavingIndex = totalTransitions > 0 ? topicSwitches / totalTransitions : 0;
  return {
    totalTransitions,
    topicSwitches,
    interleavingIndex: round3(interleavingIndex),
    estimatedSwitchPenaltyMinutes: Math.round(topicSwitches * Math.max(0, switchPenaltyMinutes)),
    longestSingleTopicRun: longestRun,
  };
}

/**
 * Build a day-by-day goal burn-down series comparing actual remaining minutes
 * against a linear ideal pace.
 */
export function computeGoalBurnDown(
  blocks: readonly ScheduledBlock[],
  targetTotalMinutes: number,
  horizonDays: number,
): BurnDownPoint[] {
  const days = Math.max(1, Math.floor(horizonDays));
  const target = Math.max(0, targetTotalMinutes);
  const completedByDay = new Map<number, number>();

  for (const block of blocks) {
    if (block.kind === "break" || !block.completed) continue;
    const dur = Math.max(0, block.endMinute - block.startMinute);
    completedByDay.set(block.dayIndex, (completedByDay.get(block.dayIndex) ?? 0) + dur);
  }

  const points: BurnDownPoint[] = [];
  let cumulative = 0;

  for (let day = 0; day < days; day += 1) {
    cumulative += completedByDay.get(day) ?? 0;
    const remaining = Math.max(0, target - cumulative);
    const ideal = Math.max(0, target * (1 - (day + 1) / days));
    points.push({
      dayIndex: day,
      remainingTargetMinutes: Math.round(remaining),
      idealRemainingMinutes: Math.round(ideal),
      completedMinutesCumulative: Math.round(cumulative),
      varianceMinutes: Math.round(remaining - ideal),
    });
  }

  return points;
}

/**
 * Compute a simple trailing moving average over daily study totals.
 */
export function trailingMovingAverage(
  values: readonly number[],
  windowSize: number,
): number[] {
  const w = Math.max(1, Math.floor(windowSize));
  const out: number[] = [];
  let running = 0;

  for (let i = 0; i < values.length; i += 1) {
    running += values[i] ?? 0;
    if (i >= w) {
      running -= values[i - w] ?? 0;
    }
    const count = Math.min(i + 1, w);
    out.push(round3(running / count));
  }

  return out;
}

/**
 * Flag days whose study load deviates sharply from the plan average using z-score.
 */
export function detectDailyLoadAnomalies(
  blocks: readonly ScheduledBlock[],
  zThreshold = 1.75,
): LoadAnomaly[] {
  const totals = new Map<number, number>();
  for (const block of blocks) {
    if (block.kind === "break") continue;
    const dur = Math.max(0, block.endMinute - block.startMinute);
    totals.set(block.dayIndex, (totals.get(block.dayIndex) ?? 0) + dur);
  }
  if (totals.size < 3) return [];

  const values = [...totals.values()];
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const variance = values.reduce((acc, v) => acc + (v - mean) * (v - mean), 0) / values.length;
  const std = Math.sqrt(variance);
  if (std < 1e-6) return [];

  const anomalies: LoadAnomaly[] = [];
  for (const [dayIndex, minutes] of [...totals.entries()].sort((a, b) => a[0] - b[0])) {
    const z = (minutes - mean) / std;
    if (Math.abs(z) >= zThreshold) {
      anomalies.push({
        dayIndex,
        minutes,
        zScore: round3(z),
        kind: z > 0 ? "spike" : "dip",
      });
    }
  }
  return anomalies;
}

/**
 * Generate a normalized 0..100 habit scorecard summarizing consistency,
 * interleaving balance, completion rate, and morning focus.
 */
export function scoreStudyHabits(blocks: readonly ScheduledBlock[]): StudyHabitScorecard {
  const study = blocks.filter((b) => b.kind !== "break");
  if (study.length === 0) {
    return {
      consistencyScore: 0,
      interleavingScore: 0,
      completionRate: 0,
      morningPreferenceRatio: 0,
      overallGrade: "F",
      overallScore: 0,
    };
  }

  const totals = new Map<number, number>();
  let completed = 0;
  let morning = 0;

  for (const b of study) {
    const dur = Math.max(0, b.endMinute - b.startMinute);
    totals.set(b.dayIndex, (totals.get(b.dayIndex) ?? 0) + dur);
    if (b.completed) completed += 1;
    if (b.startMinute < 12 * 60) morning += 1;
  }

  const vals = [...totals.values()];
  const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
  const variance = vals.reduce((acc, v) => acc + (v - mean) * (v - mean), 0) / vals.length;
  const cv = mean > 0 ? Math.sqrt(variance) / mean : 1;
  const consistencyScore = Math.max(0, Math.min(100, (1 - Math.min(1, cv)) * 100));

  const il = analyzeInterleaving(study);
  const idealInterleave = 0.5;
  const interleavingScore = Math.max(
    0,
    Math.min(100, (1 - Math.abs(il.interleavingIndex - idealInterleave) / 0.5) * 100),
  );

  const completionRate = completed / study.length;
  const morningPreferenceRatio = morning / study.length;

  const overallScore =
    consistencyScore * 0.4 + interleavingScore * 0.25 + completionRate * 100 * 0.35;

  const overallGrade: StudyHabitScorecard["overallGrade"] =
    overallScore >= 90
      ? "A"
      : overallScore >= 80
        ? "B"
        : overallScore >= 70
          ? "C"
          : overallScore >= 60
            ? "D"
            : "F";

  return {
    consistencyScore: round2(consistencyScore),
    interleavingScore: round2(interleavingScore),
    completionRate: round3(completionRate),
    morningPreferenceRatio: round3(morningPreferenceRatio),
    overallGrade,
    overallScore: round2(overallScore),
  };
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}
