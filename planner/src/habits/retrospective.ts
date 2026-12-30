/**
 * Weekly study retrospective generator synthesizing diagnostics, streaks,
 * productivity clusters, wins, friction points, and next-week actions.
 */

import { diagnoseSchedule } from "../diagnostics/diagnostics.js";
import type { ScheduledBlock } from "../core/types.js";
import { evaluateStudyStreak } from "./streaks.js";
import { clusterProductivityByTimeOfDay } from "./strength.js";

export interface WeeklyRetrospective {
  readonly weekStartDay: number;
  readonly weekEndDay: number;
  readonly totalMinutes: number;
  readonly completedMinutes: number;
  readonly completionRate: number;
  readonly currentStreakDays: number;
  readonly bestTimeWindow: string;
  readonly wins: readonly string[];
  readonly frictionPoints: readonly string[];
  readonly nextWeekActions: readonly string[];
  readonly markdown: string;
}

/**
 * Generate a structured weekly retrospective over `[weekStartDay, weekStartDay + 6]`.
 */
export function generateWeeklyRetrospective(
  blocks: readonly ScheduledBlock[],
  weekStartDay: number,
  minDailyMinutes = 30,
): WeeklyRetrospective {
  const weekEndDay = weekStartDay + 6;
  const weekBlocks = blocks.filter(
    (b) => b.dayIndex >= weekStartDay && b.dayIndex <= weekEndDay && b.kind !== "break",
  );

  const diag = diagnoseSchedule(weekBlocks);
  const minutesByDay = new Map<number, number>();
  let completedMinutes = 0;
  let totalMinutes = 0;

  for (const b of weekBlocks) {
    const dur = Math.max(0, b.endMinute - b.startMinute);
    totalMinutes += dur;
    if (b.completed) {
      completedMinutes += dur;
      minutesByDay.set(b.dayIndex, (minutesByDay.get(b.dayIndex) ?? 0) + dur);
    }
  }

  const streak = evaluateStudyStreak(minutesByDay, weekEndDay, {
    minDailyMinutes,
    freezeTokens: 1,
  });
  const clusters = clusterProductivityByTimeOfDay(weekBlocks);
  const bestCluster = clusters[0]?.cluster ?? "morning";
  const completionRate = totalMinutes > 0 ? Math.round((completedMinutes / totalMinutes) * 10000) / 10000 : 0;

  const wins: string[] = [];
  const frictionPoints: string[] = [];
  const nextWeekActions: string[] = [];

  if (completionRate >= 0.8) wins.push(`Strong execution rate at ${Math.round(completionRate * 100)}% of planned minutes.`);
  if (streak.currentStreakDays >= 4) wins.push(`Maintained a ${streak.currentStreakDays}-day study streak.`);
  if (diag.isClean) wins.push("Zero schedule conflicts, fatigue runs, or missed deadlines detected.");

  if (completionRate < 0.65 && totalMinutes > 0) {
    frictionPoints.push(`Completion dipped to ${Math.round(completionRate * 100)}%, indicating over-allocation.`);
    nextWeekActions.push("Trim daily study cap by 15% and convert long blocks into 50-minute intervals.");
  }
  const overlapCount = diag.issues.filter((i) => i.kind === "overlap").length;
  if (overlapCount > 0) {
    frictionPoints.push(`Encountered ${overlapCount} overlapping block conflict(s).`);
    nextWeekActions.push("Run the greedy replanner before Monday to clear overlapping slots.");
  }
  const fatigueCount = diag.issues.filter((i) => i.kind === "fatigue_run").length;
  if (fatigueCount > 0) {
    frictionPoints.push(`Triggered ${fatigueCount} consecutive fatigue warning(s).`);
    nextWeekActions.push("Insert at least 15-minute recovery breaks between deep sessions.");
  }
  if (nextWeekActions.length === 0) {
    nextWeekActions.push(`Anchor high-difficulty topics in the ${bestCluster} window next week.`);
  }

  const mdLines = [
    `# Weekly Retrospective (Days ${weekStartDay}-${weekEndDay})`,
    ``,
    `- Total planned: ${Math.round(totalMinutes)} min`,
    `- Completed: ${Math.round(completedMinutes)} min (${Math.round(completionRate * 100)}%)`,
    `- Current streak: ${streak.currentStreakDays} day(s)`,
    `- Strongest window: ${bestCluster}`,
    ``,
    `## Wins`,
    ...(wins.length > 0 ? wins.map((w) => `- ${w}`) : ["- Consistent baseline activity logged."]),
    ``,
    `## Friction Points`,
    ...(frictionPoints.length > 0 ? frictionPoints.map((f) => `- ${f}`) : ["- None flagged."]),
    ``,
    `## Next Week Actions`,
    ...nextWeekActions.map((a) => `- ${a}`),
  ];

  return {
    weekStartDay,
    weekEndDay,
    totalMinutes,
    completedMinutes,
    completionRate,
    currentStreakDays: streak.currentStreakDays,
    bestTimeWindow: bestCluster,
    wins,
    frictionPoints,
    nextWeekActions,
    markdown: mdLines.join("\n"),
  };
}
