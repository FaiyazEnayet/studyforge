import assert from "node:assert/strict";
import test from "node:test";
import { analyzeLoadBalance } from "../src/diagnostics/balance.js";
import { auditDeadlines } from "../src/diagnostics/deadlines.js";
import { diffSchedules, formatScheduleDiff } from "../src/diagnostics/diff.js";
import {
  dailyMinuteTotals,
  diagnoseSchedule,
  flaggedBlockIds,
  groupIssuesBySeverity,
} from "../src/diagnostics/diagnostics.js";
import { explainDiagnosticsReport } from "../src/diagnostics/explain.js";
import { analyzeFatigue, recommendedBreakMinutes } from "../src/diagnostics/fatigue.js";
import type { ScheduledBlock } from "../src/core/types.js";

test("diagnoseSchedule rejects invalid inputs and duplicate IDs", () => {
  assert.throws(() =>
    diagnoseSchedule([
      { blockId: "", topicId: "t1", dayIndex: 0, startMinute: 0, endMinute: 30 },
    ]),
  );
  assert.throws(() =>
    diagnoseSchedule([
      { blockId: "b1", topicId: "t1", dayIndex: -1, startMinute: 0, endMinute: 30 },
    ]),
  );
  assert.throws(() =>
    diagnoseSchedule([
      { blockId: "b1", topicId: "t1", dayIndex: 0, startMinute: 60, endMinute: 60 },
    ]),
  );
  assert.throws(() =>
    diagnoseSchedule([
      { blockId: "dup", topicId: "t1", dayIndex: 0, startMinute: 60, endMinute: 90 },
      { blockId: "dup", topicId: "t2", dayIndex: 1, startMinute: 60, endMinute: 90 },
    ]),
  );
  assert.throws(() => diagnoseSchedule([], { maxConsecutiveMinutes: 0 }));
  assert.throws(() => diagnoseSchedule([], { minBreakMinutes: -1 }));
  assert.throws(() => diagnoseSchedule([], { minDeadlineBufferDays: -1 }));
});

test("groupIssuesBySeverity, flaggedBlockIds, and dailyMinuteTotals", () => {
  const blocks: ScheduledBlock[] = [
    { blockId: "b1", topicId: "t1", dayIndex: 0, startMinute: 540, endMinute: 610, deadlineDay: 0 },
    { blockId: "b2", topicId: "t2", dayIndex: 0, startMinute: 600, endMinute: 670, deadlineDay: 5 },
    { blockId: "b3", topicId: "t3", dayIndex: 1, startMinute: 540, endMinute: 590, deadlineDay: 5 },
  ];
  const report = diagnoseSchedule(blocks, { maxConsecutiveMinutes: 120, minBreakMinutes: 15, minDeadlineBufferDays: 1 });
  const { errors, warnings } = groupIssuesBySeverity(report);
  assert.equal(errors.length, 1);
  assert.ok(warnings.length >= 1);
  assert.ok(flaggedBlockIds(report).has("b1"));
  assert.ok(flaggedBlockIds(report).has("b2"));
  assert.equal(dailyMinuteTotals(blocks).get(0), 140);
  assert.equal(dailyMinuteTotals(blocks).get(1), 50);
});

test("fatigue, balance, deadline audit, diff, and explainer analytics", () => {
  const baseline: ScheduledBlock[] = [
    { blockId: "a", topicId: "t1", dayIndex: 0, startMinute: 540, endMinute: 630, difficulty: 4, deadlineDay: 2 },
    { blockId: "b", topicId: "t2", dayIndex: 0, startMinute: 635, endMinute: 725, difficulty: 4, deadlineDay: 1 },
    { blockId: "c", topicId: "t3", dayIndex: 0, startMinute: 1260, endMinute: 1320, difficulty: 3, deadlineDay: 0 },
  ];
  const fatigue = analyzeFatigue(baseline, { maxConsecutiveMinutes: 120, minBreakMinutes: 10 });
  assert.equal(fatigue.days.length, 1);
  assert.ok(fatigue.peakScore > 40);
  assert.ok(recommendedBreakMinutes(120, 4) >= 20);

  const balance = analyzeLoadBalance(baseline, { dailyBudgetMinutes: 120, horizonDays: 3, restDays: [0] });
  assert.deepEqual(balance.restDayViolations, [0]);
  assert.deepEqual(balance.overBudgetDays, [0]);
  assert.ok(balance.balanceScore <= 80);

  const deadlines = auditDeadlines(baseline, 2);
  assert.equal(deadlines.criticalCount, 1);
  assert.equal(deadlines.tightCount, 1);
  assert.equal(deadlines.comfortableCount, 1);

  const candidate: ScheduledBlock[] = [
    { blockId: "a", topicId: "t1", dayIndex: 0, startMinute: 540, endMinute: 600, difficulty: 4, deadlineDay: 2 },
    { blockId: "b", topicId: "t2", dayIndex: 1, startMinute: 540, endMinute: 600, difficulty: 4, deadlineDay: 3 },
    { blockId: "d", topicId: "t4", dayIndex: 2, startMinute: 540, endMinute: 600, difficulty: 2, deadlineDay: 5 },
  ];
  const diff = diffSchedules(baseline, candidate);
  assert.equal(diff.added.length, 1);
  assert.equal(diff.removed.length, 1);
  assert.equal(diff.moved.length, 2);
  assert.equal(diff.resized.length, 2);
  assert.ok(formatScheduleDiff(diff).includes("Added: 1"));

  const explained = explainDiagnosticsReport(diagnoseSchedule(candidate));
  assert.equal(explained.healthGrade, "A");
});
