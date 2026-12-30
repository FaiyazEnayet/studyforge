import assert from "node:assert/strict";
import test from "node:test";

import {
  analyzeCriticalPath,
  analyzeInterleaving,
  applyScheduleDeltas,
  collectDependents,
  collectPrerequisites,
  compactTombstones,
  compareStudyPlans,
  compareVectorClocks,
  computeGoalBurnDown,
  computeMasteryRipple,
  computeStudyPath,
  createLwwMap,
  detectDailyLoadAnomalies,
  diffScheduleDeltas,
  evaluateReadiness,
  filterBlocksByQuery,
  findStronglyConnectedComponents,
  groupBlocksByField,
  incrementVectorClock,
  lwwDelete,
  lwwMerge,
  lwwSet,
  lwwValues,
  mergeSchedulesThreeWay,
  mergeVectorClocks,
  PRESET_QUERIES,
  runMonteCarloExamSim,
  runSensitivitySweep,
  scoreStudyHabits,
  shortestDependencyChain,
  simulateBurnoutDynamics,
  simulateCrashSavings,
  summarizeByDomain,
  topologicalSort,
  trailingMovingAverage,
  validateGraphIntegrity,
  type CurriculumGraph,
  type ScheduledBlock,
  type SimTopicSpec,
} from "../src/index.js";

const SAMPLE_GRAPH: CurriculumGraph = {
  name: "cs_core",
  nodes: [
    { id: "algebra", label: "Linear Algebra", domain: "math", estimatedMinutes: 120, difficulty: 0.5, examWeight: 0.2, mastery: 0.9 },
    { id: "calc", label: "Calculus", domain: "math", estimatedMinutes: 150, difficulty: 0.6, examWeight: 0.2, mastery: 0.6 },
    { id: "prob", label: "Probability", domain: "math", estimatedMinutes: 120, difficulty: 0.65, examWeight: 0.25, mastery: 0.3 },
    { id: "ml", label: "Machine Learning", domain: "cs", estimatedMinutes: 180, difficulty: 0.85, examWeight: 0.35, mastery: 0.1 },
    { id: "ethics", label: "AI Ethics", domain: "policy", estimatedMinutes: 60, difficulty: 0.3, examWeight: 0.1, mastery: 0.0 },
  ],
  edges: [
    { from: "algebra", to: "prob", kind: "prerequisite", weight: 1.0, minMastery: 0.7 },
    { from: "calc", to: "prob", kind: "prerequisite", weight: 1.0, minMastery: 0.7 },
    { from: "prob", to: "ml", kind: "prerequisite", weight: 1.0, minMastery: 0.7 },
    { from: "algebra", to: "ml", kind: "prerequisite", weight: 0.8, minMastery: 0.7 },
    { from: "ml", to: "ethics", kind: "recommended", weight: 0.5 },
  ],
};

