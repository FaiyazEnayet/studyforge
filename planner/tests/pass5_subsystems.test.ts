import assert from "node:assert/strict";
import test from "node:test";

import {
  clusterProductivityByTimeOfDay,
  computeCronbachAlpha,
  computeIntervalShadowPrices,
  computeScheduleCost,
  createCatSession,
  dominates,
  escapeLatex,
  estimateInterruptionCost,
  estimateThetaEap,
  estimateThetaMle,
  evaluateScoringRules,
  evaluateScheduleObjectives,
  evaluateStudyStreak,
  exportScheduleToLatex,
  formatBibtex,
  formatMarkdownReadingList,
  formatRis,
  generateStudyVault,
  generateWeeklyRetrospective,
  irtFisherInformation,
  irtProbability,
  parseBibtex,
  PlannerEventBus,
  PluginRegistry,
  pruneEpsilonFrontier,
  renderMacroTemplate,
  renderPrintableWorksheetHtml,
  runSimulatedAnnealing,
  runTabuSearch,
  scoreRubric,
  selectNextCatItem,
  simulateHabitStrength,
  solveParetoFrontier,
  solveWeightedIntervalScheduling,
  stepCatSession,
  validateExamBlueprint,
  type IrtItem,
  type ReadingReference,
  type ScheduledBlock,
} from "../src/index.js";

test("Pareto frontier solver, simulated annealing, tabu search, and weighted interval DP", () => {
  assert.equal(
    dominates({ utility: 0.9, fatigue: 0.2, deadlineRisk: 0.0 }, { utility: 0.7, fatigue: 0.4, deadlineRisk: 0.1 }),
    true,
  );

  const candidates = [
    { id: "a", payload: [], objectives: { utility: 0.9, fatigue: 0.4, deadlineRisk: 0.0 } },
    { id: "b", payload: [], objectives: { utility: 0.7, fatigue: 0.15, deadlineRisk: 0.0 } },
    { id: "c", payload: [], objectives: { utility: 0.5, fatigue: 0.5, deadlineRisk: 0.3 } },
  ];
  const pareto = solveParetoFrontier(candidates);
  assert.equal(pareto.frontier.length, 2);
  assert.equal(pareto.dominated.length, 1);
  assert.ok(pareto.kneePoint !== null);
  assert.ok(pareto.hypervolumeApprox > 0);
  assert.ok(pruneEpsilonFrontier(pareto.frontier, 0.05).length >= 1);

  const messy: ScheduledBlock[] = [
    { blockId: "m1", topicId: "math", dayIndex: 0, startMinute: 540, endMinute: 660, deadlineDay: 3 },
    { blockId: "m2", topicId: "cs", dayIndex: 0, startMinute: 560, endMinute: 680, deadlineDay: 3 },
    { blockId: "m3", topicId: "bio", dayIndex: 0, startMinute: 580, endMinute: 700, deadlineDay: 3 },
  ];
  const obj = evaluateScheduleObjectives(messy);
  assert.ok(obj.utility > 0 && obj.deadlineRisk > 0);

  const baseCost = computeScheduleCost(messy);
  const sa = runSimulatedAnnealing(messy, { iterations: 120, seed: 42, maxDayIndex: 3 });
  assert.ok(sa.finalCost <= baseCost);
  const tabu = runTabuSearch(messy, { iterations: 60, seed: 99, maxDayIndex: 3 });
  assert.ok(tabu.finalCost <= baseCost);

  const dpSol = solveWeightedIntervalScheduling(
    [
      { id: "i1", startMinute: 0, endMinute: 60, value: 40 },
      { id: "i2", startMinute: 45, endMinute: 120, value: 100 },
      { id: "i3", startMinute: 70, endMinute: 130, value: 70 },
    ],
    10,
  );
  assert.equal(dpSol.totalValue, 110);
  assert.deepEqual(dpSol.selected.map((s) => s.id), ["i1", "i3"]);
  const prices = computeIntervalShadowPrices(
    [
      { id: "i1", startMinute: 0, endMinute: 60, value: 40 },
      { id: "i2", startMinute: 45, endMinute: 120, value: 100 },
      { id: "i3", startMinute: 70, endMinute: 130, value: 70 },
    ],
    10,
  );
  assert.ok(prices.length === 2);
});

