/**
 * Recurring-series conflict detector and open-slot finder across expanded
 * calendar occurrences.
 */

import { expandRecurrenceRule, type ExpandedOccurrence, type ExtendedRecurrenceRule } from "./recurrence.js";

export interface RecurrenceConflict {
  readonly dateIso: string;
  readonly ruleA: string;
  readonly ruleB: string;
  readonly overlapStartMinute: number;
  readonly overlapEndMinute: number;
  readonly overlapMinutes: number;
}

export interface ConflictAuditReport {
  readonly totalOccurrences: number;
  readonly conflictCount: number;
  readonly totalOverlapMinutes: number;
  readonly conflicts: readonly RecurrenceConflict[];
  readonly busyDates: readonly string[];
}

/**
 * Expand multiple recurrence rules across a date window and detect every
 * overlapping occurrence pair.
 */
export function auditRecurrenceConflicts(
  rules: readonly ExtendedRecurrenceRule[],
  windowStartDate: string,
  windowEndDate: string,
  minBufferMinutes = 0,
): ConflictAuditReport {
  const all: ExpandedOccurrence[] = [];
  for (const rule of rules) {
    all.push(...expandRecurrenceRule(rule, windowStartDate, windowEndDate));
  }

  const byDate = new Map<string, ExpandedOccurrence[]>();
  for (const occ of all) {
    const list = byDate.get(occ.dateIso) ?? [];
    list.push(occ);
    byDate.set(occ.dateIso, list);
  }

  const conflicts: RecurrenceConflict[] = [];
  let totalOverlapMinutes = 0;

  for (const [dateIso, list] of [...byDate.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    list.sort((a, b) => a.startMinute - b.startMinute || a.endMinute - b.endMinute);
    for (let i = 0; i < list.length; i += 1) {
      const a = list[i]!;
      for (let j = i + 1; j < list.length; j += 1) {
        const b = list[j]!;
        if (b.startMinute >= a.endMinute + minBufferMinutes) break;
        const start = Math.max(a.startMinute, b.startMinute);
        const end = Math.min(a.endMinute, b.endMinute);
        const overlap = Math.max(0, end - start);
        if (overlap > 0 || b.startMinute < a.endMinute + minBufferMinutes) {
          conflicts.push({
            dateIso,
            ruleA: a.ruleId,
            ruleB: b.ruleId,
            overlapStartMinute: start,
            overlapEndMinute: Math.max(start, end),
            overlapMinutes: overlap,
          });
          totalOverlapMinutes += overlap;
        }
      }
    }
  }

  return {
    totalOccurrences: all.length,
    conflictCount: conflicts.length,
    totalOverlapMinutes,
    conflicts,
    busyDates: [...byDate.keys()].sort(),
  };
}

/**
 * Find free minute intervals on a specific date given existing occurrences.
 */
export function findOpenWindowsOnDate(
  occurrences: readonly ExpandedOccurrence[],
  dateIso: string,
  dayStartMinute = 8 * 60,
  dayEndMinute = 22 * 60,
  minSlotMinutes = 30,
): Array<{ readonly startMinute: number; readonly endMinute: number; readonly durationMinutes: number }> {
  const dayOccs = occurrences
    .filter((o) => o.dateIso === dateIso)
    .sort((a, b) => a.startMinute - b.startMinute || a.endMinute - b.endMinute);

  const merged: Array<{ start: number; end: number }> = [];
  for (const occ of dayOccs) {
    const start = Math.max(dayStartMinute, occ.startMinute);
    const end = Math.min(dayEndMinute, occ.endMinute);
    if (end <= start) continue;
    const last = merged[merged.length - 1];
    if (last && start <= last.end) {
      if (end > last.end) last.end = end;
    } else {
      merged.push({ start, end });
    }
  }

  const open: Array<{ startMinute: number; endMinute: number; durationMinutes: number }> = [];
  let cursor = dayStartMinute;
  for (const busy of merged) {
    const gap = busy.start - cursor;
    if (gap >= minSlotMinutes) {
      open.push({ startMinute: cursor, endMinute: busy.start, durationMinutes: gap });
    }
    cursor = Math.max(cursor, busy.end);
  }
  const trailing = dayEndMinute - cursor;
  if (trailing >= minSlotMinutes) {
    open.push({ startMinute: cursor, endMinute: dayEndMinute, durationMinutes: trailing });
  }
  return open;
}
