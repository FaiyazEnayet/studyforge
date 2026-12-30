import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildTfIdfCorpus,
  recommendSimilarConcepts,
  findNearDuplicateNotes,
} from "../src/ai_study/similarity.js";
import {
  computeFleschKincaidGrade,
  estimateQuestionDifficulty,
} from "../src/ai_study/difficulty.js";
import { generateStudyGuideOutline } from "../src/ai_study/outliner.js";
import { analyzeDistractorQuality } from "../src/ai_study/distractors.js";
import { buildSpacedPromptSchedule } from "../src/ai_study/prompts.js";
import {
  auditWcagContrast,
  auditFocusOrder,
} from "../src/accessibility/wcag_audit.js";
import {
  TYPOGRAPHY_PRESETS,
  renderTypographyCssVariables,
} from "../src/accessibility/typography.js";
import {
  moveRovingFocus,
  computeRovingTabIndices,
} from "../src/accessibility/roving_tabindex.js";
import { LiveRegionAnnouncer } from "../src/accessibility/live_region.js";
import {
  buildMotionPolicy,
  resolveTransitionDurationMs,
  buildTransitionCss,
} from "../src/accessibility/motion.js";
import { TransactionalKvStore } from "../src/offline_db/kv_store.js";
import {
  SecondaryHashIndex,
  SortedRangeIndex,
} from "../src/offline_db/indexes.js";
import { planCompoundQuery } from "../src/offline_db/query_planner.js";
import { MvccStore } from "../src/offline_db/mvcc.js";
import {
  isInQuietHours,
  computeDeferralMinutes,
} from "../src/notifications/quiet_hours.js";
import {
  deduplicateNotifications,
  buildNotificationDigest,
} from "../src/notifications/digest.js";
import { routeNotification } from "../src/notifications/router.js";
import {
  buildEscalationLadder,
  EscalationAuditLog,
} from "../src/notifications/escalation.js";
import { FocusedTimeLedger } from "../src/billing_time/ledger.js";
import {
  evaluateWeeklyBudget,
  projectGrantHours,
} from "../src/billing_time/budgets.js";
import { applyTimeRounding } from "../src/billing_time/rounding.js";
import {
  formatTimeLedgerCsv,
  formatInvoiceMarkdown,
} from "../src/billing_time/exporters.js";
import {
  computeKruskalMst,
  computePrimMst,
} from "../src/graph_adv/mst.js";
import { computeEdmondsKarpMaxFlow } from "../src/graph_adv/max_flow.js";
import { detectCommunitiesLabelPropagation } from "../src/graph_adv/communities.js";
import { computePageRank } from "../src/graph_adv/pagerank.js";
import {
  mannWhitneyUTest,
  wilcoxonSignedRankTest,
} from "../src/stats_adv/nonparametric.js";
import {
  chiSquaredGoodnessOfFit,
  chiSquaredIndependence,
} from "../src/stats_adv/chi_squared.js";
import {
  adjustBenjaminiHochberg,
  adjustHolmBonferroni,
  adjustBonferroni,
} from "../src/stats_adv/multiple_testing.js";
import {
  runPermutationMeanTest,
  bootstrapMeanConfidenceInterval,
} from "../src/stats_adv/resampling.js";

describe("ai_study", () => {
  it("computes TF-IDF similarity, duplicates, difficulty, outline, distractors, and prompts", () => {
    const docs = [
      { id: "d1", title: "Dijkstra", text: "shortest path weighted graph greedy priority queue" },
      { id: "d2", title: "Bellman-Ford", text: "shortest path weighted graph negative edges" },
      { id: "d3", title: "Cell Biology", text: "mitochondria ribosome ATP membrane cytoplasm" },
    ];
    const corpus = buildTfIdfCorpus(docs);
    assert.equal(corpus.docIds.length, 3);
    const recs = recommendSimilarConcepts(docs, "d1", 1);
    assert.equal(recs[0]?.docId, "d2");
    assert.equal(findNearDuplicateNotes(docs, 0.99).length, 0);

    assert.ok(computeFleschKincaidGrade("This is a simple test sentence.") >= 0);
    const diff = estimateQuestionDifficulty({
      prompt: "Prove that Dijkstra computes shortest paths with non-negative weights.",
      expectedSteps: 4,
      bloomRank: 5,
      prerequisiteCount: 2,
    });
    assert.ok(diff.score > 0.4);

    const outline = generateStudyGuideOutline(
      "# Graphs\nGraphs model pairwise relations.\n## Shortest Paths\nDijkstra solves non-negative weighted shortest paths.",
    );
    assert.equal(outline.title, "Graphs");
    assert.ok(outline.sections.length >= 2);

    const dq = analyzeDistractorQuality({
      question: "Which algorithm finds shortest paths in weighted graphs with non-negative edges?",
      correctOption: "Dijkstra algorithm",
      distractors: ["Always DFS", "Bubble sort", "Merge sort"],
    });
    assert.ok(dq.issues.some((i) => i.code === "ABSOLUTE_TERM"));

    const prompts = buildSpacedPromptSchedule("BFS", 0.3, 0);
    assert.equal(prompts.length, 5);
  });
});

