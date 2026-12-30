/**
 * RFC 5545 iCalendar `.ics` export matching `studyforge.icalendar.build_icalendar`.
 *
 * Uses floating local times, deterministic SHA-256 UIDs over canonical compact
 * JSON arrays, CRLF endings, UTF-8-safe 75-octet folding, and strict midnight
 * overflow guards.
 */

import {
  addDays,
  formatCompactDate,
  formatIsoDate,
  formatMinutesAsCompactTime,
  formatUtcDtstamp,
  parseIsoDate,
  parseStartTime,
} from "../core/clock.js";
import { sha256Hex } from "../core/crypto.js";
import type { CalendarSession, ICalendarExportOptions, ScheduledBlock } from "../core/types.js";
import {
  blockDurationMinutes,
  compareBlocks,
  ValidationError,
  validateCalendarSession,
} from "../core/validation.js";
import { escapeText } from "./escape.js";
import { foldLine } from "./fold.js";

/**
 * Compute deterministic UID matching Python's `_uid`:
 * `json.dumps([when.isoformat(), day, topic, list(exams), minutes, occ], ensure_ascii=False, separators=(",", ":"))`
 */
export function computeSessionUid(
  session: CalendarSession,
  isoDate: string,
  occurrence: number,
): string {
  const identity = JSON.stringify([
    isoDate,
    session.day,
    session.topic,
    session.exams ? [...session.exams] : [],
    session.minutes,
    occurrence,
  ]);
  const digest = sha256Hex(identity);
  return `${digest.slice(0, 32)}@studyforge`;
}

/**
 * Render `CalendarSession[]` as an RFC 5545 iCalendar document with CRLF endings.
 */
export function buildICalendar(
  sessions: readonly CalendarSession[],
  options: ICalendarExportOptions,
): string {
  const day0 = parseIsoDate(options.day0);
  const startTime = options.startTime ?? "09:00";
  const breakMinutes = options.breakMinutes ?? 5;
  const calendarName = options.calendarName ?? "StudyForge study plan";

  if (!Number.isInteger(breakMinutes) || breakMinutes < 0 || breakMinutes > 240) {
    throw new ValidationError(
      "breakMinutes",
      `break minutes must be between 0 and 240, got ${breakMinutes}`,
    );
  }
  if (typeof calendarName !== "string" || calendarName.trim().length === 0) {
    throw new ValidationError("calendarName", `calendar name must be non-empty`);
  }

  const startClock = parseStartTime(startTime);
  const stampText = formatUtcDtstamp(options.dtstamp);

  const validated = sessions.map((s, idx) => ({
    idx,
    session: validateCalendarSession(s),
  }));

  validated.sort((a, b) => {
    if (a.session.day !== b.session.day) {
      return a.session.day - b.session.day;
    }
    return a.idx - b.idx;
  });

  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//StudyForge//Study Plan//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeText(calendarName.trim())}`,
  ];

  const seen = new Map<string, number>();
  let cursorDay: number | null = null;
  let cursor = 0;

  for (const item of validated) {
    const s = item.session;
    if (s.day !== cursorDay) {
      cursorDay = s.day;
      cursor = startClock.hour * 60 + startClock.minute;
    }

    const start = cursor;
    const end = start + s.minutes;
    if (end > 24 * 60) {
      throw new ValidationError(
        "sessions",
        `day ${s.day} sessions run past midnight from a ${startTime} start; choose an earlier --start-time or a shorter --break-minutes`,
      );
    }

    const when = addDays(day0, s.day);
    const endWhen = end === 24 * 60 ? addDays(when, 1) : when;
    const endClock = end === 24 * 60 ? 0 : end;
    const isoDate = formatIsoDate(when);

    const key = JSON.stringify([s.day, s.topic, s.exams ?? [], s.minutes]);
    const occurrence = seen.get(key) ?? 0;
    seen.set(key, occurrence + 1);

    const exams = (s.exams ?? []).join(", ");
    const summary = exams.length > 0 ? `Study: ${s.topic} (${exams})` : `Study: ${s.topic}`;
    const description =
      exams.length > 0
        ? `${s.minutes} minute study session, plan day ${s.day}. For: ${exams}.`
        : `${s.minutes} minute study session, plan day ${s.day}.`;

    lines.push(
      "BEGIN:VEVENT",
      `UID:${computeSessionUid(s, isoDate, occurrence)}`,
      `DTSTAMP:${stampText}`,
      `DTSTART:${formatCompactDate(when)}T${formatMinutesAsCompactTime(start)}`,
      `DTEND:${formatCompactDate(endWhen)}T${formatMinutesAsCompactTime(endClock)}`,
      `SUMMARY:${escapeText(summary)}`,
      `DESCRIPTION:${escapeText(description)}`,
      "CATEGORIES:StudyForge",
      "STATUS:CONFIRMED",
      "TRANSP:OPAQUE",
      "SEQUENCE:0",
      "END:VEVENT",
    );

    cursor = end + breakMinutes;
  }

  lines.push("END:VCALENDAR");

  const physical: string[] = [];
  for (const line of lines) {
    for (const part of foldLine(line)) {
      physical.push(part);
    }
  }

  return `${physical.join("\r\n")}\r\n`;
}

