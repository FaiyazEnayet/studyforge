import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  CORE_PROBLEM_CATALOG,
  filterProblemCatalog,
  summarizePatternCoverage,
} from "../src/coding_practice/catalog.js";
import { estimateTimeComplexity } from "../src/coding_practice/complexity.js";
import { scheduleNextCodingReview } from "../src/coding_practice/review_planner.js";
import {
  runPracticeTestCases,
  generateEdgeIntArrays,
} from "../src/coding_practice/test_runner.js";
import {
  createHintLadder,
  revealNextHint,
} from "../src/coding_practice/hints.js";
import {
  calibrateBaselineWpm,
  estimateChapterMinutes,
  planChapterReadingSchedule,
} from "../src/reading_tracker/pacing.js";
import { buildCitationGraph } from "../src/reading_tracker/citations.js";
import {
  autoTagAnnotation,
  buildAnnotationDigestQueue,
} from "../src/reading_tracker/annotations.js";
import { rankReadingBacklog } from "../src/reading_tracker/backlog.js";
import {
  stemWord,
  decomposeMorphology,
} from "../src/language_learning/morphology.js";
import {
  frequencyRankToCefr,
  estimateCefrProfile,
} from "../src/language_learning/cefr.js";
import { buildShadowingSessionPlan } from "../src/language_learning/shadowing.js";
import { buildPhraseClozeDrill } from "../src/language_learning/phrase_cloze.js";
import { auditProtocolReadiness } from "../src/lab_research/protocol.js";
import {
  generateGridSearchConfigs,
  generateRandomSearchConfigs,
} from "../src/lab_research/hyperparams.js";
import { buildReproducibilityManifest } from "../src/lab_research/manifest.js";
import {
  validateFigureRegistry,
  searchLabLogs,
} from "../src/lab_research/notebook_log.js";
import { summarizeCourseMaterialBudget } from "../src/budget_resources/materials.js";
import { auditLibraryLoans } from "../src/budget_resources/library_loans.js";
import { rankResourcesByRoi } from "../src/budget_resources/roi.js";
import { estimateChronotype } from "../src/wellness_focus/chronotype.js";
import { buildWellnessReminderSchedule } from "../src/wellness_focus/reminders.js";
import {
  estimateRemainingCaffeineMg,
  recommendLastCaffeineMinute,
} from "../src/wellness_focus/caffeine.js";
import { analyzeSleepDebt } from "../src/wellness_focus/sleep_debt.js";
import {
  parseDelimitedRecords,
  parseJsonlRecords,
  serializeJsonlRecords,
} from "../src/data_pipelines/parsers.js";
import { coerceAndQuarantine } from "../src/data_pipelines/coercion.js";
import {
  runCheckpointedEtl,
  computeBatchHash,
} from "../src/data_pipelines/etl_runner.js";
import { BloomFilter } from "../src/data_pipelines/bloom_filter.js";

describe("coding_practice", () => {
  it("filters catalog, estimates complexity, schedules reviews, runs tests, and tracks hints", () => {
    const meds = filterProblemCatalog(CORE_PROBLEM_CATALOG, { difficulty: "medium" });
    assert.ok(meds.length >= 3);
    const cov = summarizePatternCoverage(CORE_PROBLEM_CATALOG, ["two-sum"]);
    assert.equal(cov.find((r) => r.pattern === "arrays")?.coverageRatio, 1);

    const est = estimateTimeComplexity([
      { inputSize: 100, runtimeMs: 1 },
      { inputSize: 200, runtimeMs: 4 },
      { inputSize: 400, runtimeMs: 16 },
      { inputSize: 800, runtimeMs: 64 },
    ]);
    assert.equal(est.bestClass, "O(n^2)");

    const rev = scheduleNextCodingReview({
      problemId: "two-sum",
      attemptedDay: 10,
      durationMinutes: 12,
      targetMinutes: 15,
      outcome: "clean_independent",
      consecutiveClean: 0,
    });
    assert.equal(rev.nextDueDay, 11);

    const suite = runPracticeTestCases(
      (arr: readonly number[]) => arr.reduce((a, b) => a + b, 0),
      [
        { id: "empty", input: [], expected: 0, isEdgeCase: true },
        { id: "pos", input: [1, 2, 3], expected: 6 },
      ],
    );
    assert.equal(suite.allPassed, true);
    assert.ok(generateEdgeIntArrays(42, 4, 8).length >= 9);

    let ladder = createHintLadder("p1", [
      { tier: 1, label: "observation", text: "Sort first", scorePenalty: 0.2 },
      { tier: 2, label: "data_structure", text: "Use hash map", scorePenalty: 0.3 },
    ]);
    const h1 = revealNextHint(ladder);
    ladder = h1.state;
    assert.equal(h1.revealed?.tier, 1);
    assert.equal(ladder.autonomyScore, 0.8);
  });
});

