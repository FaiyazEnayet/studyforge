import assert from "node:assert/strict";
import test from "node:test";
import { calibrateCurveParams } from "../src/forgetting/calibration.js";
import {
  defaultCurveParams,
  evaluateRetention,
  halfLifeDays,
  sampleRetentionCurve,
  timeToRecallThreshold,
} from "../src/forgetting/curves.js";
import {
  expandingIntervals,
  leitnerIntervals,
  sm2NextInterval,
  uniformIntervals,
} from "../src/forgetting/intervals.js";
import { projectPlanReadiness } from "../src/forgetting/recall.js";
import {
  initialStabilityFromDifficulty,
  marginalStabilityGain,
  simulateTopicStability,
  updateStabilityAfterReview,
} from "../src/forgetting/stability.js";
import { STUDYFORGE_DEFAULT_SCENARIO } from "../src/presets/studyforge_default.js";
import { scheduleGreedy } from "../src/scheduler/greedy.js";

test("all forgetting curve models are bounded and strictly decreasing", () => {
  for (const model of ["exponential", "power", "ebbinghaus", "double_exponential"] as const) {
    const p = defaultCurveParams(model, 3);
    assert.equal(evaluateRetention(0, p), 1);
    const r1 = evaluateRetention(1, p);
    const r5 = evaluateRetention(5, p);
    const r20 = evaluateRetention(20, p);
    assert.ok(r1 > r5 && r5 > r20 && r20 >= 0);
    assert.ok(halfLifeDays(p) > 0);
    const samples = sampleRetentionCurve(p, 0, 10, 11);
    assert.equal(samples.length, 11);
    assert.ok(timeToRecallThreshold(0.5, p) > 0);
  }
});

test("stability spacing effect rewards distributed practice", () => {
  const s0 = initialStabilityFromDifficulty(3);
  const cram = updateStabilityAfterReview(s0, 0, 25, 3);
  const spaced = updateStabilityAfterReview(s0, 2, 25, 3);
  assert.ok(spaced > cram);

  const sim = simulateTopicStability([0, 2, 6], [25, 25, 25], 3);
  assert.equal(sim.history.length, 3);
  assert.ok(sim.finalStability > s0);
  assert.ok(marginalStabilityGain([0, 2], 5, 25, 3) > 0);
});

test("calibration recovers exponential stability accurately", () => {
  const trueS = 4.5;
  const obs = [0.5, 1, 2, 3, 5, 8, 12].map((d) => ({
    topicId: "t1",
    elapsedDays: d,
    recalled: evaluateRetention(d, { model: "exponential", stabilityDays: trueS }),
  }));
  const fit = calibrateCurveParams(obs, "exponential");
  assert.equal(fit.converged, true);
  assert.ok(Math.abs(fit.stabilityDays - trueS) < 0.05);
  assert.ok(fit.rmse < 0.01);
});

test("interval generators and exam readiness projections", () => {
  assert.ok(expandingIntervals(14, 4).length >= 3);
  assert.deepEqual(uniformIntervals(10, 3), [0, 5, 9]);
  assert.deepEqual(leitnerIntervals(10), [0, 1, 3, 7]);
  const sm = sm2NextInterval(0, 2.5, 0, 4);
  assert.equal(sm.nextIntervalDays, 1);
  assert.equal(sm.nextRepetition, 1);

  const plan = scheduleGreedy(STUDYFORGE_DEFAULT_SCENARIO);
  const readiness = projectPlanReadiness(STUDYFORGE_DEFAULT_SCENARIO.exams, plan.blocks);
  assert.equal(readiness.exams.length, 3);
  assert.ok(readiness.overallWeightedRecall > 0.3);
  assert.equal(readiness.weakestTopics.length, 5);
});
