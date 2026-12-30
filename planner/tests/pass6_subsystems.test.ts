import assert from "node:assert/strict";
import test from "node:test";

import {
  AuditTrail,
  autocorrelation,
  betaCdf,
  betaQuantile,
  Bm25SearchIndex,
  buildExecutiveTermSummary,
  choleskyDecompose,
  compareTermSummaries,
  computeReadinessConfidenceInterval,
  crc32Hex,
  decomposeTimeSeries,
  detectCusumShifts,
  detectIqrOutliers,
  detectMadOutliers,
  detectTextDirection,
  determinant,
  dominantEigenPair,
  evaluateTaskSlas,
  ewma,
  executeWorkflow,
  formatDurationLocalized,
  formatOrdinalEn,
  frobeniusConditionNumber,
  fuzzySearch,
  gammaCdf,
  gradientDescent,
  holtLinearForecast,
  holtWintersAdditive,
  invertMatrix,
  levenshteinDistance,
  LruCache,
  matMul,
  minimizeBfgs,
  nelderMead,
  normalCdf,
  normalQuantile,
  packTaskBatches,
  poissonCdf,
  PrefixTrie,
  qrDecompose,
  runFacetedFilter,
  runMigrations,
  solveLeastSquares,
  solveLinearSystem,
  solveSimplexLp,
  studentTCdf,
  translateMessage,
  trigramSimilarity,
  validateLocaleCatalogs,
  welchTTest,
  WriteAheadLog,
  type ScheduledBlock,
} from "../src/index.js";

test("linear algebra decompositions, least squares, and eigenpair estimation", () => {
  const a = [
    [4, 12, -16],
    [12, 37, -43],
    [-16, -43, 98],
  ];
  const l = choleskyDecompose(a);
  assert.ok(Math.abs(l[0]![0]! - 2) < 1e-9);

  const sol = solveLinearSystem([[2, 1], [1, 3]], [5, 10]);
  assert.ok(Math.abs(sol[0]! - 1) < 1e-9);
  assert.ok(Math.abs(sol[1]! - 3) < 1e-9);

  assert.ok(Math.abs(determinant([[1, 2], [3, 4]]) + 2) < 1e-9);
  const inv = invertMatrix([[2, 1], [1, 3]]);
  const prod = matMul([[2, 1], [1, 3]], inv);
  assert.ok(Math.abs(prod[0]![0]! - 1) < 1e-9 && Math.abs(prod[0]![1]!) < 1e-9);
  assert.ok(frobeniusConditionNumber([[2, 0], [0, 2]]) >= 1.9);

  const { q, r } = qrDecompose([[1, 1], [1, 2], [1, 3]]);
  assert.equal(q.length, 3);
  assert.equal(r.length, 2);

  const beta = solveLeastSquares([[1, 1], [1, 2], [1, 3]], [3, 5, 7]);
  assert.ok(Math.abs(beta[0]! - 1) < 1e-6 && Math.abs(beta[1]! - 2) < 1e-6);

  const eig = dominantEigenPair([[3, 1], [1, 3]]);
  assert.ok(Math.abs(eig.eigenvalue - 4) < 1e-6);
});

test("BFGS, gradient descent, Nelder-Mead, and simplex LP optimizers", () => {
  const quad = (x: readonly number[]): number => (x[0]! - 2) ** 2 + (x[1]! + 3) ** 2;
  const grad = (x: readonly number[]): number[] => [2 * (x[0]! - 2), 2 * (x[1]! + 3)];

  const gd = gradientDescent(quad, [0, 0], grad);
  assert.equal(gd.converged, true);
  assert.ok(Math.abs(gd.x[0]! - 2) < 1e-4 && Math.abs(gd.x[1]! + 3) < 1e-4);

  const bfgs = minimizeBfgs(quad, [-4, 5], grad);
  assert.equal(bfgs.converged, true);
  assert.ok(bfgs.value < 1e-8);

  const nm = nelderMead(quad, [0, 0]);
  assert.ok(nm.value < 1e-4);

  const lp = solveSimplexLp([3, 2], [[2, 1], [1, 2]], [10, 8]);
  assert.equal(lp.status, "optimal");
  assert.ok(Math.abs(lp.objectiveValue - 16) < 1e-6);
});

