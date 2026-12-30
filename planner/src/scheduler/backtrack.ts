/**
 * Bounded backtracking constraint solver for tight exam weeks.
 *
 * Places a required list of topic sessions onto a constrained calendar with
 * busy windows, rest days, and deadlines, guaranteeing zero overlaps when a
 * feasible assignment exists within the node limit.
 */

import type { BusyWindow, ScheduledBlock, TopicSpec } from "../core/types.js";
import { findNextFreeSlot } from "./constraints.js";

export interface BacktrackRequest {
  readonly sessions: readonly {
    readonly sessionId: string;
    readonly topic: TopicSpec;
    readonly durationMinutes: number;
  }[];
  readonly horizonDays: number;
  readonly restDays: readonly number[];
  readonly busyWindows: readonly BusyWindow[];
  readonly dailyBudgetMinutes: number;
  readonly dayStartMinute: number;
  readonly dayEndMinute: number;
  readonly minBreakMinutes?: number;
  readonly maxNodes?: number;
}

export interface BacktrackResult {
  readonly feasible: boolean;
  readonly blocks: readonly ScheduledBlock[];
  readonly nodesExplored: number;
  readonly timedOut: boolean;
}

/**
 * Solve exact placement using MRV-ordered backtracking with forward budget pruning.
 */
export function solveWithBacktracking(req: BacktrackRequest): BacktrackResult {
  const maxNodes = req.maxNodes ?? 5000;
  const minBreak = req.minBreakMinutes ?? 10;
  const restSet = new Set(req.restDays);

  // Order sessions by earliest deadline then longest duration (fail-first heuristic).
  const ordered = [...req.sessions].sort(
    (a, b) =>
      a.topic.deadlineDay - b.topic.deadlineDay ||
      b.durationMinutes - a.durationMinutes ||
      (a.sessionId < b.sessionId ? -1 : 1),
  );

  const dayUsage = new Array<number>(req.horizonDays).fill(0);
  const placed: ScheduledBlock[] = [];
  let nodesExplored = 0;
  let timedOut = false;

  const backtrack = (index: number): boolean => {
    if (index >= ordered.length) return true;
    if (nodesExplored >= maxNodes) {
      timedOut = true;
      return false;
    }
    nodesExplored += 1;

    const item = ordered[index]!;
    const maxDay = Math.min(req.horizonDays - 1, Math.max(0, item.topic.deadlineDay - 1));

    // Try least-loaded feasible days first to promote even daily load.
    const candidateDays: number[] = [];
    for (let d = 0; d <= maxDay; d += 1) {
      if (restSet.has(d)) continue;
      if ((dayUsage[d] ?? 0) + item.durationMinutes > req.dailyBudgetMinutes) continue;
      candidateDays.push(d);
    }
    candidateDays.sort((a, b) => (dayUsage[a] ?? 0) - (dayUsage[b] ?? 0) || a - b);

    for (const day of candidateDays) {
      const slot = findNextFreeSlot(
        day,
        item.durationMinutes,
        req.dayStartMinute,
        req.dayEndMinute,
        placed,
        req.busyWindows,
        minBreak,
      );
      if (!slot) continue;

      const blk: ScheduledBlock = {
        blockId: item.sessionId,
        topicId: item.topic.id,
        examId: item.topic.examId,
        label: item.topic.name,
        dayIndex: day,
        startMinute: slot.startMinute,
        endMinute: slot.endMinute,
        deadlineDay: item.topic.deadlineDay,
        difficulty: item.topic.difficulty,
      };

      placed.push(blk);
      dayUsage[day] = (dayUsage[day] ?? 0) + item.durationMinutes;

      if (backtrack(index + 1)) return true;

      placed.pop();
      dayUsage[day] = (dayUsage[day] ?? 0) - item.durationMinutes;
      if (timedOut) return false;
    }

    return false;
  };

  const feasible = backtrack(0);
  return {
    feasible,
    blocks: feasible ? [...placed] : [],
    nodesExplored,
    timedOut,
  };
}