test("curriculum graph integrity, topology, SCC, critical path, readiness, and paths", () => {
  const integrity = validateGraphIntegrity(SAMPLE_GRAPH);
  assert.equal(integrity.isValid, true);
  assert.deepEqual([...integrity.rootNodeIds].sort(), ["algebra", "calc", "ethics"]);

  const topo = topologicalSort(SAMPLE_GRAPH);
  assert.equal(topo.isAcyclic, true);
  assert.equal(topo.order.length, 5);
  assert.ok(topo.order.indexOf("calc") < topo.order.indexOf("prob"));
  assert.ok(topo.order.indexOf("prob") < topo.order.indexOf("ml"));

  const sccs = findStronglyConnectedComponents(SAMPLE_GRAPH);
  assert.equal(sccs.every((c) => !c.isCyclic), true);

  assert.deepEqual(collectPrerequisites(SAMPLE_GRAPH, "ml"), ["algebra", "calc", "prob"]);
  assert.deepEqual(collectDependents(SAMPLE_GRAPH, "calc"), ["ml", "prob"]);

  const cpm = analyzeCriticalPath(SAMPLE_GRAPH);
  assert.equal(cpm.totalDurationMinutes, 450);
  assert.deepEqual(cpm.criticalPathIds, ["calc", "prob", "ml"]);

  const crash = simulateCrashSavings(SAMPLE_GRAPH, ["ml"], 0.5);
  assert.equal(crash.savedMinutes, 90);

  const readiness = evaluateReadiness(SAMPLE_GRAPH);
  assert.equal(readiness.masteredCount, 1);
  assert.equal(readiness.statuses.get("ml")?.isUnlocked, false);
  assert.equal(readiness.statuses.get("calc")?.isUnlocked, true);

  const ripple = computeMasteryRipple(SAMPLE_GRAPH, "calc", 0.5, 0.5);
  assert.ok((ripple.get("prob") ?? 0) > 0);

  const path = computeStudyPath(SAMPLE_GRAPH, "ml");
  assert.deepEqual(path.skippedMasteredIds, ["algebra"]);
  assert.deepEqual(path.pathIds, ["calc", "prob", "ml"]);

  const chain = shortestDependencyChain(SAMPLE_GRAPH, "calc", "ml");
  assert.deepEqual(chain, ["calc", "prob", "ml"]);

  const domains = summarizeByDomain(SAMPLE_GRAPH);
  assert.equal(domains[0]?.domain, "math");
});

test("Monte Carlo simulator, burnout dynamics, and A/B comparator", () => {
  const topics: SimTopicSpec[] = [
    { topicId: "math", examWeight: 0.5, difficulty: 0.6, baseMastery: 0.2, targetHours: 4 },
    { topicId: "cs", examWeight: 0.5, difficulty: 0.7, baseMastery: 0.2, targetHours: 4 },
  ];

  const spaced: ScheduledBlock[] = [
    { blockId: "s1", topicId: "math", dayIndex: 0, startMinute: 540, endMinute: 660, kind: "study" },
    { blockId: "s2", topicId: "cs", dayIndex: 1, startMinute: 540, endMinute: 660, kind: "study" },
    { blockId: "s3", topicId: "math", dayIndex: 3, startMinute: 540, endMinute: 660, kind: "practice" },
    { blockId: "s4", topicId: "cs", dayIndex: 4, startMinute: 540, endMinute: 660, kind: "mock_exam" },
  ];

  const crammed: ScheduledBlock[] = [
    { blockId: "c1", topicId: "math", dayIndex: 5, startMinute: 540, endMinute: 780, kind: "study" },
    { blockId: "c2", topicId: "cs", dayIndex: 5, startMinute: 1200, endMinute: 1410, kind: "study" },
  ];

  const mc = runMonteCarloExamSim(topics, spaced, { examDay: 5, trials: 200, seed: 123 });
  assert.equal(mc.trials, 200);
  assert.ok(mc.meanScore > 0 && mc.meanScore <= 1);
  assert.equal(mc.histogram.length, 10);

  const burnout = simulateBurnoutDynamics(crammed, { horizonDays: 6 });
  assert.ok(burnout.peakFatigue > 0);
  assert.equal(burnout.dailyStates.length, 6);

  const comparison = compareStudyPlans("Spaced", spaced, "Crammed", crammed, topics, 5, 77);
  assert.equal(comparison.variantA.label, "Spaced");
  assert.equal(comparison.variantB.label, "Crammed");

  const sweep = runSensitivitySweep(topics, spaced, 5);
  assert.equal(sweep.length, 4);
});

