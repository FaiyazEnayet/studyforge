/**
 * Exact TypeScript port of `studyforge.schedule_diagnostics`.
 *
 * Detects overlaps, consecutive fatigue runs, missed deadlines, tight
 * deadlines, and population daily load coefficient of variation (CV).
 * Sorting order and issue detail strings match the Python reference.
 */

import { coefficientOfVariation } from "../core/stats.js";
import type {
  DiagnoseOptions,
  ScheduledBlock,
  ScheduleDiagnosticsReport,
  ScheduleIssue,
} from "../core/types.js";
import {
  blockDurationMinutes,
  compareBlocks,
  validateDiagnoseOptions,
  validateScheduledBlocks,
} from "../core/validation.js";

function compareStringTuples(a: readonly string[], b: readonly string[]): number {
  const minLen = Math.min(a.length, b.length);
  for (let i = 0; i < minLen; i += 1) {
    const ai = a[i] ?? "";
    const bi = b[i] ?? "";
    if (ai < bi) return -1;
    if (ai > bi) return 1;
  }
  return a.length - b.length;
}

function compareIssues(a: ScheduleIssue, b: ScheduleIssue): number {
  if (a.severity !== b.severity) {
    return a.severity < b.severity ? -1 : 1;
  }
  if (a.dayIndex !== b.dayIndex) {
    return a.dayIndex - b.dayIndex;
  }
  if (a.kind !== b.kind) {
    return a.kind < b.kind ? -1 : 1;
  }
  return compareStringTuples(a.blockIds, b.blockIds);
}

/**
 * Inspect a study schedule for overlaps, fatigue runs, and tight deadlines.
 * Matches `studyforge.schedule_diagnostics.diagnose_schedule` identically.
 */
export function diagnoseSchedule(
  blocks: readonly ScheduledBlock[],
  options?: DiagnoseOptions,
): ScheduleDiagnosticsReport {
  const opts = validateDiagnoseOptions(options);
  validateScheduledBlocks(blocks);

  const issues: ScheduleIssue[] = [];
  const byDay = new Map<number, ScheduledBlock[]>();

  for (const blk of blocks) {
    const existing = byDay.get(blk.dayIndex);
    if (existing) {
      existing.push(blk);
    } else {
      byDay.set(blk.dayIndex, [blk]);
    }

    if (blk.deadlineDay !== undefined && blk.deadlineDay !== null) {
      const slack = blk.deadlineDay - blk.dayIndex;
      if (slack < 0) {
        issues.push({
          kind: "missed_deadline",
          severity: "error",
          dayIndex: blk.dayIndex,
          blockIds: [blk.blockId],
          detail: `Scheduled on day ${blk.dayIndex} after deadline day ${blk.deadlineDay}.`,
        });
      } else if (slack < opts.minDeadlineBufferDays) {
        issues.push({
          kind: "tight_deadline",
          severity: "warning",
          dayIndex: blk.dayIndex,
          blockIds: [blk.blockId],
          detail: `Slack of ${slack} day(s) is below buffer of ${opts.minDeadlineBufferDays}.`,
        });
      }
    }
  }

  const sortedDays = [...byDay.keys()].sort((a, b) => a - b);
  const dailyTotals: number[] = [];

  for (const day of sortedDays) {
    const dayBlocks = [...(byDay.get(day) ?? [])].sort(compareBlocks);
    let daySum = 0;
    for (const blk of dayBlocks) {
      daySum += blockDurationMinutes(blk);
    }
    dailyTotals.push(daySum);

    for (let i = 0; i < dayBlocks.length; i += 1) {
      const curr = dayBlocks[i];
      if (!curr) continue;
      for (let j = i + 1; j < dayBlocks.length; j += 1) {
        const nxt = dayBlocks[j];
        if (!nxt) continue;
        if (nxt.startMinute < curr.endMinute) {
          issues.push({
            kind: "overlap",
            severity: "error",
            dayIndex: day,
            blockIds: [curr.blockId, nxt.blockId],
            detail: `Overlap between ${curr.blockId} and ${nxt.blockId} on day ${day}.`,
          });
        } else {
          break;
        }
      }
    }

    const first = dayBlocks[0];
    if (!first) continue;

    let runIds: string[] = [first.blockId];
    let runMinutes = blockDurationMinutes(first);
    let prevEnd = first.endMinute;

    for (let i = 1; i < dayBlocks.length; i += 1) {
      const blk = dayBlocks[i];
      if (!blk) continue;
      const gap = blk.startMinute - prevEnd;
      if (gap < opts.minBreakMinutes) {
        runIds.push(blk.blockId);
        runMinutes += blockDurationMinutes(blk);
      } else {
        if (runMinutes > opts.maxConsecutiveMinutes) {
          issues.push({
            kind: "fatigue_run",
            severity: "warning",
            dayIndex: day,
            blockIds: runIds,
            detail: `Run of ${runMinutes} min exceeds limit of ${opts.maxConsecutiveMinutes} min.`,
          });
        }
        runIds = [blk.blockId];
        runMinutes = blockDurationMinutes(blk);
      }
      if (blk.endMinute > prevEnd) {
        prevEnd = blk.endMinute;
      }
    }

    if (runMinutes > opts.maxConsecutiveMinutes) {
      issues.push({
        kind: "fatigue_run",
        severity: "warning",
        dayIndex: day,
        blockIds: runIds,
        detail: `Run of ${runMinutes} min exceeds limit of ${opts.maxConsecutiveMinutes} min.`,
      });
    }
  }

  issues.sort(compareIssues);

  let totalMinutes = 0;
  let maxDailyMinutes = 0;
  for (const t of dailyTotals) {
    totalMinutes += t;
    if (t > maxDailyMinutes) maxDailyMinutes = t;
  }

  return {
    nBlocks: blocks.length,
    totalMinutes,
    activeDays: dailyTotals.length,
    maxDailyMinutes,
    dailyLoadCv: coefficientOfVariation(dailyTotals),
    issues,
    isClean: issues.length === 0,
  };
}

/**
 * Group diagnostic issues by severity level.
 */
export function groupIssuesBySeverity(report: ScheduleDiagnosticsReport): {
  errors: readonly ScheduleIssue[];
  warnings: readonly ScheduleIssue[];
} {
  const errors: ScheduleIssue[] = [];
  const warnings: ScheduleIssue[] = [];
  for (const issue of report.issues) {
    if (issue.severity === "error") {
      errors.push(issue);
    } else {
      warnings.push(issue);
    }
  }
  return { errors, warnings };
}

/**
 * Return the set of block IDs involved in any diagnostic issue.
 */
export function flaggedBlockIds(report: ScheduleDiagnosticsReport): Set<string> {
  const ids = new Set<string>();
  for (const issue of report.issues) {
    for (const id of issue.blockIds) {
      ids.add(id);
    }
  }
  return ids;
}

/**
 * Compute daily total minutes mapped by day index.
 */
export function dailyMinuteTotals(blocks: readonly ScheduledBlock[]): Map<number, number> {
  const totals = new Map<number, number>();
  for (const blk of blocks) {
    totals.set(blk.dayIndex, (totals.get(blk.dayIndex) ?? 0) + blockDurationMinutes(blk));
  }
  return totals;
}
