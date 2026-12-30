/**
 * RFC 5545 iCalendar `.ics` parser and importer.
 *
 * Parses VCALENDAR/VEVENT structures with line unfolding, parameter stripping,
 * text unescaping, and conversion back into `ScheduledBlock[]` or
 * `CalendarSession[]` for round-trip editing and busy-block import.
 */

import { diffDays, parseIsoDate, parseLocalDateTime } from "../core/clock.js";
import type {
  BusyWindow,
  CalendarSession,
  ParsedCalendar,
  ParsedCalendarEvent,
  ScheduledBlock,
} from "../core/types.js";
import { splitEscapedList, unescapeText } from "./escape.js";
import { unfoldLines } from "./fold.js";

/**
 * Split a content line into property name, parameter map, and raw value.
 */
export function parseContentLine(line: string): {
  name: string;
  params: Record<string, string>;
  value: string;
} {
  let inQuotes = false;
  let colonIdx = -1;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === ":" && !inQuotes) {
      colonIdx = i;
      break;
    }
  }
  if (colonIdx < 0) {
    return { name: line.trim().toUpperCase(), params: {}, value: "" };
  }

  const left = line.slice(0, colonIdx);
  const value = line.slice(colonIdx + 1);
  const segments = left.split(";");
  const name = (segments[0] ?? "").trim().toUpperCase();
  const params: Record<string, string> = {};

  for (let i = 1; i < segments.length; i += 1) {
    const seg = segments[i] ?? "";
    const eqIdx = seg.indexOf("=");
    if (eqIdx > 0) {
      const k = seg.slice(0, eqIdx).trim().toUpperCase();
      const v = seg.slice(eqIdx + 1).trim().replace(/^"|"$/g, "");
      params[k] = v;
    }
  }

  return { name, params, value };
}

/**
 * Parse an `.ics` payload into structured `ParsedCalendar`.
 */
export function parseICalendar(icsText: string): ParsedCalendar {
  const lines = unfoldLines(icsText);
  let version = "";
  let prodId = "";
  let calScale = "GREGORIAN";
  let method = "PUBLISH";
  let calendarName = "";
  const warnings: string[] = [];
  const events: ParsedCalendarEvent[] = [];

  let inCalendar = false;
  let inEvent = false;
  let currentProps: Record<string, string> = {};

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    const { name, value } = parseContentLine(line);

    if (name === "BEGIN" && value.toUpperCase() === "VCALENDAR") {
      inCalendar = true;
      continue;
    }
    if (name === "END" && value.toUpperCase() === "VCALENDAR") {
      inCalendar = false;
      continue;
    }
    if (!inCalendar) {
      warnings.push(`Ignored line outside VCALENDAR: ${line.slice(0, 40)}`);
      continue;
    }

    if (name === "BEGIN" && value.toUpperCase() === "VEVENT") {
      if (inEvent) {
        warnings.push("Nested BEGIN:VEVENT encountered before END:VEVENT");
      }
      inEvent = true;
      currentProps = {};
      continue;
    }

    if (name === "END" && value.toUpperCase() === "VEVENT") {
      if (!inEvent) {
        warnings.push("END:VEVENT encountered without matching BEGIN:VEVENT");
        continue;
      }
      inEvent = false;
      const categories = currentProps.CATEGORIES
        ? splitEscapedList(currentProps.CATEGORIES)
        : [];
      const seqRaw = currentProps.SEQUENCE ?? "0";
      const sequence = Number.parseInt(seqRaw, 10);

      events.push({
        uid: currentProps.UID ?? "",
        summary: unescapeText(currentProps.SUMMARY ?? ""),
        description: unescapeText(currentProps.DESCRIPTION ?? ""),
        dtstart: currentProps.DTSTART ?? "",
        dtend: currentProps.DTEND ?? "",
        dtstamp: currentProps.DTSTAMP ?? "",
        categories,
        status: currentProps.STATUS ?? "CONFIRMED",
        transp: currentProps.TRANSP ?? "OPAQUE",
        sequence: Number.isNaN(sequence) ? 0 : sequence,
        rrule: currentProps.RRULE,
        location: currentProps.LOCATION ? unescapeText(currentProps.LOCATION) : undefined,
        rawProperties: { ...currentProps },
      });
      currentProps = {};
      continue;
    }

    if (inEvent) {
      currentProps[name] = value;
    } else {
      switch (name) {
        case "VERSION":
          version = value;
          break;
        case "PRODID":
          prodId = value;
          break;
        case "CALSCALE":
          calScale = value;
          break;
        case "METHOD":
          method = value;
          break;
        case "X-WR-CALNAME":
          calendarName = unescapeText(value);
          break;
        default:
          break;
      }
    }
  }

  if (inEvent) {
    warnings.push("Unclosed VEVENT at end of calendar file");
  }

  return {
    version,
    prodId,
    calScale,
    method,
    calendarName,
    events,
    warnings,
  };
}

