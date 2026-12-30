/**
 * Fatigue, cognitive load, and sleep-debt dynamics model over multi-day plans.
 */

import type { ScheduledBlock } from "../core/types.js";

export interface DailyFatigueState {
  readonly dayIndex: number;
  readonly studyMinutes: number;
  readonly lateMinutes: number;
  readonly sleepDebtHours: number;
  readonly fatigueLevel: number;
  readonly efficiencyMultiplier: number;
  readonly burnoutRisk: "low" | "moderate" | "high" | "critical";
}

export interface BurnoutModelOptions {
  readonly targetDailyMinutes?: number;
  readonly recoveryRatePerRestDay?: number;
  readonly lateMinuteCutoff?: number;
  readonly targetSleepHours?: number;
  readonly baseSleepHours?: number;
  readonly horizonDays?: number;
}

export interface BurnoutReport {
  readonly dailyStates: readonly DailyFatigueState[];
  readonly peakFatigue: number;
  readonly peakDayIndex: number;
  readonly averageEfficiency: number;
  readonly criticalDayCount: number;
  readonly recommendedRestDays: readonly number[];
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function classifyRisk(fatigue: number): DailyFatigueState["burnoutRisk"] {
  if (fatigue >= 0.85) return "critical";
  if (fatigue >= 0.65) return "high";
  if (fatigue >= 0.4) return "moderate";
  return "low";
}

/**
 * Simulate cumulative fatigue and cognitive efficiency across each day of a
 * study plan.
 */
export function simulateBurnoutDynamics(
  blocks: readonly ScheduledBlock[],
  options?: BurnoutModelOptions,
): BurnoutReport {
  const targetDaily = Math.max(60, options?.targetDailyMinutes ?? 240);
  const recoveryRate = clamp(options?.recoveryRatePerRestDay ?? 0.28, 0.05, 0.8);
  const lateCutoff = options?.lateMinuteCutoff ?? 22 * 60;
  const targetSleep = options?.targetSleepHours ?? 8;
  const baseSleep = options?.baseSleepHours ?? 7.5;

  const byDay = new Map<number, { study: number; late: number }>();
  let maxDay = 0;

  for (const block of blocks) {
    if (block.kind === "break") continue;
    const dur = Math.max(0, block.endMinute - block.startMinute);
    const late = Math.max(0, block.endMinute - Math.max(block.startMinute, lateCutoff));
    const entry = byDay.get(block.dayIndex) ?? { study: 0, late: 0 };
    entry.study += dur;
    entry.late += late;
    byDay.set(block.dayIndex, entry);
    if (block.dayIndex > maxDay) maxDay = block.dayIndex;
  }

  const horizon = Math.max(maxDay + 1, options?.horizonDays ?? maxDay + 1);
  const dailyStates: DailyFatigueState[] = [];
  const recommendedRestDays: number[] = [];

  let fatigue = 0;
  let sleepDebt = Math.max(0, targetSleep - baseSleep);
  let peakFatigue = 0;
  let peakDayIndex = 0;
  let effSum = 0;
  let criticalDayCount = 0;

  for (let day = 0; day < horizon; day += 1) {
    const entry = byDay.get(day) ?? { study: 0, late: 0 };
    const loadRatio = entry.study / targetDaily;
    const lateHours = entry.late / 60;

    sleepDebt = clamp(sleepDebt + Math.max(0, targetSleep - baseSleep) * 0.5 + lateHours * 0.7 - (entry.study < 60 ? 0.8 : 0), 0, 14);

    if (entry.study === 0) {
      fatigue = Math.max(0, fatigue - recoveryRate * 1.4);
    } else if (loadRatio <= 0.75) {
      fatigue = clamp(fatigue + loadRatio * 0.08 - recoveryRate * 0.55, 0, 1);
    } else {
      const overload = Math.max(0, loadRatio - 1) * 0.35;
      const sleepPenalty = (sleepDebt / 14) * 0.16;
      fatigue = clamp(fatigue + 0.14 * loadRatio + overload + sleepPenalty - recoveryRate * 0.25, 0, 1);
    }

    const efficiency = clamp(1 - fatigue * 0.42 - (sleepDebt / 14) * 0.18, 0.35, 1);
    const risk = classifyRisk(fatigue);

    if (fatigue > peakFatigue) {
      peakFatigue = fatigue;
      peakDayIndex = day;
    }
    if (risk === "critical") criticalDayCount += 1;
    if (risk === "high" || risk === "critical") recommendedRestDays.push(day + 1);
    effSum += efficiency;

    dailyStates.push({
      dayIndex: day,
      studyMinutes: entry.study,
      lateMinutes: entry.late,
      sleepDebtHours: Math.round(sleepDebt * 100) / 100,
      fatigueLevel: Math.round(fatigue * 1000) / 1000,
      efficiencyMultiplier: Math.round(efficiency * 1000) / 1000,
      burnoutRisk: risk,
    });
  }

  return {
    dailyStates,
    peakFatigue: Math.round(peakFatigue * 1000) / 1000,
    peakDayIndex,
    averageEfficiency: dailyStates.length > 0 ? Math.round((effSum / dailyStates.length) * 1000) / 1000 : 1,
    criticalDayCount,
    recommendedRestDays: [...new Set(recommendedRestDays)].filter((d) => d < horizon),
  };
}
