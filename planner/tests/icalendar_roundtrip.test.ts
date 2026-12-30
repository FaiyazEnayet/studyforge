import assert from "node:assert/strict";
import test from "node:test";
import { escapeText, splitEscapedList, unescapeText } from "../src/icalendar/escape.js";
import { buildICalendar, buildICalendarFromBlocks } from "../src/icalendar/export.js";
import { allLinesWithinOctetLimit, foldLine, unfoldLines } from "../src/icalendar/fold.js";
import {
  parseICalendar,
  parsedEventsToBlocks,
  parsedEventsToBusyWindows,
  parsedEventsToCalendarSessions,
} from "../src/icalendar/import.js";
import { expandRRuleDates, parseRRule } from "../src/icalendar/rrule.js";
import { validateICalendarText } from "../src/icalendar/validator.js";

test("RFC 5545 text escaping and unescaping round-trip", () => {
  const sample = "Unit 1; Topic A, Topic B\\sub\nLine 2\tKeepTab\x00Strip";
  const escaped = escapeText(sample);
  assert.ok(!escaped.includes("\x00"));
  assert.ok(escaped.includes("\\;"));
  assert.ok(escaped.includes("\\,"));
  assert.ok(escaped.includes("\\\\"));
  assert.ok(escaped.includes("\\n"));
  assert.equal(unescapeText(escaped), "Unit 1; Topic A, Topic B\\sub\nLine 2\tKeepTabStrip");
  assert.deepEqual(splitEscapedList("A\\,B,C,D"), ["A,B", "C", "D"]);
});

test("foldLine preserves multi-byte UTF-8 integrity within 75 octets", () => {
  const line = "SUMMARY:" + "é".repeat(60);
  const folded = foldLine(line);
  assert.ok(folded.length >= 2);
  const joined = `${folded.join("\r\n")}\r\n`;
  assert.equal(allLinesWithinOctetLimit(joined), true);
  assert.deepEqual(unfoldLines(joined), [line]);
});

test("buildICalendar rejects midnight overflow and invalid options", () => {
  assert.throws(() =>
    buildICalendar(
      [{ day: 0, topic: "Late session", minutes: 60 }],
      { day0: "2026-10-01", startTime: "23:30" },
    ),
  );
  assert.throws(() =>
    buildICalendar([], { day0: "2026-10-01", breakMinutes: 241 }),
  );
  assert.throws(() =>
    buildICalendar([], { day0: "2026-10-01", dtstamp: "2026-10-01T00:00:00" }),
  );
});

test("export-import round-trip and RFC 5545 validator", () => {
  const sessions = [
    { day: 0, topic: "Eigenvalues; SVD, rank", minutes: 40, exams: ["Linear Algebra"] },
    { day: 2, topic: "Dynamic programming", minutes: 50, exams: ["Algorithms"] },
  ];
  const ics = buildICalendar(sessions, {
    day0: "2026-10-01",
    startTime: "10:00",
    breakMinutes: 10,
    dtstamp: "2026-10-01T00:00:00Z",
    calendarName: "Finals Prep",
  });
  const validation = validateICalendarText(ics);
  assert.equal(validation.valid, true);
  assert.equal(validation.eventCount, 2);

  const parsed = parseICalendar(ics);
  assert.equal(parsed.calendarName, "Finals Prep");
  assert.equal(parsed.events.length, 2);

  const roundTripSessions = parsedEventsToCalendarSessions(parsed, "2026-10-01");
  assert.deepEqual(roundTripSessions, sessions);

  const blocks = parsedEventsToBlocks(parsed, "2026-10-01");
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0]?.startMinute, 600);

  const busy = parsedEventsToBusyWindows(parsed, "2026-10-01", 10);
  assert.equal(busy.length, 2);

  const icsFromBlocks = buildICalendarFromBlocks(blocks, {
    day0: "2026-10-01",
    dtstamp: "2026-10-01T00:00:00Z",
  });
  assert.equal(validateICalendarText(icsFromBlocks).valid, true);
});

test("RRULE parser and expander handle DAILY, WEEKLY, MONTHLY", () => {
  const weekly = parseRRule("FREQ=WEEKLY;BYDAY=MO,WE;COUNT=4");
  const dates = expandRRuleDates(weekly, "2026-10-05", "2026-10-05", "2026-10-31");
  assert.deepEqual(dates, ["2026-10-05", "2026-10-07", "2026-10-12", "2026-10-14"]);

  const daily = parseRRule("FREQ=DAILY;INTERVAL=2;UNTIL=20261007");
  assert.deepEqual(
    expandRRuleDates(daily, "2026-10-01", "2026-10-01", "2026-10-31"),
    ["2026-10-01", "2026-10-03", "2026-10-05", "2026-10-07"],
  );

  const monthly = parseRRule("FREQ=MONTHLY;BYMONTHDAY=31;COUNT=3");
  const mDates = expandRRuleDates(monthly, "2026-01-31", "2026-01-01", "2026-12-31");
  assert.deepEqual(mDates, ["2026-01-31", "2026-03-31", "2026-05-31"]);
});
