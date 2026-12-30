/**
 * IANA timezone offset, DST transition detection, and wall-clock conversion
 * utilities built purely on standard ES `Intl.DateTimeFormat` with zero
 * runtime dependencies.
 */

export interface ZonedParts {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
  readonly second: number;
  readonly offsetMinutes: number;
  readonly timeZone: string;
}

export interface DstTransition {
  readonly utcTimestampMs: number;
  readonly isoUtc: string;
  readonly offsetBeforeMinutes: number;
  readonly offsetAfterMinutes: number;
  readonly deltaMinutes: number;
  readonly kind: "spring_forward" | "fall_back";
}

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function getFormatter(timeZone: string): Intl.DateTimeFormat {
  const cached = formatterCache.get(timeZone);
  if (cached) return cached;
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  formatterCache.set(timeZone, fmt);
  return fmt;
}

/**
 * Validate whether an IANA timezone identifier is supported by the runtime.
 */
export function isValidTimeZone(timeZone: string): boolean {
  try {
    getFormatter(timeZone);
    return true;
  } catch {
    return false;
  }
}

/**
 * Break a UTC instant into local wall-clock parts and UTC offset (minutes,
 * positive east of UTC such as +60 for CET, negative west such as -300 for EST).
 */
export function getZonedParts(date: Date, timeZone: string): ZonedParts {
  const fmt = getFormatter(timeZone);
  const parts = fmt.formatToParts(date);
  let year = 1970;
  let month = 1;
  let day = 1;
  let hour = 0;
  let minute = 0;
  let second = 0;

  for (const part of parts) {
    const val = Number(part.value);
    switch (part.type) {
      case "year": year = val; break;
      case "month": month = val; break;
      case "day": day = val; break;
      case "hour": hour = val === 24 ? 0 : val; break;
      case "minute": minute = val; break;
      case "second": second = val; break;
    }
  }

  const asUtcMs = Date.UTC(year, month - 1, day, hour, minute, second);
  const roundedUtcMs = Math.floor(date.getTime() / 1000) * 1000;
  const offsetMinutes = Math.round((asUtcMs - roundedUtcMs) / 60000);

  return {
    year,
    month,
    day,
    hour,
    minute,
    second,
    offsetMinutes,
    timeZone,
  };
}

/**
 * Return the UTC offset in minutes for an IANA timezone at a given UTC instant.
 */
export function getOffsetMinutes(date: Date, timeZone: string): number {
  return getZonedParts(date, timeZone).offsetMinutes;
}

/**
 * Convert a local wall-clock date/time in `timeZone` into a UTC `Date`.
 * Uses two-pass refinement to handle DST boundary offsets accurately.
 */
export function zonedWallTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
): Date {
  const naiveUtcMs = Date.UTC(year, month - 1, day, hour, minute, 0);
  const firstOffset = getOffsetMinutes(new Date(naiveUtcMs), timeZone);
  const firstGuessMs = naiveUtcMs - firstOffset * 60000;
  const secondOffset = getOffsetMinutes(new Date(firstGuessMs), timeZone);
  return new Date(naiveUtcMs - secondOffset * 60000);
}

/**
 * Format a UTC instant as an ISO-like local string with numeric offset suffix.
 */
export function formatZonedIso(date: Date, timeZone: string): string {
  const p = getZonedParts(date, timeZone);
  const pad2 = (n: number): string => String(Math.abs(Math.trunc(n))).padStart(2, "0");
  const sign = p.offsetMinutes >= 0 ? "+" : "-";
  const absOff = Math.abs(p.offsetMinutes);
  const offH = pad2(Math.floor(absOff / 60));
  const offM = pad2(absOff % 60);
  return `${String(p.year).padStart(4, "0")}-${pad2(p.month)}-${pad2(p.day)}T${pad2(p.hour)}:${pad2(p.minute)}:${pad2(p.second)}${sign}${offH}:${offM}`;
}

/**
 * Convert a minute-of-day offset between two IANA timezones on a reference date.
 */
export function convertMinutesBetweenZones(
  year: number,
  month: number,
  day: number,
  minuteOfDay: number,
  fromZone: string,
  toZone: string,
): { readonly dayDelta: number; readonly minuteOfDay: number } {
  const hour = Math.floor(minuteOfDay / 60);
  const minute = minuteOfDay % 60;
  const utc = zonedWallTimeToUtc(year, month, day, hour, minute, fromZone);
  const dest = getZonedParts(utc, toZone);
  const origDayKey = Date.UTC(year, month - 1, day) / 86400000;
  const destDayKey = Date.UTC(dest.year, dest.month - 1, dest.day) / 86400000;
  return {
    dayDelta: Math.round(destDayKey - origDayKey),
    minuteOfDay: dest.hour * 60 + dest.minute,
  };
}

/**
 * Detect DST transitions occurring within a calendar year for `timeZone` by
 * scanning daily offset changes and binary-searching to the exact minute.
 */
export function findDstTransitions(timeZone: string, year: number): DstTransition[] {
  const transitions: DstTransition[] = [];
  const startMs = Date.UTC(year, 0, 1, 0, 0, 0);
  const endMs = Date.UTC(year + 1, 0, 1, 0, 0, 0);
  const stepMs = 6 * 3600 * 1000;

  let prevMs = startMs;
  let prevOffset = getOffsetMinutes(new Date(prevMs), timeZone);

  for (let curMs = startMs + stepMs; curMs <= endMs; curMs += stepMs) {
    const curOffset = getOffsetMinutes(new Date(curMs), timeZone);
    if (curOffset !== prevOffset) {
      let lo = prevMs;
      let hi = curMs;
      while (hi - lo > 60000) {
        const mid = Math.floor((lo + hi) / 2 / 60000) * 60000;
        const midOff = getOffsetMinutes(new Date(mid), timeZone);
        if (midOff === prevOffset) {
          lo = mid;
        } else {
          hi = mid;
        }
      }
      const delta = curOffset - prevOffset;
      transitions.push({
        utcTimestampMs: hi,
        isoUtc: new Date(hi).toISOString(),
        offsetBeforeMinutes: prevOffset,
        offsetAfterMinutes: curOffset,
        deltaMinutes: delta,
        kind: delta > 0 ? "spring_forward" : "fall_back",
      });
    }
    prevMs = curMs;
    prevOffset = curOffset;
  }

  return transitions;
}

export const COMMON_STUDY_TIMEZONES: readonly string[] = [
  "UTC",
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "Europe/London",
  "Europe/Paris",
  "Europe/Berlin",
  "Asia/Tokyo",
  "Asia/Seoul",
  "Asia/Singapore",
  "Asia/Kolkata",
  "Australia/Sydney",
];