test("probability distributions, Welch t-test, and time-series smoothing", () => {
  assert.ok(Math.abs(normalCdf(0) - 0.5) < 1e-6);
  assert.ok(Math.abs(normalQuantile(0.975) - 1.96) < 0.01);
  assert.ok(gammaCdf(2, 2, 1) > 0.5 && gammaCdf(2, 2, 1) < 0.7);
  assert.ok(Math.abs(betaCdf(0.5, 2, 2) - 0.5) < 1e-6);
  assert.ok(Math.abs(betaQuantile(0.5, 2, 2) - 0.5) < 1e-4);
  assert.ok(poissonCdf(2, 2) > 0.6 && poissonCdf(2, 2) < 0.75);
  assert.ok(Math.abs(studentTCdf(0, 10) - 0.5) < 1e-6);

  const ttest = welchTTest([80, 82, 85, 84, 83], [60, 62, 65, 61, 63]);
  assert.equal(ttest.significantAt05, true);

  assert.equal(ewma([10, 20, 30], 0.5).length, 3);
  const hl = holtLinearForecast([10, 12, 14, 16], 2);
  assert.ok(hl.forecasts[1]! > hl.forecasts[0]!);

  const seasonal = [10, 20, 12, 22, 14, 24, 16, 26];
  const hw = holtWintersAdditive(seasonal, 2, 2);
  assert.equal(hw.forecasts.length, 2);
  const dec = decomposeTimeSeries(seasonal, 2);
  assert.equal(dec.residual.length, seasonal.length);
  const acf = autocorrelation(seasonal, 3);
  assert.equal(acf[0], 1);
});

test("BM25 search index, fuzzy matcher, prefix trie, and faceted filter", () => {
  const index = new Bm25SearchIndex();
  index.addDocument({ id: "d1", title: "Linear Algebra", body: "Eigenvalues and matrix decompositions for machine learning", tags: ["math"] });
  index.addDocument({ id: "d2", title: "Calculus Review", body: "Integrals, derivatives, and Taylor series", tags: ["math"] });
  index.addDocument({ id: "d3", title: "Algorithms", body: "Dynamic programming and graph shortest paths", tags: ["cs"] });

  const hits = index.search("eigenvalues matrix", 3);
  assert.equal(hits[0]?.docId, "d1");
  assert.ok(hits[0]?.snippet.includes("**"));

  assert.equal(levenshteinDistance("kitten", "sitting"), 3);
  assert.ok(trigramSimilarity("algorithm", "algoritm") > 0.4);
  const fz = fuzzySearch(["Linear Algebra", "Calculus", "Algorithms"], "algoritm", (s) => s);
  assert.equal(fz[0]?.item, "Algorithms");

  const trie = new PrefixTrie();
  trie.insert("Calculus I", 5);
  trie.insert("Calculus II", 8);
  trie.insert("Chemistry", 3);
  assert.equal(trie.suggest("calc")[0]?.term, "Calculus II");

  const faceted = runFacetedFilter(
    [
      { id: "1", tags: ["math", "hard"] },
      { id: "2", tags: ["cs", "hard"] },
      { id: "3", tags: ["bio", "easy"] },
    ],
    { tag: (i) => i.tags },
    { tag: ["math"] },
  );
  assert.equal(faceted.totalCount, 1);
  assert.ok((faceted.facets.tag?.length ?? 0) >= 3);
});

