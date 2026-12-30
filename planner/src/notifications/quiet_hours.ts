/**
 * Quiet-hours / Do-Not-Disturb scheduler supporting overnight wrap-around
 * windows, weekend overrides, and next-allowed delivery calculation.
 */

export interface QuietHoursRule {
  readonly enabled: boolean;
  readonly startMinute: number; // 0..1439 (e.g., 1320 = 22:00)
  readonly endMinute: number; // 0..1439 (e.g., 420 = 07:00)
  readonly allowCriticalBypass: boolean;
  readonly weekendAllDayQuiet?: boolean;
}

/**
 * Return true if `minuteOfDay` falls inside `[startMinute, endMinute)`,
 * supporting overnight wrap-around (e.g. 22:00 to 07:00).
 */
export function isInQuietHours(
  rule: QuietHoursRule,
  minuteOfDay: number,
  weekdayIndex: number, // 0=Sun..6=Sat
  isCritical = false,
): boolean {
  if (!rule.enabled) return false;
  if (isCritical && rule.allowCriticalBypass) return false;
  if (rule.weekendAllDayQuiet && (weekdayIndex === 0 || weekdayIndex === 6)) {
    return true;
  }
  const m = ((minuteOfDay % 1440) + 1440) % 1440;
  if (rule.startMinute === rule.endMinute) return false;
  if (rule.startMinute < rule.endMinute) {
    return m >= rule.startMinute && m < rule.endMinute;
  }
  return m >= rule.startMinute || m < rule.endMinute;
}

/**
 * Compute how many minutes to defer a notification until quiet hours end.
 */
export function computeDeferralMinutes(
  rule: QuietHoursRule,
  minuteOfDay: number,
  weekdayIndex: number,
  isCritical = false,
): number {
  if (!isInQuietHours(rule, minuteOfDay, weekdayIndex, isCritical)) return 0;
  let day = weekdayIndex;
  let min = ((minuteOfDay % 1440) + 1440) % 1440;
  let waited = 0;
  const maxWait = 1440 * 3;
  while (waited < maxWait && isInQuietHours(rule, min, day, isCritical)) {
    const step = 15;
    min += step;
    waited += step;
    if (min >= 1440) {
      min -= 1440;
      day = (day + 1) % 7;
    }
  }
  return waited;
}
