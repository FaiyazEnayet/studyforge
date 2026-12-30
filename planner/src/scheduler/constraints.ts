/**
 * Hard and soft constraint evaluation registry for StudyForge scheduling.
 */

import type { BusyWindow, ScheduledBlock, StudyScenario, TopicSpec } from "../core/types.js";
import { blockDurationMinutes, blocksOverlap } from "../core/validation.js";

export interface ConstraintViolation {
  readonly code: string;
  readonly severity: "hard" | "soft";
  readonly dayIndex: number;
  readonly blockIds: readonly string[];
  readonly penalty: number;
  readonly message: string;
}

/**
 * Find the earliest free slot `[start, start + duration]` on `dayIndex`
 * avoiding existing blocks and optional busy windows, while respecting
 * `minBreakMinutes` spacing.
 */
export function findNextFreeSlot(
  dayIndex: number,
  durationMinutes: number,
  dayStartMinute: number,
  dayEndMinute: number,
  existingBlocks: readonly ScheduledBlock[],
  busyWindows: readonly BusyWindow[] = [],
  minBreakMinutes = 10,
): { startMinute: number; endMinute: number } | null {
  const occupied: { start: number; end: number }[] = [];

  for (const blk of existingBlocks) {
    if (blk.dayIndex === dayIndex) {
      occupied.push({
        start: Math.max(0, blk.startMinute - minBreakMinutes),
        end: Math.min(1440, blk.endMinute + minBreakMinutes),
      });
    }
  }
  for (const win of busyWindows) {
    if (win.dayIndex === dayIndex) {
      occupied.push({ start: win.startMinute, end: win.endMinute });
    }
  }

  occupied.sort((a, b) => a.start - b.start || a.end - b.end);

  let cursor = dayStartMinute;
  for (const occ of occupied) {
    if (cursor + durationMinutes <= occ.start) {
      return { startMinute: cursor, endMinute: cursor + durationMinutes };
    }
    if (occ.end > cursor) {
      cursor = occ.end;
    }
  }

  if (cursor + durationMinutes <= dayEndMinute) {
    return { startMinute: cursor, endMinute: cursor + durationMinutes };
  }
  return null;
}

/**
 * Return true if a candidate block violates any hard busy-window overlap.
 */
export function conflictsWithBusyWindow(
  block: ScheduledBlock,
  busyWindows: readonly BusyWindow[],
): BusyWindow | null {
  for (const win of busyWindows) {
    if (win.dayIndex !== block.dayIndex) continue;
    if (block.startMinute < win.endMinute && win.startMinute < block.endMinute) {
      return win;
    }
  }
  return null;
}

/**
 * Evaluate hard and soft constraints across a scenario and candidate schedule.
 */
export function evaluateConstraints(
  scenario: StudyScenario,
  blocks: readonly ScheduledBlock[],
  options?: {
    readonly maxConsecutiveMinutes?: number;
    readonly minBreakMinutes?: number;
    readonly respectBusyWindows?: boolean;
    readonly respectPrerequisites?: boolean;
  },
): { readonly feasible: boolean; readonly totalPenalty: number; readonly violations: readonly ConstraintViolation[] } {
  const restSet = new Set(scenario.restDays);
  const violations: ConstraintViolation[] = [];
  const topicById = new Map<string, TopicSpec>();
  for (const exam of scenario.exams) {
    for (const topic of exam.topics) {
      topicById.set(topic.id, topic);
    }
  }

  const byDay = new Map<number, ScheduledBlock[]>();
  const firstDayByTopic = new Map<string, number>();

  for (const blk of blocks) {
    const arr = byDay.get(blk.dayIndex);
    if (arr) arr.push(blk);
    else byDay.set(blk.dayIndex, [blk]);

    const prevFirst = firstDayByTopic.get(blk.topicId);
    if (prevFirst === undefined || blk.dayIndex < prevFirst) {
      firstDayByTopic.set(blk.topicId, blk.dayIndex);
    }

    if (restSet.has(blk.dayIndex)) {
      violations.push({
        code: "REST_DAY_VIOLATION",
        severity: "hard",
        dayIndex: blk.dayIndex,
        blockIds: [blk.blockId],
        penalty: 50,
        message: `Block ${blk.blockId} scheduled on rest day ${blk.dayIndex}.`,
      });
    }

    if (blk.deadlineDay !== undefined && blk.deadlineDay !== null && blk.dayIndex > blk.deadlineDay) {
      violations.push({
        code: "AFTER_DEADLINE",
        severity: "hard",
        dayIndex: blk.dayIndex,
        blockIds: [blk.blockId],
        penalty: 100,
        message: `Block ${blk.blockId} scheduled after deadline day ${blk.deadlineDay}.`,
      });
    }

    if (options?.respectBusyWindows !== false) {
      const hit = conflictsWithBusyWindow(blk, scenario.busyWindows ?? []);
      if (hit) {
        violations.push({
          code: "BUSY_WINDOW_CONFLICT",
          severity: "hard",
          dayIndex: blk.dayIndex,
          blockIds: [blk.blockId],
          penalty: 80,
          message: `Block ${blk.blockId} overlaps busy window "${hit.label}".`,
        });
      }
    }
  }

  for (const [day, dayBlocks] of byDay.entries()) {
    let dayMinutes = 0;
    for (let i = 0; i < dayBlocks.length; i += 1) {
      const a = dayBlocks[i]!;
      dayMinutes += blockDurationMinutes(a);
      for (let j = i + 1; j < dayBlocks.length; j += 1) {
        const b = dayBlocks[j]!;
        if (blocksOverlap(a, b)) {
          violations.push({
            code: "OVERLAP",
            severity: "hard",
            dayIndex: day,
            blockIds: [a.blockId, b.blockId],
            penalty: 100,
            message: `Blocks ${a.blockId} and ${b.blockId} overlap on day ${day}.`,
          });
        }
      }
    }
    if (dayMinutes > scenario.dailyBudgetMinutes) {
      violations.push({
        code: "DAILY_BUDGET_EXCEEDED",
        severity: "soft",
        dayIndex: day,
        blockIds: dayBlocks.map((b) => b.blockId),
        penalty: (dayMinutes - scenario.dailyBudgetMinutes) * 0.5,
        message: `Day ${day} uses ${dayMinutes}m, exceeding budget ${scenario.dailyBudgetMinutes}m.`,
      });
    }
  }

  if (options?.respectPrerequisites !== false) {
    for (const [topicId, firstDay] of firstDayByTopic.entries()) {
      const topic = topicById.get(topicId);
      if (!topic?.prerequisites) continue;
      for (const prereqId of topic.prerequisites) {
        const prereqDay = firstDayByTopic.get(prereqId);
        if (prereqDay === undefined || prereqDay > firstDay) {
          violations.push({
            code: "PREREQUISITE_ORDER",
            severity: "soft",
            dayIndex: firstDay,
            blockIds: [topicId, prereqId],
            penalty: 20,
            message: `Topic ${topicId} appears on day ${firstDay} before prerequisite ${prereqId}.`,
          });
        }
      }
    }
  }

  const totalPenalty = violations.reduce((acc, v) => acc + v.penalty, 0);
  const feasible = !violations.some((v) => v.severity === "hard");
  return { feasible, totalPenalty, violations };
}
