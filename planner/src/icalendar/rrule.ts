/**
 * Practical RFC 5545 RRULE parser and expander for recurring busy blocks.
 *
 * Supports DAILY, WEEKLY (with BYDAY), and MONTHLY (with BYMONTHDAY), bounded
 * by COUNT, UNTIL, or an explicit expansion window.
 */

import {
  addDays,
  compareDates,
  daysInMonth,
  formatIsoDate,
  parseCompactDate,
  parseIsoDate,
  weekdayCode,
} from "../core/clock.js";
import type { CalendarDate, RecurrenceFreq, RecurrenceRule, WeekdayCode } from "../core/types.js";
import { ValidationError } from "../core/validation.js";

const VALID_WEEKDAYS = new Set<string>(["SU", "MO", "TU", "WE", "TH", "FR", "SA"]);

/**
 * Parse an RFC 5545 RRULE string (with or without leading `RRULE:`).
 */
export function parseRRule(raw: string): RecurrenceRule {
  const cleaned = raw.trim().replace(/^RRULE:/i, "");
  const parts = cleaned.split(";").filter(Boolean);
  let freq: RecurrenceFreq | null = null;
  let interval = 1;
  let count: number | undefined;
  let until: string | undefined;
  const byDay: WeekdayCode[] = [];
  const byMonthDay: number[] = [];

  for (const part of parts) {
    const eq = part.indexOf("=");
    if (eq <= 0) {
      throw new ValidationError("rrule", `invalid RRULE token: ${part}`);
    }
    const key = part.slice(0, eq).toUpperCase();
    const val = part.slice(eq + 1).toUpperCase();

    switch (key) {
      case "FREQ":
        if (val === "DAILY" || val === "WEEKLY" || val === "MONTHLY") {
          freq = val;
        } else {
          throw new ValidationError("rrule", `unsupported RRULE FREQ: ${val}`);
        }
        break;
      case "INTERVAL": {
        const n = Number.parseInt(val, 10);
        if (!Number.isInteger(n) || n < 1) {
          throw new ValidationError("rrule", `invalid INTERVAL: ${val}`);
        }
        interval = n;
        break;
      }
      case "COUNT": {
        const n = Number.parseInt(val, 10);
        if (!Number.isInteger(n) || n < 1) {
          throw new ValidationError("rrule", `invalid COUNT: ${val}`);
        }
        count = n;
        break;
      }
      case "UNTIL": {
        const datePart = val.slice(0, 8);
        const parsed = parseCompactDate(datePart);
        until = formatIsoDate(parsed);
        break;
      }
      case "BYDAY":
        for (const token of val.split(",")) {
          const code = token.slice(-2);
          if (!VALID_WEEKDAYS.has(code)) {
            throw new ValidationError("rrule", `invalid BYDAY code: ${token}`);
          }
          byDay.push(code as WeekdayCode);
        }
        break;
      case "BYMONTHDAY":
        for (const token of val.split(",")) {
          const d = Number.parseInt(token, 10);
          if (!Number.isInteger(d) || d < 1 || d > 31) {
            throw new ValidationError("rrule", `invalid BYMONTHDAY: ${token}`);
          }
          byMonthDay.push(d);
        }
        break;
      default:
        break;
    }
  }

  if (!freq) {
    throw new ValidationError("rrule", "RRULE must specify FREQ");
  }

  return { freq, interval, count, until, byDay, byMonthDay };
}

/**
 * Expand a recurrence rule from `dtstartIso` through `windowEndIso`.
 */
export function expandRRuleDates(
  rule: RecurrenceRule,
  dtstartIso: string,
  windowStartIso: string,
  windowEndIso: string,
  maxOccurrences = 365,
): string[] {
  const start = parseIsoDate(dtstartIso);
  const winStart = parseIsoDate(windowStartIso);
  const winEnd = parseIsoDate(windowEndIso);
  const untilDate: CalendarDate | null = rule.until ? parseIsoDate(rule.until) : null;
  const effectiveEnd =
    untilDate && compareDates(untilDate, winEnd) < 0 ? untilDate : winEnd;

  const results: string[] = [];
  let produced = 0;
  let totalEmitted = 0;

  if (rule.freq === "DAILY") {
    let cursor = start;
    while (compareDates(cursor, effectiveEnd) <= 0 && produced < maxOccurrences) {
      if (rule.count !== undefined && totalEmitted >= rule.count) break;
      if (rule.byDay.length === 0 || rule.byDay.includes(weekdayCode(cursor))) {
        totalEmitted += 1;
        if (compareDates(cursor, winStart) >= 0) {
          results.push(formatIsoDate(cursor));
          produced += 1;
        }
      }
      cursor = addDays(cursor, rule.interval);
    }
    return results;
  }

  if (rule.freq === "WEEKLY") {
    const allowed = rule.byDay.length > 0 ? new Set(rule.byDay) : new Set([weekdayCode(start)]);
    let weekStart = start;
    while (compareDates(weekStart, effectiveEnd) <= 0 && produced < maxOccurrences) {
      for (let offset = 0; offset < 7; offset += 1) {
        const candidate = addDays(weekStart, offset);
        if (compareDates(candidate, start) < 0) continue;
        if (compareDates(candidate, effectiveEnd) > 0) break;
        if (!allowed.has(weekdayCode(candidate))) continue;
        if (rule.count !== undefined && totalEmitted >= rule.count) return results;
        totalEmitted += 1;
        if (compareDates(candidate, winStart) >= 0) {
          results.push(formatIsoDate(candidate));
          produced += 1;
          if (produced >= maxOccurrences) return results;
        }
      }
      weekStart = addDays(weekStart, 7 * rule.interval);
    }
    return results;
  }

  // MONTHLY
  const monthDays = rule.byMonthDay.length > 0 ? rule.byMonthDay : [start.day];
  let year = start.year;
  let month = start.month;

  for (let step = 0; step < 120; step += 1) {
    const dim = daysInMonth(year, month);
    for (const dayNum of monthDays) {
      if (dayNum > dim) continue;
      const candidate: CalendarDate = { year, month, day: dayNum };
      if (compareDates(candidate, start) < 0) continue;
      if (compareDates(candidate, effectiveEnd) > 0) return results;
      if (rule.count !== undefined && totalEmitted >= rule.count) return results;
      totalEmitted += 1;
      if (compareDates(candidate, winStart) >= 0) {
        results.push(formatIsoDate(candidate));
        produced += 1;
        if (produced >= maxOccurrences) return results;
      }
    }
    month += rule.interval;
    while (month > 12) {
      month -= 12;
      year += 1;
    }
  }

  return results;
}