describe("reading_tracker & language_learning", () => {
  it("calibrates WPM, paces chapters, builds citation graphs, tags annotations, and ranks backlog", () => {
    const wpm = calibrateBaselineWpm([{ wordsRead: 2400, minutesElapsed: 10, genre: "narrative" }]);
    assert.equal(wpm, 240);
    assert.ok(estimateChapterMinutes({ id: "c1", title: "Ch 1", pages: 20, genre: "textbook" }, wpm) > 20);
    const plan = planChapterReadingSchedule(
      [
        { id: "c1", title: "Ch 1", pages: 10, genre: "nonfiction" },
        { id: "c2", title: "Ch 2", pages: 15, genre: "nonfiction" },
      ],
      30,
      wpm,
    );
    assert.equal(plan.length, 2);

    const cg = buildCitationGraph([
      { id: "p1", title: "Base", year: 2020, references: ["ext1"] },
      { id: "p2", title: "Follow-up", year: 2023, references: ["p1"] },
    ]);
    assert.equal(cg.citedByCount.get("p1"), 1);
    assert.deepEqual(cg.danglingReferences, ["ext1"]);

    const tags = autoTagAnnotation("Theorem 1 proves convergence of the algorithm.");
    assert.ok(tags.includes("theorem"));
    assert.ok(tags.includes("method"));
    const digest = buildAnnotationDigestQueue([
      { id: "a1", sourceId: "p1", page: 2, text: "Key lemma", tags, importance: 5, createdAtDay: 1 },
    ]);
    assert.ok(digest.length >= 1);

    const ranked = rankReadingBacklog(
      [
        { id: "b1", title: "Book A", estimatedMinutes: 120, relevance: 5, dueDay: 3, status: "reading" },
        { id: "b2", title: "Book B", estimatedMinutes: 300, relevance: 2, status: "unread" },
      ],
      1,
    );
    assert.equal(ranked[0]?.id, "b1");
  });

  it("stems words, estimates CEFR level, builds shadowing plans, and creates phrase clozes", () => {
    assert.equal(stemWord("running"), "runn");
    const morph = decomposeMorphology("unhappiness");
    assert.equal(morph.prefix, "un");
    assert.equal(morph.suffix, "ness");

    assert.equal(frequencyRankToCefr(200), "A1");
    const cefr = estimateCefrProfile([
      { lemma: "be", frequencyRank: 10, mastered: true },
      { lemma: "have", frequencyRank: 20, mastered: true },
      { lemma: "ubiquitous", frequencyRank: 8000, mastered: false },
    ]);
    assert.equal(cefr.estimatedLevel, "A1");

    const shad = buildShadowingSessionPlan([{ id: "cl1", durationSec: 10 }], 2, 0.5);
    assert.equal(shad.totalDurationSec, 35);

    const cloze = buildPhraseClozeDrill("I look forward to seeing you.", "look forward to");
    assert.ok(cloze && cloze.prompt.includes("____"));
  });
});