test("vector clocks, LWW CRDT convergence, three-way merge, and delta ops", () => {
  const vcA = incrementVectorClock({}, "device-a");
  const vcB = incrementVectorClock({}, "device-b");
  assert.equal(compareVectorClocks(vcA, vcB), "concurrent");
  const mergedVc = mergeVectorClocks(vcA, vcB);
  assert.equal(compareVectorClocks(vcA, mergedVc), "before");
  assert.equal(compareVectorClocks(mergedVc, mergedVc), "equal");

  let repA = createLwwMap<string>("a");
  let repB = createLwwMap<string>("b");
  repA = lwwSet(repA, "k1", "alpha");
  repB = lwwSet(repB, "k2", "beta");
  repB = lwwSet(repB, "k1", "alpha-b");
  repA = lwwDelete(repA, "k3");

  const mAB = lwwMerge(repA, repB);
  const mBA = lwwMerge(repB, repA);
  assert.deepEqual(lwwValues(mAB), lwwValues(mBA));
  assert.equal(compactTombstones(lwwDelete(mAB, "k2"), 10).entries.k2, undefined);

  const base: ScheduledBlock[] = [
    { blockId: "b1", topicId: "math", dayIndex: 0, startMinute: 540, endMinute: 600 },
  ];
  const left: ScheduledBlock[] = [
    { blockId: "b1", topicId: "math", dayIndex: 0, startMinute: 540, endMinute: 630 },
    { blockId: "b2", topicId: "cs", dayIndex: 1, startMinute: 540, endMinute: 600 },
  ];
  const right: ScheduledBlock[] = [
    { blockId: "b1", topicId: "math", dayIndex: 0, startMinute: 540, endMinute: 600 },
    { blockId: "b3", topicId: "bio", dayIndex: 2, startMinute: 600, endMinute: 660 },
  ];

  const merged = mergeSchedulesThreeWay(base, left, right);
  assert.equal(merged.conflicts.length, 0);
  assert.equal(merged.merged.length, 3);

  const deltas = diffScheduleDeltas(base, merged.merged);
  const replayed = applyScheduleDeltas(base, deltas);
  assert.deepEqual(replayed, merged.merged);
});

test("query DSL filtering, grouping, and study habit analytics", () => {
  const blocks: ScheduledBlock[] = [
    { blockId: "b1", topicId: "calc", dayIndex: 0, startMinute: 540, endMinute: 600, difficulty: 0.8, kind: "study", completed: true },
    { blockId: "b2", topicId: "ml", dayIndex: 0, startMinute: 630, endMinute: 720, difficulty: 0.9, kind: "practice", completed: false },
    { blockId: "b3", topicId: "calc", dayIndex: 1, startMinute: 540, endMinute: 600, difficulty: 0.5, kind: "review", completed: true },
    { blockId: "b4", topicId: "bio", dayIndex: 2, startMinute: 1200, endMinute: 1320, difficulty: 0.4, kind: "mock_exam", completed: false },
  ];

  const filtered = filterBlocksByQuery(blocks, PRESET_QUERIES.upcoming_high_difficulty!);
  assert.deepEqual(filtered.map((b) => b.blockId), ["b2"]);

  const morning = filterBlocksByQuery(blocks, "start >= 08:00 AND start < 12:00");
  assert.equal(morning.length, 3);

  const groups = groupBlocksByField(blocks, "topic");
  assert.equal(groups.length, 3);

  const inter = analyzeInterleaving(blocks);
  assert.equal(inter.topicSwitches, 1);

  const burnDown = computeGoalBurnDown(blocks, 240, 3);
  assert.equal(burnDown.length, 3);
  assert.equal(burnDown[1]?.completedMinutesCumulative, 120);

  const ma = trailingMovingAverage([60, 90, 120], 2);
  assert.deepEqual(ma, [60, 75, 105]);

  const anomalies = detectDailyLoadAnomalies(
    [
      { blockId: "a1", topicId: "x", dayIndex: 0, startMinute: 0, endMinute: 60 },
      { blockId: "a2", topicId: "x", dayIndex: 1, startMinute: 0, endMinute: 60 },
      { blockId: "a3", topicId: "x", dayIndex: 2, startMinute: 0, endMinute: 60 },
      { blockId: "a4", topicId: "x", dayIndex: 3, startMinute: 0, endMinute: 60 },
      { blockId: "a5", topicId: "x", dayIndex: 4, startMinute: 0, endMinute: 480 },
    ],
    1.5,
  );
  assert.equal(anomalies.length, 1);
  assert.equal(anomalies[0]?.dayIndex, 4);

  const scorecard = scoreStudyHabits(blocks);
  assert.ok(scorecard.overallScore >= 0 && scorecard.overallScore <= 100);
});
