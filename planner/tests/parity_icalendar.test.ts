import assert from "node:assert/strict";
import test from "node:test";
import { buildICalendar } from "../src/icalendar/export.js";
import type { CalendarSession, ICalendarExportOptions } from "../src/core/types.js";

interface IcsParityCase {
  name: string;
  sessions: CalendarSession[];
  options: ICalendarExportOptions;
  expectedIcs: string;
}

const PYTHON_ICS_PARITY_CASES: readonly IcsParityCase[] = [
  {
    "name": "basic_multi_day_duplicate_uids",
    "sessions": [
      {
        "day": 0,
        "topic": "Linear algebra",
        "minutes": 25,
        "exams": [
          "Math 210"
        ]
      },
      {
        "day": 0,
        "topic": "Linear algebra",
        "minutes": 25,
        "exams": [
          "Math 210"
        ]
      },
      {
        "day": 2,
        "topic": "Memory models; sleep, dreams\\more",
        "minutes": 40,
        "exams": [
          "Psych 101",
          "Bio 102"
        ]
      }
    ],
    "options": {
      "day0": "2026-10-01",
      "startTime": "09:00",
      "breakMinutes": 5,
      "dtstamp": "2026-10-01T00:00:00+00:00",
      "calendarName": "StudyForge study plan"
    },
    "expectedIcs": "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//StudyForge//Study Plan//EN\r\nCALSCALE:GREGORIAN\r\nMETHOD:PUBLISH\r\nX-WR-CALNAME:StudyForge study plan\r\nBEGIN:VEVENT\r\nUID:ba40ddb763cd4231023b2e73080d38a6@studyforge\r\nDTSTAMP:20261001T000000Z\r\nDTSTART:20261001T090000\r\nDTEND:20261001T092500\r\nSUMMARY:Study: Linear algebra (Math 210)\r\nDESCRIPTION:25 minute study session\\, plan day 0. For: Math 210.\r\nCATEGORIES:StudyForge\r\nSTATUS:CONFIRMED\r\nTRANSP:OPAQUE\r\nSEQUENCE:0\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nUID:b222675d842de5efae24c71d01854adf@studyforge\r\nDTSTAMP:20261001T000000Z\r\nDTSTART:20261001T093000\r\nDTEND:20261001T095500\r\nSUMMARY:Study: Linear algebra (Math 210)\r\nDESCRIPTION:25 minute study session\\, plan day 0. For: Math 210.\r\nCATEGORIES:StudyForge\r\nSTATUS:CONFIRMED\r\nTRANSP:OPAQUE\r\nSEQUENCE:0\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nUID:ee710c6e50394e41df066ef0134ba80b@studyforge\r\nDTSTAMP:20261001T000000Z\r\nDTSTART:20261003T090000\r\nDTEND:20261003T094000\r\nSUMMARY:Study: Memory models\\; sleep\\, dreams\\\\more (Psych 101\\, Bio 102)\r\nDESCRIPTION:40 minute study session\\, plan day 2. For: Psych 101\\, Bio 102.\r\nCATEGORIES:StudyForge\r\nSTATUS:CONFIRMED\r\nTRANSP:OPAQUE\r\nSEQUENCE:0\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n"
  },
  {
    "name": "unicode_and_folding",
    "sessions": [
      {
        "day": 0,
        "topic": "Theoreme de Stokes et integrales multiples sur varietes orientees",
        "minutes": 50,
        "exams": [
          "Calculus III Final",
          "Physics I Midterm"
        ]
      },
      {
        "day": 1,
        "topic": "Series convergence: cafe naive resume",
        "minutes": 30,
        "exams": []
      }
    ],
    "options": {
      "day0": "2026-12-29",
      "startTime": "14:30",
      "breakMinutes": 10,
      "dtstamp": "2026-12-29T12:00:00+00:00",
      "calendarName": "Cafe & Calculus: Finals Plan"
    },
    "expectedIcs": "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//StudyForge//Study Plan//EN\r\nCALSCALE:GREGORIAN\r\nMETHOD:PUBLISH\r\nX-WR-CALNAME:Cafe & Calculus: Finals Plan\r\nBEGIN:VEVENT\r\nUID:e8d4a835170aaf3f119df8079aa91e96@studyforge\r\nDTSTAMP:20261229T120000Z\r\nDTSTART:20261229T143000\r\nDTEND:20261229T152000\r\nSUMMARY:Study: Theoreme de Stokes et integrales multiples sur varietes orie\r\n ntees (Calculus III Final\\, Physics I Midterm)\r\nDESCRIPTION:50 minute study session\\, plan day 0. For: Calculus III Final\\,\r\n  Physics I Midterm.\r\nCATEGORIES:StudyForge\r\nSTATUS:CONFIRMED\r\nTRANSP:OPAQUE\r\nSEQUENCE:0\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nUID:3ff96133a14d92baefc5942efcd12e3e@studyforge\r\nDTSTAMP:20261229T120000Z\r\nDTSTART:20261230T143000\r\nDTEND:20261230T150000\r\nSUMMARY:Study: Series convergence: cafe naive resume\r\nDESCRIPTION:30 minute study session\\, plan day 1.\r\nCATEGORIES:StudyForge\r\nSTATUS:CONFIRMED\r\nTRANSP:OPAQUE\r\nSEQUENCE:0\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n"
  },
  {
    "name": "multibyte_cjk_folding",
    "sessions": [
      {
        "day": 0,
        "topic": "Review notes",
        "minutes": 35,
        "exams": [
          "Math",
          "Physics"
        ]
      }
    ],
    "options": {
      "day0": "2026-11-15",
      "startTime": "08:15",
      "breakMinutes": 5,
      "dtstamp": "2026-11-15T06:00:00+00:00",
      "calendarName": "Exam Prep"
    },
    "expectedIcs": "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//StudyForge//Study Plan//EN\r\nCALSCALE:GREGORIAN\r\nMETHOD:PUBLISH\r\nX-WR-CALNAME:Exam Prep\r\nBEGIN:VEVENT\r\nUID:3750f166eb6517591373999930709398@studyforge\r\nDTSTAMP:20261115T060000Z\r\nDTSTART:20261115T081500\r\nDTEND:20261115T085000\r\nSUMMARY:Study: Review notes (Math\\, Physics)\r\nDESCRIPTION:35 minute study session\\, plan day 0. For: Math\\, Physics.\r\nCATEGORIES:StudyForge\r\nSTATUS:CONFIRMED\r\nTRANSP:OPAQUE\r\nSEQUENCE:0\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n"
  },
  {
    "name": "midnight_exact_end",
    "sessions": [
      {
        "day": 0,
        "topic": "Year-end review",
        "minutes": 60,
        "exams": [
          "Final"
        ]
      }
    ],
    "options": {
      "day0": "2026-12-31",
      "startTime": "23:00",
      "breakMinutes": 0,
      "dtstamp": "2026-12-31T08:15:30+00:00",
      "calendarName": "Night Session"
    },
    "expectedIcs": "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//StudyForge//Study Plan//EN\r\nCALSCALE:GREGORIAN\r\nMETHOD:PUBLISH\r\nX-WR-CALNAME:Night Session\r\nBEGIN:VEVENT\r\nUID:187fdebeb3676358085447b4f58a4417@studyforge\r\nDTSTAMP:20261231T081530Z\r\nDTSTART:20261231T230000\r\nDTEND:20270101T000000\r\nSUMMARY:Study: Year-end review (Final)\r\nDESCRIPTION:60 minute study session\\, plan day 0. For: Final.\r\nCATEGORIES:StudyForge\r\nSTATUS:CONFIRMED\r\nTRANSP:OPAQUE\r\nSEQUENCE:0\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n"
  },
  {
    "name": "empty_sessions",
    "sessions": [],
    "options": {
      "day0": "2026-10-01",
      "startTime": "09:00",
      "breakMinutes": 5,
      "dtstamp": "2026-10-01T00:00:00+00:00",
      "calendarName": "Empty Plan"
    },
    "expectedIcs": "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//StudyForge//Study Plan//EN\r\nCALSCALE:GREGORIAN\r\nMETHOD:PUBLISH\r\nX-WR-CALNAME:Empty Plan\r\nEND:VCALENDAR\r\n"
  }
];

for (const tc of PYTHON_ICS_PARITY_CASES) {
  test(`buildICalendar byte-for-byte parity with Python: ${tc.name}`, () => {
    const actual = buildICalendar(tc.sessions, tc.options);
    assert.equal(actual, tc.expectedIcs);
  });
}