/**
 * Convert parsed calendar events into `ScheduledBlock[]` anchored to `day0`.
 */
export function parsedEventsToBlocks(
  calendar: ParsedCalendar,
  day0Iso: string,
): ScheduledBlock[] {
  const day0 = parseIsoDate(day0Iso);
  const blocks: ScheduledBlock[] = [];

  for (let i = 0; i < calendar.events.length; i += 1) {
    const ev = calendar.events[i] as ParsedCalendarEvent;
    if (!ev.dtstart || !ev.dtend) continue;

    const start = parseLocalDateTime(ev.dtstart);
    const end = parseLocalDateTime(ev.dtend);
    const dayIndex = diffDays(day0, start.date);
    if (dayIndex < 0) continue;

    const endDayIndex = diffDays(day0, end.date);
    const endMinute =
      endDayIndex > dayIndex && end.minutesFromMidnight === 0
        ? 1440
        : end.minutesFromMidnight;

    if (endMinute <= start.minutesFromMidnight) continue;

    const cleanSummary = ev.summary.replace(/^Study:\s*/i, "");
    const parenMatch = /^(.*)\s+\(([^)]+)\)$/.exec(cleanSummary);
    const topicName = parenMatch ? (parenMatch[1] ?? cleanSummary).trim() : cleanSummary.trim();
    const examId = parenMatch ? (parenMatch[2] ?? "").split(",")[0]?.trim() : undefined;

    blocks.push({
      blockId: ev.uid ? ev.uid.slice(0, 16) : `imp-${i + 1}`,
      topicId: topicName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || `topic-${i + 1}`,
      dayIndex,
      startMinute: start.minutesFromMidnight,
      endMinute,
      label: topicName || `Session ${i + 1}`,
      examId: examId || undefined,
      notes: ev.description || undefined,
    });
  }

  return blocks;
}

/**
 * Convert parsed events into `BusyWindow[]` for importing external class/work calendars.
 */
export function parsedEventsToBusyWindows(
  calendar: ParsedCalendar,
  day0Iso: string,
  horizonDays = 30,
): BusyWindow[] {
  const day0 = parseIsoDate(day0Iso);
  const windows: BusyWindow[] = [];

  for (let i = 0; i < calendar.events.length; i += 1) {
    const ev = calendar.events[i] as ParsedCalendarEvent;
    if (!ev.dtstart || !ev.dtend) continue;
    const start = parseLocalDateTime(ev.dtstart);
    const end = parseLocalDateTime(ev.dtend);
    const dayIndex = diffDays(day0, start.date);
    if (dayIndex < 0 || dayIndex >= horizonDays) continue;
    const endDayIndex = diffDays(day0, end.date);
    const endMinute =
      endDayIndex > dayIndex && end.minutesFromMidnight === 0
        ? 1440
        : end.minutesFromMidnight;
    if (endMinute <= start.minutesFromMidnight) continue;
    windows.push({
      id: ev.uid || `busy-${i + 1}`,
      dayIndex,
      startMinute: start.minutesFromMidnight,
      endMinute,
      label: ev.summary || "Busy",
      recurring: Boolean(ev.rrule),
    });
  }

  return windows;
}

/**
 * Extract `CalendarSession[]` from a StudyForge-exported parsed calendar.
 */
export function parsedEventsToCalendarSessions(
  calendar: ParsedCalendar,
  day0Iso: string,
): CalendarSession[] {
  const day0 = parseIsoDate(day0Iso);
  const sessions: CalendarSession[] = [];

  for (const ev of calendar.events) {
    if (!ev.dtstart || !ev.dtend) continue;
    const start = parseLocalDateTime(ev.dtstart);
    const end = parseLocalDateTime(ev.dtend);
    const day = diffDays(day0, start.date);
    if (day < 0) continue;
    const endDay = diffDays(day0, end.date);
    const endMin = endDay > day && end.minutesFromMidnight === 0 ? 1440 : end.minutesFromMidnight;
    const minutes = endMin - start.minutesFromMidnight;
    if (minutes <= 0) continue;

    const clean = ev.summary.replace(/^Study:\s*/i, "");
    const paren = /^(.*)\s+\(([^)]+)\)$/.exec(clean);
    const topic = paren ? (paren[1] ?? clean).trim() : clean.trim();
    const exams = paren
      ? (paren[2] ?? "").split(",").map((s) => s.trim()).filter(Boolean)
      : [];

    sessions.push({ day, topic, minutes, exams });
  }

  return sessions;
}
