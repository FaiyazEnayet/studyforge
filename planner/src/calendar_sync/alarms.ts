/**
 * RFC 5545 VALARM engine: ISO duration parsing/formatting, relative and
 * absolute triggers, snooze chains, and deduplicated fire schedules.
 */

export interface CalendarAlarm {
  readonly alarmId: string;
  readonly eventUid: string;
  readonly action: "DISPLAY" | "AUDIO" | "EMAIL";
  readonly triggerDuration?: string;
  readonly triggerAbsoluteMs?: number;
  readonly triggerRelation?: "START" | "END";
  readonly description?: string;
  readonly snoozeMinutes?: number;
  readonly repeatCount?: number;
}

export interface FiredAlarm {
  readonly alarmId: string;
  readonly eventUid: string;
  readonly action: CalendarAlarm["action"];
  readonly fireAtMs: number;
  readonly sequenceIndex: number;
  readonly description: string;
}

const DURATION_RE = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/;

/**
 * Parse an RFC 5545 duration string (e.g., `-PT15M`, `P1DT2H`) into milliseconds.
 */
export function parseRfc5545DurationMs(duration: string): number {
  const m = DURATION_RE.exec(duration.trim().toUpperCase());
  if (!m) throw new Error(`Invalid RFC 5545 duration: ${duration}`);
  const sign = m[1] === "-" ? -1 : 1;
  const weeks = Number(m[2] ?? 0);
  const days = Number(m[3] ?? 0);
  const hours = Number(m[4] ?? 0);
  const minutes = Number(m[5] ?? 0);
  const seconds = Number(m[6] ?? 0);
  const totalSec = (((weeks * 7 + days) * 24 + hours) * 60 + minutes) * 60 + seconds;
  return sign * totalSec * 1000;
}

/**
 * Format a millisecond offset as an RFC 5545 duration string.
 */
export function formatRfc5545DurationMs(offsetMs: number): string {
  const sign = offsetMs < 0 ? "-" : "";
  let rem = Math.floor(Math.abs(offsetMs) / 1000);
  const days = Math.floor(rem / 86400);
  rem %= 86400;
  const hours = Math.floor(rem / 3600);
  rem %= 3600;
  const minutes = Math.floor(rem / 60);
  const seconds = rem % 60;

  let out = `${sign}P`;
  if (days > 0) out += `${days}D`;
  if (hours > 0 || minutes > 0 || seconds > 0 || days === 0) {
    out += "T";
    if (hours > 0) out += `${hours}H`;
    if (minutes > 0) out += `${minutes}M`;
    if (seconds > 0 || (days === 0 && hours === 0 && minutes === 0)) out += `${seconds}S`;
  }
  return out;
}

/**
 * Compute all scheduled trigger timestamps for an alarm attached to an event.
 */
export function expandAlarmTriggers(
  alarm: CalendarAlarm,
  eventStartMs: number,
  eventEndMs: number,
): readonly FiredAlarm[] {
  let baseMs: number;
  if (alarm.triggerAbsoluteMs !== undefined) {
    baseMs = alarm.triggerAbsoluteMs;
  } else if (alarm.triggerDuration) {
    const anchor = alarm.triggerRelation === "END" ? eventEndMs : eventStartMs;
    baseMs = anchor + parseRfc5545DurationMs(alarm.triggerDuration);
  } else {
    baseMs = eventStartMs;
  }

  const repeats = Math.max(0, Math.floor(alarm.repeatCount ?? 0));
  const stepMs = Math.max(1, alarm.snoozeMinutes ?? 5) * 60_000;
  const out: FiredAlarm[] = [];

  for (let i = 0; i <= repeats; i++) {
    out.push({
      alarmId: alarm.alarmId,
      eventUid: alarm.eventUid,
      action: alarm.action,
      fireAtMs: baseMs + i * stepMs,
      sequenceIndex: i,
      description: alarm.description ?? `Reminder for ${alarm.eventUid}`,
    });
  }
  return out;
}

/**
 * Serialize a `CalendarAlarm` to an RFC 5545 `VALARM` block.
 */
export function serializeValarm(alarm: CalendarAlarm): string {
  const lines = [
    "BEGIN:VALARM",
    `ACTION:${alarm.action}`,
  ];
  if (alarm.triggerAbsoluteMs !== undefined) {
    const d = new Date(alarm.triggerAbsoluteMs)
      .toISOString()
      .replace(/[-:]/g, "")
      .replace(/\.\d{3}Z$/, "Z");
    lines.push(`TRIGGER;VALUE=DATE-TIME:${d}`);
  } else {
    const dur = alarm.triggerDuration ?? "-PT15M";
    const rel = alarm.triggerRelation === "END" ? ";RELATED=END" : "";
    lines.push(`TRIGGER${rel}:${dur}`);
  }
  if (alarm.action !== "AUDIO") {
    lines.push(`DESCRIPTION:${alarm.description ?? "Study session reminder"}`);
  }
  if (alarm.repeatCount && alarm.repeatCount > 0) {
    lines.push(`REPEAT:${alarm.repeatCount}`);
    lines.push(`DURATION:${formatRfc5545DurationMs((alarm.snoozeMinutes ?? 5) * 60_000)}`);
  }
  lines.push("END:VALARM");
  return lines.join("\r\n");
}
