/**
 * Calendar date and 24-hour wall-clock utilities for StudyForge planning.
 */

import type { CalendarDate, ClockTime, WeekdayCode } from "./types.js";
import { ValidationError } from "./validation.js";

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const COMPACT_DATE_RE = /^(\d{4})(\d{2})(\d{2})$/;
const START_TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

const MS_PER_DAY = 86_400_000;
const WEEKDAY_CODES: readonly WeekdayCode[] = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
const WEEKDAY_NAMES: readonly string[] = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTH_NAMES: readonly string[] = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

/**
 * Return true if the given Gregorian year is a leap year.
 */
export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/**
 * Number of days in a Gregorian month (1 to 12).
 */
export function daysInMonth(year: number, month: number): number {
  if (month === 2) {
    return isLeapYear(year) ? 29 : 28;
  }
  if (month === 4 || month === 6 || month === 9 || month === 11) {
    return 30;
  }
  if (month >= 1 && month <= 12) {
    return 31;
  }
  throw new ValidationError("month", `invalid month: ${month}`);
}

/**
 * Pad an integer to 2 digits with a leading zero.
 */
export function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

/**
 * Pad an integer to 4 digits with leading zeros.
 */
export function pad4(n: number): string {
  return String(n).padStart(4, "0");
}

/**
 * Validate a CalendarDate tuple and throw on impossible dates.
 */
export function assertValidDate(d: CalendarDate): CalendarDate {
  if (!Number.isInteger(d.year) || d.year < 1 || d.year > 9999) {
    throw new ValidationError("year", `year must be between 1 and 9999, got ${d.year}`);
  }
  if (!Number.isInteger(d.month) || d.month < 1 || d.month > 12) {
    throw new ValidationError("month", `month must be between 1 and 12, got ${d.month}`);
  }
  const limit = daysInMonth(d.year, d.month);
  if (!Number.isInteger(d.day) || d.day < 1 || d.day > limit) {
    throw new ValidationError(
      "day",
      `day must be between 1 and ${limit} for ${pad4(d.year)}-${pad2(d.month)}, got ${d.day}`,
    );
  }
  return d;
}

/**
 * Parse an ISO `YYYY-MM-DD` date string into a validated CalendarDate.
 */
export function parseIsoDate(value: string): CalendarDate {
  if (typeof value !== "string") {
    throw new ValidationError("date", `day0 must be a YYYY-MM-DD date string, got ${String(value)}`);
  }
  const match = ISO_DATE_RE.exec(value.trim());
  if (!match) {
    throw new ValidationError("date", `invalid ISO date: ${value}`);
  }
  return assertValidDate({
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
  });
}

/**
 * Parse a compact RFC 5545 `YYYYMMDD` date string.
 */
export function parseCompactDate(value: string): CalendarDate {
  const match = COMPACT_DATE_RE.exec(value.trim());
  if (!match) {
    throw new ValidationError("date", `invalid compact date: ${value}`);
  }
  return assertValidDate({
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
  });
}

/**
 * Format a CalendarDate as ISO `YYYY-MM-DD`.
 */
export function formatIsoDate(d: CalendarDate): string {
  return `${pad4(d.year)}-${pad2(d.month)}-${pad2(d.day)}`;
}

/**
 * Format a CalendarDate as compact RFC 5545 `YYYYMMDD`.
 */
export function formatCompactDate(d: CalendarDate): string {
  return `${pad4(d.year)}${pad2(d.month)}${pad2(d.day)}`;
}

/**
 * Format a CalendarDate as human-readable `Thu, Oct 01`.
 */
export function formatShortDate(d: CalendarDate): string {
  const wd = WEEKDAY_NAMES[weekdayIndex(d)] ?? "Day";
  const mo = MONTH_NAMES[d.month - 1] ?? "";
  return `${wd}, ${mo} ${pad2(d.day)}`;
}

/**
 * Convert a CalendarDate to UTC midnight milliseconds avoiding 1900-offset quirk.
 */
function toUtcMs(d: CalendarDate): number {
  const dt = new Date(0);
  dt.setUTCFullYear(d.year, d.month - 1, d.day);
  dt.setUTCHours(0, 0, 0, 0);
  return dt.getTime();
}

/**
 * Convert a CalendarDate to integer days relative to 1970-01-01.
 */
export function dateToEpochDays(d: CalendarDate): number {
  return Math.round(toUtcMs(d) / MS_PER_DAY);
}

/**
 * Convert integer days relative to 1970-01-01 back to a CalendarDate.
 */
export function epochDaysToDate(days: number): CalendarDate {
  const dt = new Date(days * MS_PER_DAY);
  return assertValidDate({
    year: dt.getUTCFullYear(),
    month: dt.getUTCMonth() + 1,
    day: dt.getUTCDate(),
  });
}

/**
 * Add an integer day offset to a CalendarDate with 0001..9999 bounds checking.
 */
