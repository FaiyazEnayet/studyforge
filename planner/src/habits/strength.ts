/**
 * Habit automaticity strength curve, time-of-day productivity clustering, and
 * interruption context-switch cost analyzer.
 */

import type { ScheduledBlock } from "../core/types.js";

export interface HabitStrengthPoint {
  readonly dayIndex: number;
  readonly completed: boolean;
  readonly strength: number;
}

export interface TimeCluster {
  readonly cluster: "morning" | "midday" | "afternoon" | "evening";
  readonly sessionCount: number;
  readonly totalMinutes: number;
  readonly completionRate: number;
}

export interface InterruptionCostReport {
  readonly interruptionCount: number;
  readonly totalRecoveryMinutes: number;
  readonly effectiveFocusRatio: number;
}

/**
 * Simulate asymptotic habit automaticity strength (0..1) over daily completion
 * flags using an exponential approach curve with gentle decay on misses.
 */
export function simulateHabitStrength(
  dailyCompleted: readonly boolean[],
  growthRate = 0.08,
  missDecayRate = 0.04,
): HabitStrengthPoint[] {
  const g = Math.min(0.4, Math.max(0.01, growthRate));
  const d = Math.min(0.3, Math.max(0, missDecayRate));
  let strength = 0;
  const out: HabitStrengthPoint[] = [];

  for (let dayIndex = 0; dayIndex < dailyCompleted.length; dayIndex += 1) {
    const completed = dailyCompleted[dayIndex]!;
    if (completed) {
      strength = strength + (1 - strength) * g;
    } else {
      strength = Math.max(0, strength * (1 - d));
    }
    out.push({
      dayIndex,
      completed,
      strength: Math.round(strength * 10000) / 10000,
    });
  }

  return out;
}

/**
 * Cluster study sessions by time-of-day window and rank completion rates.
 */
export function clusterProductivityByTimeOfDay(
  blocks: readonly ScheduledBlock[],
): TimeCluster[] {
  const defs: Array<{ key: TimeCluster["cluster"]; min: number; max: number }> = [
    { key: "morning", min: 0, max: 11 * 60 },
    { key: "midday", min: 11 * 60, max: 14 * 60 },
    { key: "afternoon", min: 14 * 60, max: 18 * 60 },
    { key: "evening", min: 18 * 60, max: 24 * 60 },
  ];

  const stats = new Map<TimeCluster["cluster"], { count: number; mins: number; done: number }>();
  for (const d of defs) {
    stats.set(d.key, { count: 0, mins: 0, done: 0 });
  }

  for (const b of blocks) {
    if (b.kind === "break") continue;
    const bucket = defs.find((d) => b.startMinute >= d.min && b.startMinute < d.max) ?? defs[3]!;
    const entry = stats.get(bucket.key)!;
    entry.count += 1;
    entry.mins += Math.max(0, b.endMinute - b.startMinute);
    if (b.completed) entry.done += 1;
  }

  return defs
    .map((d) => {
      const s = stats.get(d.key)!;
      return {
        cluster: d.key,
        sessionCount: s.count,
        totalMinutes: s.mins,
        completionRate: s.count > 0 ? Math.round((s.done / s.count) * 10000) / 10000 : 0,
      };
    })
    .sort((a, b) => b.completionRate - a.completionRate || b.totalMinutes - a.totalMinutes);
}

/**
 * Estimate cognitive recovery minutes lost to interruptions during a session.
 */
export function estimateInterruptionCost(
  scheduledMinutes: number,
  interruptionCount: number,
  avgRecoveryMinutes = 12,
): InterruptionCostReport {
  const totalMin = Math.max(1, scheduledMinutes);
  const count = Math.max(0, Math.floor(interruptionCount));
  const rawLoss = count * Math.max(0, avgRecoveryMinutes);
  const cappedLoss = Math.min(totalMin, rawLoss);
  return {
    interruptionCount: count,
    totalRecoveryMinutes: Math.round(cappedLoss),
    effectiveFocusRatio: Math.round(((totalMin - cappedLoss) / totalMin) * 10000) / 10000,
  };
}
