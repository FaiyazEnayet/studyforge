import assert from "node:assert/strict";
import test from "node:test";

import {
  auditRecurrenceConflicts,
  auditThemeAccessibility,
  bktStatesToMasteryMap,
  convertMinutesBetweenZones,
  createBktState,
  createLoopbackTransportPair,
  customizeTheme,
  diagnoseSchedule,
  estimateAttemptsToMastery,
  evaluateBktSequences,
  expandRecurrenceRule,
  findDstTransitions,
  findMutualStudySlots,
  findOpenWindowsOnDate,
  fitBktParams,
  formatZonedIso,
  getStudyTemplateById,
  initBktFromGraph,
  instantiateStudyTemplate,
  isValidSyncEnvelope,
  isValidTimeZone,
  listTemplatesByCategory,
  OfflineMutationQueue,
  renderCompositeDashboardHtml,
  renderMasteryRadarSvg,
  renderStudyHeatmapSvg,
  replayBktSequence,
  serializeExtendedRRule,
  STUDY_TEMPLATES,
  StudySyncClient,
  summarizeGroupProgress,
  themeToCssVars,
  updateBktState,
  updateCoupledBkt,
  validateStudyTemplate,
  WIDGET_THEMES,
  zonedWallTimeToUtc,
  type CurriculumGraph,
  type ExtendedRecurrenceRule,
} from "../src/index.js";

test("IANA timezone validation, conversion, and DST transition detection", () => {
  assert.equal(isValidTimeZone("America/New_York"), true);
  assert.equal(isValidTimeZone("Invalid/Zone_XYZ"), false);

  const dst2026 = findDstTransitions("America/New_York", 2026);
  assert.equal(dst2026.length, 2);
  assert.equal(dst2026[0]?.kind, "spring_forward");
  assert.equal(dst2026[1]?.kind, "fall_back");

  const utc = zonedWallTimeToUtc(2026, 7, 15, 12, 0, "America/New_York");
  assert.equal(utc.getUTCHours(), 16);
  assert.ok(formatZonedIso(utc, "America/New_York").endsWith("-04:00"));

  const toLondon = convertMinutesBetweenZones(2026, 7, 15, 12 * 60, "America/New_York", "Europe/London");
  assert.equal(toLondon.dayDelta, 0);
  assert.equal(toLondon.minuteOfDay, 17 * 60);
});

test("extended recurrence expansion, EXDATE/RDATE, conflict audit, and open slots", () => {
  const ruleA: ExtendedRecurrenceRule = {
    id: "calc_lec",
    title: "Calculus Lecture",
    topicId: "calc",
    dtstartDate: "2026-09-01",
    startMinute: 9 * 60,
    endMinute: 10 * 60 + 30,
    frequency: "WEEKLY",
    byDay: ["TU", "TH"],
    exDates: ["2026-09-08"],
    rDates: ["2026-09-09"],
  };
  const ruleB: ExtendedRecurrenceRule = {
    id: "study_group",
    title: "Study Group",
    topicId: "calc",
    dtstartDate: "2026-09-03",
    startMinute: 10 * 60,
    endMinute: 11 * 60,
    frequency: "WEEKLY",
    byDay: ["TH"],
  };

  const expanded = expandRecurrenceRule(ruleA, "2026-09-01", "2026-09-14");
  assert.equal(expanded.some((o) => o.dateIso === "2026-09-08"), false);
  assert.equal(expanded.some((o) => o.dateIso === "2026-09-09" && o.isExceptionAddition), true);
  assert.ok(serializeExtendedRRule(ruleA).includes("BYDAY=TU,TH"));

  const audit = auditRecurrenceConflicts([ruleA, ruleB], "2026-09-01", "2026-09-14");
  assert.ok(audit.conflictCount >= 2);
  assert.ok(audit.totalOverlapMinutes >= 60);

  const open = findOpenWindowsOnDate(expanded, "2026-09-01", 8 * 60, 12 * 60, 30);
  assert.equal(open.length, 2);
  assert.equal(open[0]?.durationMinutes, 60);
});

test("BKT state updates, EM coordinate fitting, and graph propagation", () => {
  const init = createBktState("integrals");
  const r1 = updateBktState(init, true);
  assert.ok(r1.state.pKnown > init.pKnown);
  const attempts = estimateAttemptsToMastery(init, 0.9);
  assert.ok(attempts > 0 && attempts < 40);

  const replayed = replayBktSequence("series", [false, true, true, true, true]);
  assert.equal(replayed.trace.length, 5);
  assert.ok(replayed.finalState.pKnown > init.pKnown);

  const seqs = [
    [false, true, true, true, true],
    [false, false, true, true, true],
    [true, true, true, true],
  ];
  const baseEval = evaluateBktSequences(seqs, init.params);
  const fitted = fitBktParams(seqs, init.params, 2);
  assert.ok(fitted.logLoss <= baseEval.logLoss + 1e-6);

  const graph: CurriculumGraph = {
    name: "math_mini",
    nodes: [
      { id: "limits", label: "Limits", domain: "math", estimatedMinutes: 60, difficulty: 0.4, examWeight: 0.3, mastery: 0.5 },
      { id: "deriv", label: "Derivatives", domain: "math", estimatedMinutes: 90, difficulty: 0.6, examWeight: 0.7, mastery: 0.3 },
    ],
    edges: [{ from: "limits", to: "deriv", kind: "prerequisite", weight: 1.0 }],
  };
  const states = initBktFromGraph(graph);
  const coupled = updateCoupledBkt(graph, states, "deriv", true, 0.25);
  assert.deepEqual(coupled.propagatedSkillIds, ["limits"]);
  assert.ok((bktStatesToMasteryMap(coupled.updatedMap).get("limits") ?? 0) > 0.5);
});