export function addDays(d: CalendarDate, offset: number): CalendarDate {
  if (!Number.isInteger(offset)) {
    throw new ValidationError("offset", `day offset must be an integer, got ${offset}`);
  }
  const target = dateToEpochDays(d) + offset;
  const maxDays = dateToEpochDays({ year: 9999, month: 12, day: 31 });
  const minDays = dateToEpochDays({ year: 1, month: 1, day: 1 });
  if (target > maxDays || target < minDays) {
    throw new ValidationError(
      "day",
      `day ${offset} is past the last representable date from ${formatIsoDate(d)}`,
    );
  }
  return epochDaysToDate(target);
}

/**
 * Difference in integer days: `b - a`.
 */
export function diffDays(a: CalendarDate, b: CalendarDate): number {
  return dateToEpochDays(b) - dateToEpochDays(a);
}

/**
 * Compare two CalendarDates.
 */
export function compareDates(a: CalendarDate, b: CalendarDate): number {
  return dateToEpochDays(a) - dateToEpochDays(b);
}

/**
 * Return weekday index: 0 = Sunday through 6 = Saturday.
 */
export function weekdayIndex(d: CalendarDate): number {
  const dt = new Date(toUtcMs(d));
  return dt.getUTCDay();
}

/**
 * Return RFC 5545 weekday code (SU..SA).
 */
export function weekdayCode(d: CalendarDate): WeekdayCode {
  return WEEKDAY_CODES[weekdayIndex(d)] ?? "MO";
}

/**
 * Parse a 24-hour `HH:MM` start time matching `studyforge.icalendar.parse_start_time`.
 */
export function parseStartTime(value: string): ClockTime {
  if (typeof value !== "string") {
    throw new ValidationError("startTime", `start time must be HH:MM, got ${String(value)}`);
  }
  const match = START_TIME_RE.exec(value.trim());
  if (!match) {
    throw new ValidationError(
      "startTime",
      `start time must be HH:MM in 24-hour time, got ${value}`,
    );
  }
  return {
    hour: Number(match[1]),
    minute: Number(match[2]),
  };
}

/**
 * Format minutes since midnight [0, 1440] as `HH:MM`.
 */
export function formatMinutesAsClock(minutes: number): string {
  const wrapped = minutes === 1440 ? 0 : Math.max(0, Math.min(1439, Math.round(minutes)));
  return `${pad2(Math.floor(wrapped / 60))}:${pad2(wrapped % 60)}`;
}

/**
 * Format minutes since midnight [0, 1440] as compact `HHMMSS`.
 */
export function formatMinutesAsCompactTime(minutes: number): string {
  const wrapped = minutes === 1440 ? 0 : Math.max(0, Math.min(1439, Math.floor(minutes)));
  return `${pad2(Math.floor(wrapped / 60))}${pad2(wrapped % 60)}00`;
}

/**
 * Format a minute duration as compact text (`45m`, `1h`, `1h 25m`).
 */
export function formatDuration(minutes: number): string {
  const total = Math.max(0, Math.round(minutes));
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

/**
 * Format a Date or timezone-aware ISO string as RFC 5545 UTC `YYYYMMDDTHHMMSSZ`.
 */
export function formatUtcDtstamp(input?: Date | string): string {
  let d: Date;
  if (input === undefined) {
    d = new Date();
  } else if (input instanceof Date) {
    d = input;
  } else {
    if (!/(Z|[+-]\d{2}:?\d{2})$/.test(input.trim())) {
      throw new ValidationError(
        "dtstamp",
        `dtstamp must be a timezone-aware datetime, got ${input}`,
      );
    }
    d = new Date(input);
  }
  if (Number.isNaN(d.getTime())) {
    throw new ValidationError("dtstamp", `invalid dtstamp: ${String(input)}`);
  }
  return (
    `${pad4(d.getUTCFullYear())}` +
    `${pad2(d.getUTCMonth() + 1)}` +
    `${pad2(d.getUTCDate())}T` +
    `${pad2(d.getUTCHours())}` +
    `${pad2(d.getUTCMinutes())}` +
    `${pad2(d.getUTCSeconds())}Z`
  );
}

/**
 * Parse an RFC 5545 local or UTC datetime `YYYYMMDDTHHMMSS[Z]`.
 */
export function parseLocalDateTime(value: string): {
  date: CalendarDate;
  minutesFromMidnight: number;
} {
  const cleaned = value.trim().replace(/Z$/, "");
  const match = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?$/.exec(cleaned);
  if (!match) {
    throw new ValidationError("datetime", `invalid iCalendar datetime: ${value}`);
  }
  const date = assertValidDate({
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
  });
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) {
    throw new ValidationError("datetime", `invalid clock time in datetime: ${value}`);
  }
  return {
    date,
    minutesFromMidnight: hour * 60 + minute,
  };
}
