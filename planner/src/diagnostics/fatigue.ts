/**
 * Ultradian fatigue scoring and cognitive recovery modeling.
 *
 * Complements binary fatigue_run diagnostics with a continuous load index
 * that captures consecutive duration, break sufficiency, difficulty spikes,
 * and late-evening cognitive cost.
 */

import { clamp, mean, roundTo } from "../core/stats.js";
import type { ScheduledBlock } from "../core/types.js";
import { blockDurationMinutes, compareBlocks } from "../core/validation.js";

export interface FatigueRunSummary {
  readonly dayIndex: number;
  readonly blockIds: readonly string[];
  readonly startMinute: number;
  readonly endMinute: number;
  readonly studyMinutes: number;
  readonly wallMinutes: number;
  readonly meanDifficulty: number;
  readonly fatigueScore: number;
  readonly severity: "healthy" | "elevated" | "strained" | "burnout_risk";
}

export interface DayFatigueReport {
  readonly dayIndex: number;
  readonly totalMinutes: number;
  readonly maxRunMinutes: number;
  readonly runCount: number;
  readonly peakFatigueScore: number;
  readonly averageFatigueScore: number;
  readonly runs: readonly FatigueRunSummary[];
}

export interface FatigueModelOptions {
  readonly maxConsecutiveMinutes?: number;
  readonly minBreakMinutes?: number;
  readonly eveningThresholdMinute?: number;
  readonly difficultyMultiplier?: number;
  readonly recoveryHalfLifeMinutes?: number;
}

/**
 * Compute continuous fatigue score in [0, 100] for a single study run.
 */
export function scoreFatigueRun(
  studyMinutes: number,
  meanDifficulty: number,
  startMinute: number,
  endMinute: number,
  options?: FatigueModelOptions,
): number {
  const limit = options?.maxConsecutiveMinutes ?? 120;
  const eveningStart = options?.eveningThresholdMinute ?? 21 * 60;
  const diffMult = options?.difficultyMultiplier ?? 0.14;

  const durationRatio = studyMinutes / Math.max(30, limit);
  const baseLoad = 45 * (durationRatio ** 1.35);
  const difficultyFactor = 1 + diffMult * (clamp(meanDifficulty, 1, 5) - 2.5);

  const eveningOverlap = Math.max(0, endMinute - Math.max(startMinute, eveningStart));
  const eveningPenalty = Math.min(20, eveningOverlap * 0.18);

  return roundTo(clamp(baseLoad * difficultyFactor + eveningPenalty, 0, 100), 2);
}

/**
 * Classify a continuous fatigue score into an actionable tier.
 */
export function classifyFatigueScore(
  score: number,
): "healthy" | "elevated" | "strained" | "burnout_risk" {
  if (score < 35) return "healthy";
  if (score < 60) return "elevated";
  if (score < 82) return "strained";
  return "burnout_risk";
}

/**
 * Analyze fatigue runs across every active day in a schedule.
 */
export function analyzeFatigue(
  blocks: readonly ScheduledBlock[],
  options?: FatigueModelOptions,
): {
  readonly days: readonly DayFatigueReport[];
  readonly peakScore: number;
  readonly meanDailyPeak: number;
  readonly burnoutRiskDays: readonly number[];
  readonly recoveryDeficitMinutes: number;
} {
  const minBreak = options?.minBreakMinutes ?? 10;
  const limit = options?.maxConsecutiveMinutes ?? 120;

  const byDay = new Map<number, ScheduledBlock[]>();
  for (const blk of blocks) {
    const arr = byDay.get(blk.dayIndex);
    if (arr) arr.push(blk);
    else byDay.set(blk.dayIndex, [blk]);
  }

  const dayReports: DayFatigueReport[] = [];
  let peakScore = 0;
  let recoveryDeficitMinutes = 0;
  const burnoutRiskDays: number[] = [];

  for (const day of [...byDay.keys()].sort((a, b) => a - b)) {
    const sorted = [...(byDay.get(day) ?? [])].sort(compareBlocks);
    if (sorted.length === 0) continue;

    const runs: FatigueRunSummary[] = [];
    let current: ScheduledBlock[] = [sorted[0] as ScheduledBlock];
    let prevEnd = (sorted[0] as ScheduledBlock).endMinute;

    const flush = (group: readonly ScheduledBlock[]): void => {
      const start = group[0]?.startMinute ?? 0;
      let end = group[0]?.endMinute ?? 0;
      let studyMinutes = 0;
      let diffSum = 0;
      for (const b of group) {
        if (b.endMinute > end) end = b.endMinute;
        studyMinutes += blockDurationMinutes(b);
        diffSum += b.difficulty ?? 2.5;
      }
      const meanDiff = diffSum / Math.max(1, group.length);
      const score = scoreFatigueRun(studyMinutes, meanDiff, start, end, options);
      const severity = classifyFatigueScore(score);
      if (studyMinutes > limit) {
        recoveryDeficitMinutes += Math.ceil((studyMinutes - limit) * 0.25) + minBreak;
      }
      runs.push({
        dayIndex: day,
        blockIds: group.map((b) => b.blockId),
        startMinute: start,
        endMinute: end,
        studyMinutes,
        wallMinutes: end - start,
        meanDifficulty: roundTo(meanDiff, 2),
        fatigueScore: score,
        severity,
      });
    };

    for (let i = 1; i < sorted.length; i += 1) {
      const blk = sorted[i] as ScheduledBlock;
      if (blk.startMinute - prevEnd < minBreak) {
        current.push(blk);
      } else {
        flush(current);
        current = [blk];
      }
      if (blk.endMinute > prevEnd) prevEnd = blk.endMinute;
    }
    flush(current);

    const runScores = runs.map((r) => r.fatigueScore);
    const dayPeak = Math.max(0, ...runScores);
    const maxRun = Math.max(0, ...runs.map((r) => r.studyMinutes));
    const totalMinutes = sorted.reduce((acc, b) => acc + blockDurationMinutes(b), 0);

    if (dayPeak > peakScore) peakScore = dayPeak;
    if (dayPeak >= 82) burnoutRiskDays.push(day);

    dayReports.push({
      dayIndex: day,
      totalMinutes,
      maxRunMinutes: maxRun,
      runCount: runs.length,
      peakFatigueScore: dayPeak,
      averageFatigueScore: roundTo(mean(runScores), 2),
      runs,
    });
  }

  return {
    days: dayReports,
    peakScore,
    meanDailyPeak: roundTo(mean(dayReports.map((d) => d.peakFatigueScore)), 2),
    burnoutRiskDays,
    recoveryDeficitMinutes,
  };
}

/**
 * Estimate recommended break minutes after a continuous study run.
 */
export function recommendedBreakMinutes(
  runMinutes: number,
  meanDifficulty = 2.5,
  minBreakMinutes = 10,
): number {
  const base = Math.max(minBreakMinutes, Math.round(runMinutes * 0.15));
  const diffBonus = meanDifficulty >= 3.5 ? 5 : 0;
  return Math.min(45, base + diffBonus);
}