test("widget themes, WCAG contrast, SVG heatmap, radar, and composite dashboard", () => {
  for (const theme of Object.values(WIDGET_THEMES)) {
    const audit = auditThemeAccessibility(theme);
    assert.equal(audit.passesAaBody, true, `Theme ${theme.id} should pass AA body contrast`);
  }
  const custom = customizeTheme("slate_dark", { accent: "#38bdf8" });
  assert.ok(themeToCssVars(custom).includes("--sf-accent: #38bdf8;"));

  const blocks = instantiateStudyTemplate(getStudyTemplateById("ml_interview_4wk")!);
  const heatmap = renderStudyHeatmapSvg(blocks, { weeks: 4, theme: custom });
  assert.ok(heatmap.includes("<svg") && !heatmap.includes("NaN"));

  const radar = renderMasteryRadarSvg(
    [
      { label: "Math", value: 0.8, target: 0.9 },
      { label: "CS", value: 0.7, target: 0.85 },
      { label: "Bio", value: 0.6, target: 0.8 },
    ],
    { theme: custom },
  );
  assert.ok(radar.includes("<polygon") && !radar.includes("NaN"));

  const html = renderCompositeDashboardHtml(blocks, { title: "Planner Dashboard", theme: custom });
  assert.ok(html.includes("<!DOCTYPE html>") && html.includes("Weekly Study Intensity"));
});

test("study templates, offline queue backoff, group slots, and WebSocket loopback", () => {
  assert.ok(STUDY_TEMPLATES.length >= 5);
  assert.ok(listTemplatesByCategory("stem").length >= 2);
  for (const tmpl of STUDY_TEMPLATES) {
    const check = validateStudyTemplate(tmpl);
    assert.equal(check.isValid, true);
    const blocks = instantiateStudyTemplate(tmpl);
    const diag = diagnoseSchedule(blocks, { minBreakMinutes: tmpl.minBreakMinutes });
    assert.equal(diag.issues.filter((i) => i.kind === "overlap").length, 0);
  }

  const queue = new OfflineMutationQueue<{ title: string }>({ maxAttempts: 2, baseBackoffMs: 500 });
  queue.enqueue("m1", "block", "b1", "upsert", { title: "v1" }, 0);
  queue.enqueue("m2", "block", "b1", "upsert", { title: "v2" }, 10);
  assert.equal(queue.pendingCount(), 1);
  const ready1 = queue.drainReady(100);
  assert.equal(ready1.length, 1);
  const failed = queue.recordFailure("m2", "timeout", 100);
  assert.equal(failed?.status, "failed");
  const ready2 = queue.drainReady(1000);
  assert.equal(ready2.length, 1);
  const dead = queue.recordFailure("m2", "timeout again", 1000);
  assert.equal(dead?.status, "dead_letter");
  assert.equal(queue.deadLetterItems().length, 1);

  const slots = findMutualStudySlots(
    [
      { memberId: "a", displayName: "A", timeZone: "UTC", targetDailyMinutes: 120, blocks: [{ blockId: "1", topicId: "x", dayIndex: 0, startMinute: 600, endMinute: 660, completed: true }] },
      { memberId: "b", displayName: "B", timeZone: "UTC", targetDailyMinutes: 120, blocks: [{ blockId: "2", topicId: "y", dayIndex: 0, startMinute: 720, endMinute: 780, completed: false }] },
    ],
    0,
    540,
    900,
    45,
  );
  assert.ok(slots.length >= 2);
  const progress = summarizeGroupProgress([
    { memberId: "a", displayName: "A", timeZone: "UTC", targetDailyMinutes: 60, blocks: [{ blockId: "1", topicId: "x", dayIndex: 0, startMinute: 600, endMinute: 660, completed: true }] },
  ], 1);
  assert.equal(progress[0]?.completionRate, 1);

  const [ta, tb] = createLoopbackTransportPair();
  const cA = new StudySyncClient("client-a", ta);
  const cB = new StudySyncClient("client-b", tb);
  cA.connect();
  cB.connect();
  const sampleMsg = { type: "ping" as const, tsMs: 1234 };
  assert.equal(isValidSyncEnvelope(sampleMsg), true);
  cA.publishBlocks([{ blockId: "s1", topicId: "math", dayIndex: 0, startMinute: 540, endMinute: 600 }]);
  assert.equal(cB.getReceivedPatches().length, 1);
  cA.disconnect();
  cB.disconnect();
});