describe("lab_research, budget_resources & wellness_focus", () => {
  it("audits protocols, samples hyperparams, hashes manifests, and searches logs", () => {
    const prot = auditProtocolReadiness({
      protocolId: "pr1",
      title: "Ablation",
      hypothesis: "Pruning hurts OOD accuracy",
      primaryMetric: "accuracy",
      status: "preregistered",
      steps: [{ id: "s1", description: "Prep", completed: true }],
    });
    assert.equal(prot.readyToRun, true);
    assert.equal(prot.completionRatio, 1);

    const grid = generateGridSearchConfigs({ lr: [0.01, 0.001], bs: [16, 32] });
    assert.equal(grid.length, 4);
    assert.equal(generateRandomSearchConfigs({ lr: [0.01, 0.001] }, 5, 7).length, 5);

    const m1 = buildReproducibilityManifest({
      runId: "r1",
      gitCommit: "abc123",
      seed: 42,
      datasetHash: "deadbeef",
      config: { b: 2, a: 1 },
      createdAtIso: "2026-09-01T00:00:00Z",
    });
    assert.equal(m1.manifestSha256.length, 64);

    assert.equal(validateFigureRegistry([{ id: "f1", number: 1, title: "T", caption: "C", sourceRunId: "r1" }]).length, 0);
    assert.equal(searchLabLogs([{ id: "l1", dateIso: "2026-09-01", tag: "anomaly", text: "Loss spike" }], "spike", "anomaly").length, 1);
  });

  it("optimizes material budgets, audits library loans, and ranks resource ROI", () => {
    const budget = summarizeCourseMaterialBudget([
      { id: "m1", course: "CS101", title: "CLRS", purchasePrice: 90, libraryAvailable: true, required: true },
      { id: "m2", course: "MATH201", title: "Calc", purchasePrice: 120, rentalPrice: 40, libraryAvailable: false, required: true },
    ]);
    assert.equal(budget.totalRecommendedCost, 40);
    assert.equal(budget.savings, 170);

    const loans = auditLibraryLoans(
      [{ id: "l1", title: "CLRS", dueDayIndex: 5, renewalsLeft: 1, dailyLateFee: 2, returned: false }],
      8,
    );
    assert.equal(loans[0]?.status, "overdue");
    assert.equal(loans[0]?.projectedLateFee, 6);

    const roi = rankResourcesByRoi([
      { id: "r1", label: "Office Hours", costUsd: 0, estimatedHoursSaved: 4, estimatedScoreGainPoints: 5 },
      { id: "r2", label: "Paid Pack", costUsd: 50, estimatedHoursSaved: 1, estimatedScoreGainPoints: 1 },
    ]);
    assert.equal(roi[0]?.id, "r1");
  });

  it("estimates chronotype, schedules wellness reminders, caffeine decay, and sleep debt", () => {
    assert.equal(estimateChronotype(22, 6).type, "early_lark");
    assert.ok(buildWellnessReminderSchedule(90).length >= 5);
    assert.equal(estimateRemainingCaffeineMg([{ consumedMinuteOfDay: 480, milligrams: 100 }], 810, 5.5), 50);
    assert.ok(recommendLastCaffeineMinute(1380) < 1000);
    const debt = analyzeSleepDebt([
      { dayIndex: 0, hoursSlept: 6 },
      { dayIndex: 1, hoursSlept: 6 },
      { dayIndex: 2, hoursSlept: 6 },
    ]);
    assert.equal(debt.status, "elevated_debt");
  });
});

describe("data_pipelines", () => {
  it("parses CSV/JSONL, coerces/quarantines, checkpoints ETL, and deduplicates with BloomFilter", () => {
    const csv = parseDelimitedRecords('name,score\n"Alice, A",95\nBob,88', ",");
    assert.equal(csv.length, 2);
    assert.equal(csv[0]?.name, "Alice, A");

    const jsonl = parseJsonlRecords(serializeJsonlRecords([{ a: 1 }, { a: 2 }]));
    assert.equal(jsonl.records.length, 2);
    assert.equal(jsonl.errors.length, 0);

    const coerced = coerceAndQuarantine(
      [
        { id: "1", score: "92.5", passed: "yes" },
        { id: "bad", score: "NaN", passed: "no" },
      ],
      [
        { field: "id", type: "integer", required: true },
        { field: "score", type: "number", required: true },
        { field: "passed", type: "boolean", required: true },
      ],
    );
    assert.equal(coerced.valid.length, 1);
    assert.equal(coerced.quarantined.length, 1);

    const etl = runCheckpointedEtl([1, 2, 3, 4], 2, (x) => x * 10);
    assert.deepEqual(etl.outputs, [10, 20, 30, 40]);
    assert.equal(etl.checkpoint.batchHashes[0], computeBatchHash([10, 20]));

    const bf = new BloomFilter(512, 3);
    bf.add("event-1");
    assert.equal(bf.mightContain("event-1"), true);
    assert.equal(bf.mightContain("never-added-xyz"), false);
    assert.ok(bf.estimatedFillRatio() > 0);
  });
});