/**
 * Convert `ScheduledBlock[]` directly into `CalendarSession[]` preserving day order.
 */
export function blocksToCalendarSessions(
  blocks: readonly ScheduledBlock[],
  topicNames?: Readonly<Record<string, string>>,
): CalendarSession[] {
  const sorted = [...blocks].sort(compareBlocks);
  return sorted.map((blk) => ({
    day: blk.dayIndex,
    topic: topicNames?.[blk.topicId] ?? blk.label ?? blk.topicId,
    minutes: blockDurationMinutes(blk),
    exams: blk.examId ? [blk.examId] : [],
  }));
}

/**
 * Export exact-time `ScheduledBlock[]` preserving each block's actual start/end clock.
 */
export function buildICalendarFromBlocks(
  blocks: readonly ScheduledBlock[],
  options: Omit<ICalendarExportOptions, "startTime" | "breakMinutes">,
): string {
  const day0 = parseIsoDate(options.day0);
  const calendarName = options.calendarName ?? "StudyForge study plan";
  const stampText = formatUtcDtstamp(options.dtstamp);

  const sorted = [...blocks].sort(compareBlocks);
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//StudyForge//Study Plan//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeText(calendarName.trim())}`,
  ];

  for (const blk of sorted) {
    const when = addDays(day0, blk.dayIndex);
    const endWhen = blk.endMinute === 1440 ? addDays(when, 1) : when;
    const endClock = blk.endMinute === 1440 ? 0 : blk.endMinute;
    const title = blk.label ?? blk.topicId;
    const examSuffix = blk.examId ? ` (${blk.examId})` : "";
    const summary = `Study: ${title}${examSuffix}`;
    const duration = blockDurationMinutes(blk);
    const descParts = [`${duration} minute study session, plan day ${blk.dayIndex}.`];
    if (blk.examId) descParts.push(`For: ${blk.examId}.`);
    if (blk.notes) descParts.push(blk.notes);

    const uidSeed = JSON.stringify([
      formatIsoDate(when),
      blk.blockId,
      blk.topicId,
      blk.startMinute,
      blk.endMinute,
    ]);
    const uid = `${sha256Hex(uidSeed).slice(0, 32)}@studyforge`;

    lines.push(
      "BEGIN:VEVENT",
      `UID:${uid}`,
      `DTSTAMP:${stampText}`,
      `DTSTART:${formatCompactDate(when)}T${formatMinutesAsCompactTime(blk.startMinute)}`,
      `DTEND:${formatCompactDate(endWhen)}T${formatMinutesAsCompactTime(endClock)}`,
      `SUMMARY:${escapeText(summary)}`,
      `DESCRIPTION:${escapeText(descParts.join(" "))}`,
      "CATEGORIES:StudyForge",
      "STATUS:CONFIRMED",
      "TRANSP:OPAQUE",
      "SEQUENCE:0",
      "END:VEVENT",
    );
  }

  lines.push("END:VCALENDAR");

  const physical: string[] = [];
  for (const line of lines) {
    for (const part of foldLine(line)) {
      physical.push(part);
    }
  }

  return `${physical.join("\r\n")}\r\n`;
}