describe("accessibility", () => {
  it("audits WCAG contrast, focus order, typography CSS, roving tabindex, live regions, and motion", () => {
    const bw = auditWcagContrast("#000000", "#FFFFFF");
    assert.equal(bw.ratio, 21);
    assert.equal(bw.aaaNormal, true);

    const issues = auditFocusOrder([
      { id: "b1", role: "button", tabIndex: 2, accessibleName: "", orderIndex: 0 },
    ]);
    assert.ok(issues.some((i) => i.code === "POSITIVE_TABINDEX"));
    assert.ok(issues.some((i) => i.code === "MISSING_LABEL"));

    const css = renderTypographyCssVariables(TYPOGRAPHY_PRESETS.dyslexia_friendly);
    assert.ok(css.includes("--sf-line-height"));

    const moved = moveRovingFocus(
      { itemCount: 4, activeIndex: 3, columns: 2, wrap: true },
      "ArrowRight",
    );
    assert.equal(moved.activeIndex, 0);
    assert.deepEqual(computeRovingTabIndices(moved), [0, -1, -1, -1]);

    const ann = new LiveRegionAnnouncer(1000);
    assert.ok(ann.announce("Saved", "polite", 0));
    assert.equal(ann.announce("Saved", "polite", 500), null);
    assert.ok(ann.announce("Error!", "assertive", 600));
    assert.equal(ann.flushNext()?.politeness, "assertive");

    const rm = buildMotionPolicy(true);
    assert.equal(resolveTransitionDurationMs(250, rm), 0);
    assert.equal(buildTransitionCss("opacity", 200, rm), "none");
  });
});

describe("offline_db", () => {
  it("handles transactions, TTL, indexes, query planning, and MVCC snapshots", () => {
    const kv = new TransactionalKvStore<string>();
    kv.put("ns", "k1", "v1", { ttlMs: 1000, nowMs: 0 });
    assert.equal(kv.get("ns", "k1", 500), "v1");
    assert.equal(kv.get("ns", "k1", 1500), undefined);

    assert.throws(() => {
      kv.runTransaction((tx) => {
        tx.put("ns", "k2", "temp");
        throw new Error("boom");
      });
    });
    assert.equal(kv.get("ns", "k2"), undefined);

    const hash = new SecondaryHashIndex();
    hash.add("CS101", "doc1");
    hash.add("CS101", "doc2");
    assert.deepEqual(hash.lookup("CS101"), ["doc1", "doc2"]);

    const range = new SortedRangeIndex();
    range.add(10, "a");
    range.add(20, "b");
    range.add(30, "c");
    assert.deepEqual(range.range(15, 30), ["b", "c"]);

    const plan = planCompoundQuery(
      1000,
      [{ field: "course", op: "eq", value: "CS101" }],
      [{ field: "course", kind: "hash", cardinality: 50 }],
    );
    assert.equal(plan.strategy, "hash_scan");

    const mvcc = new MvccStore<number>();
    const w1 = mvcc.write("x", 10);
    const snap = mvcc.beginSnapshot();
    mvcc.write("x", 20);
    assert.equal(mvcc.read("x", snap), 10);
    assert.equal(mvcc.write("x", 30, snap).conflict, true);
    assert.ok(mvcc.compact(w1.commitTs) >= 0);
    assert.equal(mvcc.exportSnapshotJson(snap), '{"x":10}');
  });
});

