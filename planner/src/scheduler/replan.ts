/**
 * Adaptive replanner preserving completed/locked sessions and rescheduling missed work.
 */

import type { ScheduledBlock, StudyScenario } from "../core/types.js";
import { blockDurationMinutes } from "../core/validation.js";
import { diagnoseSchedule } from "../diagnostics/diagnostics.js";
import { projectPlanReadiness } from "../forgetting/recall.js";
import { findNextFreeSlot } from "./constraints.js";

export interface ReplanOptions {
  readonly currentDay: number;
  readonly missedBlockIds?: readonly string[];
  readonly maxConsecutiveMinutes?: number;
  readonly minBreakMinutes?: number;
  readonly minDeadlineBufferDays?: number;
}

export interface ReplanResult {
  readonly blocks: readonly ScheduledBlock[];
  readonly rescheduledIds: readonly string[];
  readonly unplacedIds: readonly string[];
  readonly keptCount: number;
  readonly diagnostics: ReturnType<typeof diagnoseSchedule>;
  readonly readiness: ReturnType<typeof projectPlanReadiness>;
}

/**
 * Replan a schedule from `currentDay` onward while preserving completed, locked,
 * and future valid sessions.
 */
export function replanSchedule(
  scenario: StudyScenario,
  existingBlocks: readonly ScheduledBlock[],
  options: ReplanOptions,
): ReplanResult {
  const missedSet = new Set(options.missedBlockIds ?? []);
  const restSet = new Set(scenario.restDays);
  const minBreak = options.minBreakMinutes ?? Math.max(5, scenario.breakMinutes);
  const maxConsecutive = options.maxConsecutiveMinutes ?? 120;
  const minBuffer = options.minDeadlineBufferDays ?? 1;

  const kept: ScheduledBlock[] = [];
  const toPlace: ScheduledBlock[] = [];
  const dailyUsage = new Map<number, number>();

  for (const blk of existingBlocks) {
    const isMissed = missedSet.has(blk.blockId);
    const shouldKeep = !isMissed && (blk.completed || blk.locked || blk.dayIndex >= options.currentDay);
    if (shouldKeep) {
      kept.push({ ...blk });
      dailyUsage.set(blk.dayIndex, (dailyUsage.get(blk.dayIndex) ?? 0) + blockDurationMinutes(blk));
    } else if (!blk.completed) {
      toPlace.push({ ...blk });
    }
  }

  // Prioritize earliest deadline first.
  toPlace.sort(
    (a, b) =>
      (a.deadlineDay ?? 999) - (b.deadlineDay ?? 999) ||
      (a.blockId < b.blockId ? -1 : 1),
  );

  const rescheduledIds: string[] = [];
  const unplacedIds: string[] = [];
  const placed: ScheduledBlock[] = [...kept];

  for (const blk of toPlace) {
    const dur = blockDurationMinutes(blk);
    const deadlineLimit =
      blk.deadlineDay !== undefined && blk.deadlineDay !== null
        ? Math.min(scenario.horizonDays - 1, Math.max(options.currentDay, blk.deadlineDay - minBuffer))
        : scenario.horizonDays - 1;

    const candidates: number[] = [];
    for (let d = options.currentDay; d <= deadlineLimit; d += 1) {
      if (restSet.has(d)) continue;
      if ((dailyUsage.get(d) ?? 0) + dur > scenario.dailyBudgetMinutes) continue;
      candidates.push(d);
    }
    candidates.sort((a, b) => (dailyUsage.get(a) ?? 0) - (dailyUsage.get(b) ?? 0) || a - b);

    let placedBlock: ScheduledBlock | null = null;
    for (const day of candidates) {
      const slot = findNextFreeSlot(
        day,
        dur,
        scenario.dayStartMinute,
        scenario.dayEndMinute,
        placed,
        scenario.busyWindows ?? [],
        minBreak,
      );
      if (!slot) continue;
      placedBlock = {
        ...blk,
        dayIndex: day,
        startMinute: slot.startMinute,
        endMinute: slot.endMinute,
      };
      break;
    }

    if (placedBlock) {
      placed.push(placedBlock);
      dailyUsage.set(
        placedBlock.dayIndex,
        (dailyUsage.get(placedBlock.dayIndex) ?? 0) + dur,
      );
      rescheduledIds.push(placedBlock.blockId);
    } else {
      unplacedIds.push(blk.blockId);
    }
  }

  return {
    blocks: placed,
    rescheduledIds,
    unplacedIds,
    keptCount: kept.length,
    diagnostics: diagnoseSchedule(placed, {
      maxConsecutiveMinutes: maxConsecutive,
      minBreakMinutes: minBreak,
      minDeadlineBufferDays: minBuffer,
    }),
    readiness: projectPlanReadiness(scenario.exams, placed),
  };
}
