/**
 * Structural schedule diffing comparing a baseline plan against a candidate.
 */

import { roundTo } from "../core/stats.js";
import type {
  BlockMove,
  BlockResize,
  DiagnoseOptions,
  ScheduledBlock,
  ScheduleDiff,
} from "../core/types.js";
import { blockDurationMinutes } from "../core/validation.js";
import { diagnoseSchedule, groupIssuesBySeverity } from "./diagnostics.js";

/**
 * Compute block-level and diagnostic-level deltas between two schedules.
 */
export function diffSchedules(
  baseline: readonly ScheduledBlock[],
  candidate: readonly ScheduledBlock[],
  options?: DiagnoseOptions,
): ScheduleDiff {
  const baseMap = new Map<string, ScheduledBlock>();
  const candMap = new Map<string, ScheduledBlock>();

  for (const b of baseline) baseMap.set(b.blockId, b);
  for (const c of candidate) candMap.set(c.blockId, c);

  const added: ScheduledBlock[] = [];
  const removed: ScheduledBlock[] = [];
  const moved: BlockMove[] = [];
  const resized: BlockResize[] = [];
  let unchangedCount = 0;

  for (const [id, b] of baseMap.entries()) {
    const c = candMap.get(id);
    if (!c) {
      removed.push(b);
      continue;
    }
    const dayOrTimeChanged =
      b.dayIndex !== c.dayIndex ||
      b.startMinute !== c.startMinute ||
      b.endMinute !== c.endMinute;
    const baseDur = blockDurationMinutes(b);
    const candDur = blockDurationMinutes(c);

    if (!dayOrTimeChanged) {
      unchangedCount += 1;
      continue;
    }

    moved.push({
      blockId: id,
      fromDay: b.dayIndex,
      toDay: c.dayIndex,
      fromStart: b.startMinute,
      toStart: c.startMinute,
      fromEnd: b.endMinute,
      toEnd: c.endMinute,
    });

    if (baseDur !== candDur) {
      resized.push({
        blockId: id,
        dayIndex: c.dayIndex,
        fromDuration: baseDur,
        toDuration: candDur,
      });
    }
  }

  for (const [id, c] of candMap.entries()) {
    if (!baseMap.has(id)) {
      added.push(c);
    }
  }

  const baseReport = diagnoseSchedule(baseline, options);
  const candReport = diagnoseSchedule(candidate, options);
  const baseGroups = groupIssuesBySeverity(baseReport);
  const candGroups = groupIssuesBySeverity(candReport);

  return {
    added,
    removed,
    moved,
    resized,
    unchangedCount,
    totalMinutesDelta: candReport.totalMinutes - baseReport.totalMinutes,
    activeDaysDelta: candReport.activeDays - baseReport.activeDays,
    issueCountDelta: candReport.issues.length - baseReport.issues.length,
    errorCountDelta: candGroups.errors.length - baseGroups.errors.length,
    warningCountDelta: candGroups.warnings.length - baseGroups.warnings.length,
    dailyLoadCvDelta: roundTo(candReport.dailyLoadCv - baseReport.dailyLoadCv, 6),
  };
}

/**
 * Format a compact human-readable summary of a ScheduleDiff.
 */
export function formatScheduleDiff(diff: ScheduleDiff): string {
  const lines = [
    `Added: ${diff.added.length}, Removed: ${diff.removed.length}, Moved: ${diff.moved.length}, Resized: ${diff.resized.length}, Unchanged: ${diff.unchangedCount}`,
    `Total minutes delta: ${diff.totalMinutesDelta >= 0 ? "+" : ""}${diff.totalMinutesDelta} min`,
    `Active days delta: ${diff.activeDaysDelta >= 0 ? "+" : ""}${diff.activeDaysDelta}`,
    `Issues delta: ${diff.issueCountDelta >= 0 ? "+" : ""}${diff.issueCountDelta} (errors: ${diff.errorCountDelta >= 0 ? "+" : ""}${diff.errorCountDelta}, warnings: ${diff.warningCountDelta >= 0 ? "+" : ""}${diff.warningCountDelta})`,
    `Daily load CV delta: ${diff.dailyLoadCvDelta >= 0 ? "+" : ""}${diff.dailyLoadCvDelta.toFixed(4)}`,
  ];
  return lines.join("\n");
}
