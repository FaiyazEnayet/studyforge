import assert from "node:assert/strict";
import test from "node:test";
import { FINALS_CRUNCH_SCENARIO } from "../src/presets/finals_crunch.js";
import { STUDYFORGE_DEFAULT_SCENARIO } from "../src/presets/studyforge_default.js";
import { solveWithBacktracking } from "../src/scheduler/backtrack.js";
import { evaluateConstraints, findNextFreeSlot } from "../src/scheduler/constraints.js";
import { scheduleGreedy } from "../src/scheduler/greedy.js";
import { optimizeLocalSearch } from "../src/scheduler/localsearch.js";
import { estimateOptimalityBound } from "../src/scheduler/milp_relax.js";
import { replanSchedule } from "../src/scheduler/replan.js";

test("greedy scheduler builds clean feasible schedules for presets", () => {
  const plan = scheduleGreedy(STUDYFORGE_DEFAULT_SCENARIO);
  assert.equal(plan.feasible, true);
  assert.equal(plan.diagnostics.issues.filter((i) => i.severity === "error").length, 0);
  assert.ok(plan.blocks.length > 20);

  const check = evaluateConstraints(STUDYFORGE_DEFAULT_SCENARIO, plan.blocks);
  assert.equal(check.feasible, true);
});

test("greedy respects busy windows in finals crunch scenario", () => {
  const plan = scheduleGreedy(FINALS_CRUNCH_SCENARIO);
  assert.equal(plan.feasible, true);
  const check = evaluateConstraints(FINALS_CRUNCH_SCENARIO, plan.blocks);
  assert.equal(check.feasible, true);
});

test("local search never degrades objective score", () => {
  const base = scheduleGreedy(STUDYFORGE_DEFAULT_SCENARIO);
  const improved = optimizeLocalSearch(STUDYFORGE_DEFAULT_SCENARIO, base.blocks, {
    seed: 7,
    localSearchIterations: 80,
  });
  assert.equal(improved.feasible, true);
  assert.ok(improved.objectiveScore >= base.objectiveScore - 1e-9);
});

test("findNextFreeSlot skips busy windows and honors breaks", () => {
  const slot = findNextFreeSlot(
    0,
    30,
    540,
    700,
    [{ blockId: "b1", topicId: "t1", dayIndex: 0, startMinute: 540, endMinute: 570 }],
    [{ id: "w1", dayIndex: 0, startMinute: 570, endMinute: 630, label: "Lecture" }],
    10,
  );
  assert.deepEqual(slot, { startMinute: 630, endMinute: 660 });
});

test("backtracking solver finds feasible exact assignment", () => {
  const exam = STUDYFORGE_DEFAULT_SCENARIO.exams[0]!;
  const res = solveWithBacktracking({
    sessions: exam.topics.map((topic, i) => ({
      sessionId: `bt-${i}`,
      topic,
      durationMinutes: 30,
    })),
    horizonDays: 7,
    restDays: [2, 5],
    busyWindows: [],
    dailyBudgetMinutes: 60,
    dayStartMinute: 540,
    dayEndMinute: 720,
    minBreakMinutes: 10,
  });
  assert.equal(res.feasible, true);
  assert.equal(res.blocks.length, exam.topics.length);
  assert.equal(res.timedOut, false);
});

test("adaptive replanner reschedules missed blocks cleanly", () => {
  const base = scheduleGreedy(STUDYFORGE_DEFAULT_SCENARIO);
  const missedIds = base.blocks.slice(0, 2).map((b) => b.blockId);
  const withCompleted = base.blocks.map((b) =>
    b.dayIndex < 2 && !missedIds.includes(b.blockId) ? { ...b, completed: true } : b,
  );
  const expanded = { ...STUDYFORGE_DEFAULT_SCENARIO, dailyBudgetMinutes: 150 };
  const replanned = replanSchedule(expanded, withCompleted, {
    currentDay: 2,
    missedBlockIds: missedIds,
  });
  assert.equal(replanned.unplacedIds.length, 0);
  assert.equal(replanned.rescheduledIds.length, missedIds.length);
});

test("Lagrangian continuous relaxation bound dominates discrete recall", () => {
  const plan = scheduleGreedy(STUDYFORGE_DEFAULT_SCENARIO);
  const bound = estimateOptimalityBound(STUDYFORGE_DEFAULT_SCENARIO, plan.blocks);
  assert.ok(bound.upperBoundWeightedRecall >= bound.achievedWeightedRecall);
  assert.ok(bound.totalBudgetMinutes > 0);
  assert.equal(bound.allocations.length, 15);
});