describe("notifications & billing_time", () => {
  it("schedules quiet hours, deduplicates digests, routes channels, and logs escalations", () => {
    const rule = { enabled: true, startMinute: 1320, endMinute: 420, allowCriticalBypass: true };
    assert.equal(isInQuietHours(rule, 1380, 1, false), true);
    assert.equal(isInQuietHours(rule, 1380, 1, true), false);
    assert.ok(computeDeferralMinutes(rule, 1380, 1, false) > 0);

    const items = [
      { id: "n1", dedupeKey: "k", course: "CS101", severity: "info" as const, title: "A", createdAtMs: 1000 },
      { id: "n2", dedupeKey: "k", course: "CS101", severity: "warning" as const, title: "A", createdAtMs: 2000 },
    ];
    assert.equal(deduplicateNotifications(items, 5000).length, 1);
    assert.equal(buildNotificationDigest(items)[0]?.highestSeverity, "warning");

    const decision = routeNotification(
      items[0]!,
      { enabledChannels: ["in_app", "push", "email"], emailThreshold: "warning", pushThreshold: "info", smsThreshold: "critical" },
      rule,
      1380,
      1,
    );
    assert.equal(decision.deferredByQuietHours, true);
    assert.equal(decision.channels.includes("push"), false);

    const ladder = buildEscalationLadder(1000, 3);
    assert.equal(ladder.length, 3);
    const log = new EscalationAuditLog();
    log.record({ notificationId: "n1", attempt: 1, channel: "in_app", status: "acknowledged", timestampMs: 10 });
    assert.equal(log.wasAcknowledged("n1"), true);
  });

  it("tracks time ledger, budgets, rounding, and CSV/Markdown exports", () => {
    const ledger = new FocusedTimeLedger();
    ledger.record({
      id: "t1",
      dateIso: "2026-09-01",
      project: "Research",
      category: "coding",
      minutes: 90,
      billable: true,
      hourlyRate: 40,
    });
    const sums = ledger.summarizeByProject();
    assert.equal(sums[0]?.totalAmount, 60);
    assert.equal(evaluateWeeklyBudget({ id: "b1", label: "Lab", maxHoursPerWeek: 10, warningThresholdRatio: 0.8 }, 510).status, "warning");
    assert.equal(projectGrantHours(100, 40, 6, 10).onTrack, true);
    assert.equal(applyTimeRounding(32, "ceil_15").roundedMinutes, 45);
    assert.ok(formatTimeLedgerCsv(ledger.getEntries()).includes("Research"));
    assert.ok(formatInvoiceMarkdown("Invoice", sums).includes("60.00"));
  });
});

describe("graph_adv & stats_adv", () => {
  it("computes MST, max-flow, communities, and PageRank", () => {
    const nodes = ["a", "b", "c", "d"];
    const edges = [
      { u: "a", v: "b", weight: 1 },
      { u: "b", v: "c", weight: 2 },
      { u: "c", v: "d", weight: 3 },
      { u: "a", v: "d", weight: 10 },
    ];
    const kruskal = computeKruskalMst(nodes, edges);
    const prim = computePrimMst(nodes, edges);
    assert.equal(kruskal.totalWeight, 6);
    assert.equal(prim.totalWeight, 6);

    const flow = computeEdmondsKarpMaxFlow(
      [
        { from: "s", to: "a", capacity: 10 },
        { from: "a", to: "t", capacity: 6 },
        { from: "s", to: "b", capacity: 5 },
        { from: "b", to: "t", capacity: 5 },
      ],
      "s",
      "t",
    );
    assert.equal(flow.maxFlow, 11);

    const comm = detectCommunitiesLabelPropagation(
      ["a", "b", "c", "d"],
      [["a", "b"], ["c", "d"]],
    );
    assert.equal(comm.communities.length, 2);

    const pr = computePageRank(["a", "b", "c"], [["a", "b"], ["b", "c"], ["c", "a"]]);
    assert.equal(pr.converged, true);
    assert.ok(Math.abs((pr.scores.get("a") ?? 0) - 1 / 3) < 0.01);
  });

  it("computes non-parametric tests, chi-squared, FDR, permutation, and bootstrap CI", () => {
    const mw = mannWhitneyUTest([1, 2, 3, 4], [10, 11, 12, 13]);
    assert.equal(mw.significantAt05, true);

    const wx = wilcoxonSignedRankTest([1, 2, 3, 4, 5, 6], [4, 5, 6, 7, 8, 9]);
    assert.equal(wx.significantAt05, true);

    const gof = chiSquaredGoodnessOfFit([50, 50], [50, 50]);
    assert.equal(gof.statistic, 0);

    const ind = chiSquaredIndependence([
      [30, 10],
      [10, 30],
    ]);
    assert.equal(ind.significantAt05, true);
    assert.ok((ind.cramersV ?? 0) > 0.4);

    const bh = adjustBenjaminiHochberg([0.001, 0.02, 0.5]);
    assert.equal(bh[0]?.reject, true);
    assert.equal(adjustHolmBonferroni([0.001, 0.02, 0.5]).length, 3);
    assert.equal(adjustBonferroni([0.001, 0.02, 0.5])[2]?.reject, false);

    const perm = runPermutationMeanTest([1, 2, 3, 4], [10, 11, 12, 13], 300, 7);
    assert.ok(perm.pValueTwoSided < 0.05);

    const ci = bootstrapMeanConfidenceInterval([10, 12, 14, 16, 18], { iterations: 400, seed: 9 });
    assert.ok(ci.lower <= ci.estimate && ci.estimate <= ci.upper);
  });
});