test("WAL checksum recovery, LRU cache TTL, migrations, workflow, SLA, i18n, anomalies, and reports", async () => {
  assert.equal(crc32Hex("hello").length, 8);
  const wal = new WriteAheadLog<string>();
  wal.append("put", "a", "1", 10);
  wal.append("put", "b", "2", 20);
  wal.append("delete", "a", "", 30);
  const tampered = `${wal.serialize()}\n{"lsn":4,"timestampMs":40,"op":"put","key":"x","payload":"bad","checksum":"00000000"}`;
  const replayed = WriteAheadLog.replay<string>(tampered);
  assert.equal(replayed.corruptedLines.length, 1);
  assert.equal(replayed.state.get("b"), "2");
  assert.equal(replayed.state.has("a"), false);

  let now = 0;
  const cache = new LruCache<string, number>({ maxSize: 2, defaultTtlMs: 100, nowFn: () => now });
  cache.set("k1", 1);
  cache.set("k2", 2);
  cache.get("k1");
  cache.set("k3", 3);
  assert.equal(cache.get("k2"), undefined);
  now = 150;
  assert.equal(cache.get("k1"), undefined);

  const mig = runMigrations(
    { schemaVersion: 1, data: { name: "plan" } },
    [
      { fromVersion: 1, toVersion: 2, description: "add active", up: (d) => ({ ...d, active: true }) },
    ],
    2,
  );
  assert.equal(mig.envelope.schemaVersion, 2);
  assert.equal(mig.envelope.data.active, true);

  const ctx = { log: [] as string[] };
  let failOnce = true;
  const wf = await executeWorkflow(
    [
      { id: "init", run: (c) => { c.log.push("init"); }, compensate: (c) => { c.log.push("undo-init"); } },
      { id: "flaky", dependsOn: ["init"], maxRetries: 1, run: (c) => { if (failOnce) { failOnce = false; throw new Error("transient"); } c.log.push("flaky"); } },
    ],
    ctx,
    { rollbackOnFailure: true },
  );
  assert.equal(wf.status, "completed");
  assert.deepEqual(wf.executedOrder, ["init", "flaky"]);

  const slas = evaluateTaskSlas(
    [{ id: "t1", dueDay: 1, estimatedMinutes: 240, completedMinutes: 0, priority: 1 }],
    0,
    240,
  );
  assert.equal(slas[0]?.riskLevel, "at_risk");
  assert.equal(packTaskBatches([{ id: "t1", dueDay: 1, estimatedMinutes: 60, completedMinutes: 0, priority: 1 }, { id: "t2", dueDay: 1, estimatedMinutes: 60, completedMinutes: 0, priority: 2 }], 90).length, 2);

  assert.deepEqual(Object.keys(validateLocaleCatalogs()), []);
  assert.equal(detectTextDirection("ar-EG"), "rtl");
  assert.equal(translateMessage("es", "session.minutes", { count: 45 }), "45 min");
  assert.equal(formatOrdinalEn(12), "12th");
  assert.equal(formatDurationLocalized("ja", 90), "1時間30分");

  assert.equal(detectIqrOutliers([10, 11, 10, 12, 11, 50]).length, 1);
  assert.equal(detectMadOutliers([10, 10, 11, 10, 11, 80]).length, 1);
  assert.ok(detectCusumShifts([0, 0, 0, 10, 10, 10, 10, 10], 0).length >= 1);
  const ci = computeReadinessConfidenceInterval(8, 10);
  assert.ok(ci.lower < ci.estimate && ci.upper > ci.estimate);

  const b1: ScheduledBlock[] = [{ blockId: "1", topicId: "math", dayIndex: 0, startMinute: 540, endMinute: 660, completed: true }];
  const b2: ScheduledBlock[] = [{ blockId: "2", topicId: "math", dayIndex: 0, startMinute: 540, endMinute: 660, completed: false }];
  const s1 = buildExecutiveTermSummary("Fall", b1);
  const s2 = buildExecutiveTermSummary("Spring", b2);
  assert.equal(compareTermSummaries(s2, s1).verdict, "improved");

  const trail = new AuditTrail();
  trail.record("system", "compile", "plan-1", "ok");
  assert.equal(trail.list().length, 1);
  assert.ok(trail.toJsonLines().includes("plan-1"));
});
