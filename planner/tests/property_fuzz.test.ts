import assert from "node:assert/strict";
import test from "node:test";
import { SeededRng } from "../src/core/prng.js";
import type { ScheduledBlock } from "../src/core/types.js";
import { diagnoseSchedule } from "../src/diagnostics/diagnostics.js";
import { buildICalendar } from "../src/icalendar/export.js";
import { allLinesWithinOctetLimit } from "../src/icalendar/fold.js";
import { validateICalendarText } from "../src/icalendar/validator.js";
import { PRESET_SCENARIOS } from "../src/presets/index.js";
import { scheduleGreedy } from "../src/scheduler/greedy.js";
import { reviewCardFsrs } from "../src/srs/fsrs.js";
import { createSrsCard } from "../src/srs/deck.js";

test("property: diagnoseSchedule is permutation-invariant across 100 random schedules", () => {
  const rng = new SeededRng(20261229);
  for (let trial = 0; trial < 100; trial += 1) {
    const count = rng.nextInt(0, 14);
    const blocks: ScheduledBlock[] = [];
    for (let i = 0; i < count; i += 1) {
      const start = rng.nextInt(0, 1320);
      const dur = rng.nextInt(10, 90);
      blocks.push({
        blockId: `blk-${trial}-${i}`,
        topicId: `t-${rng.nextInt(1, 5)}`,
        dayIndex: rng.nextInt(0, 4),
        startMinute: start,
        endMinute: start + dur,
        deadlineDay: rng.chance(0.7) ? rng.nextInt(0, 6) : null,
      });
    }
    const repA = diagnoseSchedule(blocks);
    const repB = diagnoseSchedule(rng.shuffle(blocks));
    assert.deepEqual(repA, repB);
    assert.ok(repA.dailyLoadCv >= 0);
    assert.equal(repA.isClean, repA.issues.length === 0);
  }
});

test("property: all built-in presets produce clean valid iCalendar exports", () => {
  for (const preset of PRESET_SCENARIOS) {
    const plan = scheduleGreedy(preset);
    assert.equal(plan.feasible, true);
    const sessions = plan.blocks.slice(0, 12).map((b) => ({
      day: b.dayIndex,
      topic: b.label ?? b.topicId,
      minutes: b.endMinute - b.startMinute,
      exams: b.examId ? [b.examId] : [],
    }));
    const ics = buildICalendar(sessions, {
      day0: "2026-10-01",
      startTime: "08:00",
      breakMinutes: 5,
      dtstamp: "2026-10-01T00:00:00Z",
      calendarName: preset.title,
    });
    assert.equal(allLinesWithinOctetLimit(ics), true);
    assert.equal(validateICalendarText(ics).valid, true);
  }
});

test("property: FSRS stability and intervals remain finite across 60 random review sequences", () => {
  const rng = new SeededRng(4242);
  for (let i = 0; i < 60; i += 1) {
    let card = createSrsCard({
      id: `p-${i}`,
      deckId: "d",
      topicId: "t",
      front: "Q",
      back: "A",
    });
    let day = 0;
    for (let step = 0; step < 12; step += 1) {
      const rating = rng.nextInt(1, 4) as 1 | 2 | 3 | 4;
      const res = reviewCardFsrs(card, rating, day);
      assert.ok(Number.isFinite(res.card.fsrs.stabilityDays));
      assert.ok(res.card.fsrs.difficulty >= 1 && res.card.fsrs.difficulty <= 10);
      assert.ok(res.intervalDays >= 0);
      card = res.card;
      day = card.dueDay;
    }
  }
});
