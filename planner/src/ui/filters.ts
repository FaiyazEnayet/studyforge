/**
 * Pure filtering, slicing, and sorting helpers for schedule views.
 */

import type { ScheduledBlock, ScheduleFilterState } from "../core/types.js";
import { blockDurationMinutes, compareBlocks } from "../core/validation.js";

/**
 * Filter and sort scheduled blocks according to the active UI filter state.
 */
export function applyBlockFilters(
  blocks: readonly ScheduledBlock[],
  filters: ScheduleFilterState,
): ScheduledBlock[] {
  const query = filters.query.trim().toLowerCase();
  const examSet = filters.examIds.length > 0 ? new Set(filters.examIds) : null;

  const filtered = blocks.filter((blk) => {
    if (!filters.showCompleted && blk.completed) return false;
    if (filters.showLockedOnly && !blk.locked) return false;
    if (filters.dayStart !== null && blk.dayIndex < filters.dayStart) return false;
    if (filters.dayEnd !== null && blk.dayIndex > filters.dayEnd) return false;
    if (examSet && (!blk.examId || !examSet.has(blk.examId))) return false;
    if (query.length > 0) {
      const haystack = `${blk.blockId} ${blk.topicId} ${blk.label ?? ""} ${blk.examId ?? ""} ${blk.notes ?? ""}`.toLowerCase();
      if (!haystack.includes(query)) return false;
    }
    return true;
  });

  switch (filters.sortBy) {
    case "duration":
      filtered.sort((a, b) => blockDurationMinutes(b) - blockDurationMinutes(a) || compareBlocks(a, b));
      break;
    case "topic":
      filtered.sort((a, b) => {
        const la = (a.label ?? a.topicId).toLowerCase();
        const lb = (b.label ?? b.topicId).toLowerCase();
        return la < lb ? -1 : la > lb ? 1 : compareBlocks(a, b);
      });
      break;
    case "deadline":
      filtered.sort(
        (a, b) =>
          (a.deadlineDay ?? 9999) - (b.deadlineDay ?? 9999) || compareBlocks(a, b),
      );
      break;
    case "chronological":
    default:
      filtered.sort(compareBlocks);
      break;
  }

  return filtered;
}

/**
 * Group blocks into a day-indexed map sorted chronologically within each day.
 */
export function groupBlocksByDay(
  blocks: readonly ScheduledBlock[],
): Map<number, ScheduledBlock[]> {
  const map = new Map<number, ScheduledBlock[]>();
  for (const blk of blocks) {
    const arr = map.get(blk.dayIndex);
    if (arr) arr.push(blk);
    else map.set(blk.dayIndex, [blk]);
  }
  for (const arr of map.values()) {
    arr.sort(compareBlocks);
  }
  return map;
}
