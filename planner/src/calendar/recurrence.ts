/**
 * Extended recurrence expansion engine supporting DAILY/WEEKLY/MONTHLY/YEARLY
 * rules, BYDAY weekday masks, INTERVAL, COUNT/UNTIL bounds, EXDATE exclusions,
 * and RDATE ad-hoc additions.
 */

import { addDays, formatIsoDate, parseIsoDate, weekdayIndex } from "../core/clock.js";

function addDaysIso(dateIso: string, offset: number): string {
  return formatIsoDate(addDays(parseIsoDate(dateIso), offset));
}

function weekdayOfIsoDate(dateIso: string): number {
  return weekdayIndex(parseIsoDate(dateIso));
}

export type RecurrenceFrequency = "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";

export type CalendarWeekdayCode = "SU" | "MO" | "TU" | "WE" | "TH" | "FR" | "SA";

const WEEKDAY_TO_NUM: Readonly<Record<CalendarWeekdayCode, number>> = {
  SU: 0,
  MO: 1,
  TU: 2,
  WE: 3,
  TH: 4,
  FR: 5,
  SA: 6,
};

export interface ExtendedRecurrenceRule {
  readonly id: string;
  readonly title: string;
  readonly topicId: string;
  readonly dtstartDate: string;
  readonly startMinute: number;
  readonly endMinute: number;
  readonly frequency: RecurrenceFrequency;
  readonly interval?: number;
  readonly byDay?: readonly CalendarWeekdayCode[];
  readonly count?: number;
  readonly untilDate?: string;
  readonly exDates?: readonly string[];
  readonly rDates?: readonly string[];
  readonly timeZone?: string;
}

export interface ExpandedOccurrence {
  readonly ruleId: string;
  readonly title: string;
  readonly topicId: string;
  readonly dateIso: string;
  readonly startMinute: number;
  readonly endMinute: number;
  readonly isExceptionAddition: boolean;
  readonly occurrenceIndex: number;
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function toIsoDate(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function matchesWeekdayFilter(dateIso: string, byDay: readonly CalendarWeekdayCode[] | undefined): boolean {
  if (!byDay || byDay.length === 0) return true;
  const dow = weekdayOfIsoDate(dateIso);
  return byDay.some((code) => WEEKDAY_TO_NUM[code] === dow);
}

/**
 * Expand an extended recurrence rule over an inclusive date window
 * `[windowStartDate, windowEndDate]`, respecting EXDATE and RDATE sets.
 */
export function expandRecurrenceRule(
  rule: ExtendedRecurrenceRule,
  windowStartDate: string,
  windowEndDate: string,
  maxSafetyIterations = 5000,
): ExpandedOccurrence[] {
  const interval = Math.max(1, Math.floor(rule.interval ?? 1));
  const exSet = new Set<string>(rule.exDates ?? []);
  const results: ExpandedOccurrence[] = [];
  const emittedDates = new Set<string>();
  const startParts = parseIsoDate(rule.dtstartDate);

  let emittedCount = 0;
  let step = 0;

  while (step < maxSafetyIterations) {
    let candidateDates: string[] = [];

    if (rule.frequency === "DAILY") {
      candidateDates = [addDaysIso(rule.dtstartDate, step * interval)];
    } else if (rule.frequency === "WEEKLY") {
      const weekAnchor = addDaysIso(rule.dtstartDate, step * interval * 7);
      if (rule.byDay && rule.byDay.length > 0) {
        const anchorDow = weekdayOfIsoDate(weekAnchor);
        const weekStart = addDaysIso(weekAnchor, -anchorDow);
        candidateDates = rule.byDay
          .map((code) => addDaysIso(weekStart, WEEKDAY_TO_NUM[code]))
          .sort();
      } else {
        candidateDates = [weekAnchor];
      }
    } else if (rule.frequency === "MONTHLY") {
      const totalMonths = startParts.month - 1 + step * interval;
      const year = startParts.year + Math.floor(totalMonths / 12);
      const month = (totalMonths % 12) + 1;
      const maxDay = daysInMonth(year, month);
      if (startParts.day <= maxDay) {
        candidateDates = [toIsoDate(year, month, startParts.day)];
      } else {
        candidateDates = [toIsoDate(year, month, maxDay)];
      }
    } else {
      const year = startParts.year + step * interval;
      const maxDay = daysInMonth(year, startParts.month);
      candidateDates = [toIsoDate(year, startParts.month, Math.min(startParts.day, maxDay))];
    }

    let beyondWindow = true;
    for (const dateIso of candidateDates) {
      if (dateIso < rule.dtstartDate) continue;
      if (rule.untilDate && dateIso > rule.untilDate) continue;
      if (dateIso <= windowEndDate) beyondWindow = false;
      if (rule.frequency !== "WEEKLY" && !matchesWeekdayFilter(dateIso, rule.byDay)) continue;
      if (rule.count !== undefined && emittedCount >= rule.count) break;
      if (dateIso > windowEndDate) continue;

      emittedCount += 1;
      if (exSet.has(dateIso)) continue;
      if (dateIso < windowStartDate) continue;
      if (emittedDates.has(dateIso)) continue;

      emittedDates.add(dateIso);
      results.push({
        ruleId: rule.id,
        title: rule.title,
        topicId: rule.topicId,
        dateIso,
        startMinute: rule.startMinute,
        endMinute: rule.endMinute,
        isExceptionAddition: false,
        occurrenceIndex: emittedCount - 1,
      });
    }

    if (rule.count !== undefined && emittedCount >= rule.count) break;
    if (beyondWindow) break;
    if (rule.untilDate && candidateDates.every((d) => d > rule.untilDate!)) break;
    step += 1;
  }

  for (const rDate of rule.rDates ?? []) {
    if (rDate < windowStartDate || rDate > windowEndDate) continue;
    if (exSet.has(rDate) || emittedDates.has(rDate)) continue;
    emittedDates.add(rDate);
    results.push({
      ruleId: rule.id,
      title: rule.title,
      topicId: rule.topicId,
      dateIso: rDate,
      startMinute: rule.startMinute,
      endMinute: rule.endMinute,
      isExceptionAddition: true,
      occurrenceIndex: -1,
    });
  }

  return results.sort(
    (a, b) =>
      a.dateIso.localeCompare(b.dateIso) ||
      a.startMinute - b.startMinute ||
      a.ruleId.localeCompare(b.ruleId),
  );
}

/**
 * Format an `ExtendedRecurrenceRule` into an RFC 5545 RRULE property string.
 */
export function serializeExtendedRRule(rule: ExtendedRecurrenceRule): string {
  const parts: string[] = [`FREQ=${rule.frequency}`];
  if (rule.interval && rule.interval > 1) parts.push(`INTERVAL=${Math.floor(rule.interval)}`);
  if (rule.byDay && rule.byDay.length > 0) parts.push(`BYDAY=${rule.byDay.join(",")}`);
  if (rule.count !== undefined) parts.push(`COUNT=${Math.floor(rule.count)}`);
  if (rule.untilDate) parts.push(`UNTIL=${rule.untilDate.replaceAll("-", "")}T235959Z`);
  return `RRULE:${parts.join(";")}`;
}