test("IRT 1PL/2PL/3PL estimation, CAT stopping rules, rubric scorer, and Cronbach alpha", () => {
  const bank: IrtItem[] = [
    { id: "q1", topicId: "math", discrimination: 1.2, difficulty: -1.5, guessing: 0.2 },
    { id: "q2", topicId: "math", discrimination: 1.4, difficulty: -0.5, guessing: 0.2 },
    { id: "q3", topicId: "cs", discrimination: 1.5, difficulty: 0.0, guessing: 0.2 },
    { id: "q4", topicId: "cs", discrimination: 1.3, difficulty: 0.8, guessing: 0.2 },
    { id: "q5", topicId: "bio", discrimination: 1.1, difficulty: 1.5, guessing: 0.2 },
  ];

  assert.ok(irtProbability(2, bank[0]!) > irtProbability(-2, bank[0]!));
  assert.ok(irtFisherInformation(0, bank[2]!) > 0);

  const eap = estimateThetaEap([
    { item: bank[0]!, correct: true },
    { item: bank[1]!, correct: true },
    { item: bank[3]!, correct: false },
  ]);
  const mle = estimateThetaMle([
    { item: bank[0]!, correct: true },
    { item: bank[1]!, correct: true },
    { item: bank[3]!, correct: false },
  ]);
  assert.ok(eap.standardError > 0 && eap.standardError < 1);
  assert.ok(Math.abs(mle.theta) <= 4);

  let session = createCatSession(0);
  const cfg = { minItems: 2, maxItems: 4, targetSe: 0.3, topicTargets: { math: 0.4, cs: 0.4, bio: 0.2 } };
  while (!session.stopped) {
    const next = selectNextCatItem(bank, session, cfg);
    if (!next) break;
    session = stepCatSession(session, next, next.difficulty <= 0.2, bank.length, cfg);
  }
  assert.equal(session.stopped, true);
  assert.ok(session.administered.length >= 2 && session.administered.length <= 4);

  const rubric = scoreRubric(
    [
      { id: "rigor", label: "Rigor", weight: 0.6, maxPoints: 10 },
      { id: "clarity", label: "Clarity", weight: 0.4, maxPoints: 10 },
    ],
    { rigor: 9, clarity: 10 },
  );
  assert.equal(rubric.percentage, 94);
  assert.equal(rubric.letterGrade, "A");

  const bp = validateExamBlueprint(["math", "math", "cs"], [
    { topicId: "math", minItems: 2, targetWeight: 0.5 },
    { topicId: "bio", minItems: 1, targetWeight: 0.2 },
  ]);
  assert.equal(bp.isValid, false);
  assert.equal(bp.deficits[0]?.topicId, "bio");

  const alpha = computeCronbachAlpha([
    [1, 1, 1],
    [1, 1, 0],
    [0, 0, 1],
    [0, 0, 0],
  ]);
  assert.ok(alpha > 0.5);
});

test("habit streaks with freezes, strength curve, plugin registry, event bus, and exporters", () => {
  const mins = new Map<number, number>([
    [0, 45],
    [1, 60],
    [3, 50],
    [4, 40],
  ]);
  const streak = evaluateStudyStreak(mins, 4, { minDailyMinutes: 30, freezeTokens: 1 });
  assert.equal(streak.currentStreakDays, 4);
  assert.equal(streak.freezeTokensUsed, 1);

  const curve = simulateHabitStrength([true, true, true, false, true]);
  assert.equal(curve.length, 5);
  assert.ok(curve[2]!.strength > curve[0]!.strength);

  const inter = estimateInterruptionCost(60, 2, 10);
  assert.equal(inter.totalRecoveryMinutes, 20);

  const blocks: ScheduledBlock[] = [
    { blockId: "b1", topicId: "calc", dayIndex: 0, startMinute: 540, endMinute: 600, label: "Calc & Limits", completed: true },
    { blockId: "b2", topicId: "cs", dayIndex: 1, startMinute: 900, endMinute: 990, label: "Graph Algorithms", completed: false },
  ];
  assert.equal(clusterProductivityByTimeOfDay(blocks)[0]?.cluster, "morning");
  const retro = generateWeeklyRetrospective(blocks, 0, 30);
  assert.ok(retro.markdown.includes("# Weekly Retrospective"));

  const reg = new PluginRegistry();
  reg.register({ id: "base", version: "1.0.0", onTransformExport: (s) => `${s}\n% base` });
  reg.register({ id: "ext", version: "1.0.0", dependsOn: ["base"], onTransformExport: (s) => `${s}\n% ext` });
  assert.deepEqual(reg.listOrder(), ["base", "ext"]);
  const transformed = reg.runTransformExport("hello", "tex");
  assert.equal(transformed.errors.length, 0);
  assert.ok(transformed.content.endsWith("% ext"));

  const rules = evaluateScoringRules(blocks, [
    { id: "count", description: "block count", weight: 2, evaluate: (bs) => bs.length },
  ]);
  assert.equal(rules.totalWeightedScore, 4);
  assert.equal(renderMacroTemplate("Total: {{mins | minutes_to_hours}}h ({{name | upper}})", { mins: 120, name: "math" }), "Total: 2.0h (MATH)");

  const bus = new PlannerEventBus(10);
  const seen: string[] = [];
  bus.on("plan.updated", (e) => seen.push(e.type));
  bus.on("*", () => { throw new Error("boom"); });
  bus.emit("plan.updated", { count: 2 });
  assert.equal(seen.length, 1);
  assert.equal(bus.getErrors().length, 1);

  assert.equal(escapeLatex("A & B 100%"), "A \\& B 100\\%");
  const tex = exportScheduleToLatex(blocks, { title: "Fall Plan", term: "2026" });
  assert.ok(tex.includes("\\begin{tabular}") && tex.includes("Calc \\& Limits"));

  const ws = renderPrintableWorksheetHtml(blocks, { title: "Week 1 Worksheet" });
  assert.ok(ws.includes("<!DOCTYPE html>") && ws.includes("Graph Algorithms"));

  const refs: ReadingReference[] = [
    { id: "knuth1997", entryType: "book", title: "The Art of Computer Programming", authors: ["Donald E. Knuth"], year: 1997, venue: "Addison-Wesley" },
  ];
  const bib = formatBibtex(refs);
  const parsed = parseBibtex(bib);
  assert.equal(parsed[0]?.id, "knuth1997");
  assert.ok(formatRis(refs).includes("TY  - BOOK"));
  assert.ok(formatMarkdownReadingList(refs).includes("The Art of Computer Programming"));

  const vault = generateStudyVault(blocks, "My Vault");
  assert.ok(vault.some((f) => f.path === "INDEX.md"));
  assert.ok(vault.some((f) => f.path.startsWith("topics/")));
  assert.ok(vault.some((f) => f.path.startsWith("days/")));
});
