/**
 * Timezone offset table builder using deterministic DST transition rules
 * and binary-search UTC offset lookups.
 */

export interface DstTransitionRule {
  readonly month: number; // 1..12
  readonly weekOfMonth: number; // 1..4 or 5 for last
  readonly weekday: number; // 0=Sun..6=Sat
  readonly localHour: number; // 0..23
  readonly offsetMinutesAfter: number;
}

export interface TimezoneRuleSpec {
  readonly tzId: string;
  readonly standardOffsetMinutes: number;
  readonly dstStart?: DstTransitionRule;
  readonly dstEnd?: DstTransitionRule;
}

export interface TzTransitionEntry {
  readonly utcMs: number;
  readonly offsetMinutes: number;
  readonly isDst: boolean;
}

/**
 * Find the UTC day-of-month for the Nth (or last) weekday in a given month/year.
 */
export function nthWeekdayOfMonth(
  year: number,
  month: number,
  weekday: number,
  weekOfMonth: number,
): number {
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (weekOfMonth >= 5) {
    for (let d = daysInMonth; d >= 1; d--) {
      if (new Date(Date.UTC(year, month - 1, d)).getUTCDay() === weekday) return d;
    }
  }
  let count = 0;
  for (let d = 1; d <= daysInMonth; d++) {
    if (new Date(Date.UTC(year, month - 1, d)).getUTCDay() === weekday) {
      count++;
      if (count === weekOfMonth) return d;
    }
  }
  return daysInMonth;
}

/**
 * Build a sorted transition table spanning `[startYear, endYear]` inclusive.
 */
export function buildTimezoneOffsetTable(
  spec: TimezoneRuleSpec,
  startYear: number,
  endYear: number,
): readonly TzTransitionEntry[] {
  const entries: TzTransitionEntry[] = [];
  if (!spec.dstStart || !spec.dstEnd) {
    return [
      {
        utcMs: Date.UTC(startYear, 0, 1),
        offsetMinutes: spec.standardOffsetMinutes,
        isDst: false,
      },
    ];
  }

  for (let y = startYear; y <= endYear; y++) {
    const sd = nthWeekdayOfMonth(y, spec.dstStart.month, spec.dstStart.weekday, spec.dstStart.weekOfMonth);
    const startUtc =
      Date.UTC(y, spec.dstStart.month - 1, sd, spec.dstStart.localHour, 0, 0) -
      spec.standardOffsetMinutes * 60_000;
    entries.push({
      utcMs: startUtc,
      offsetMinutes: spec.dstStart.offsetMinutesAfter,
      isDst: true,
    });

    const ed = nthWeekdayOfMonth(y, spec.dstEnd.month, spec.dstEnd.weekday, spec.dstEnd.weekOfMonth);
    const endUtc =
      Date.UTC(y, spec.dstEnd.month - 1, ed, spec.dstEnd.localHour, 0, 0) -
      spec.dstStart.offsetMinutesAfter * 60_000;
    entries.push({
      utcMs: endUtc,
      offsetMinutes: spec.standardOffsetMinutes,
      isDst: false,
    });
  }

  return entries.sort((a, b) => a.utcMs - b.utcMs);
}

/**
 * Look up the active UTC offset (minutes) at `utcMs` via binary search.
 */
export function lookupOffsetMinutes(
  table: readonly TzTransitionEntry[],
  standardOffsetMinutes: number,
  utcMs: number,
): { readonly offsetMinutes: number; readonly isDst: boolean } {
  if (table.length === 0) {
    return { offsetMinutes: standardOffsetMinutes, isDst: false };
  }
  let lo = 0;
  let hi = table.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (table[mid]!.utcMs <= utcMs) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (ans === -1) return { offsetMinutes: standardOffsetMinutes, isDst: false };
  return {
    offsetMinutes: table[ans]!.offsetMinutes,
    isDst: table[ans]!.isDst,
  };
}
