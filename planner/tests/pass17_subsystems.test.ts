import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  analyzeControlFlowGraph,
  cfgDominates,
  computeCyclomaticComplexity,
  computePhiPlacements,
  constructSsa,
  propagateCopiesAndEliminateTrivialPhis,
  allocateRegistersGraphColoring,
  allocateRegistersLinearScan,
  computeMaxLivePressure,
  BufferPoolManager,
  TwoPhaseLockManager,
  isMvccVersionVisible,
  buildEquiDepthHistogram,
  estimateHistogramEqualitySelectivity,
  estimateHistogramRangeSelectivity,
  chooseBestJoinMethod,
  optimizeJoinOrderDp,
  kmpSearch,
  zAlgorithmSearch,
  rabinKarpSearch,
  boyerMooreSearch,
  buildSuffixArray,
  buildLcpArrayKasai,
  countDistinctSubstrings,
  searchSuffixArray,
  burrowsWheelerTransform,
  inverseBurrowsWheelerTransform,
  AhoCorasickAutomaton,
  damerauLevenshteinDistance,
  alignEditDistance,
  jacobiSymmetricEigen,
  computeThinSvd,
  reconstructFromSvd,
  moorePenrosePseudoinverse,
  denseToCsr,
  csrToCsc,
  csrMatVec,
  conjugateGradientSolve,
  preconditionedCgSolve,
  fftRadix2,
  multiplyPolynomialsFft,
  evalPolyAscending,
  solveSymmetricToeplitz,
  type BayesNode,
  bayesNetVariableElimination,
  bayesNetLikelihoodWeighting,
  fitAndPredictGaussianProcess,
  hmmForwardBackward,
  hmmViterbi,
  hmmBaumWelchTrain,
  computeKaplanMeierCurve,
  computeLogRankStatistic,
  buildCohortRetentionMatrix,
  evaluateSpacedPolicy,
  comparePracticePolicies,
  renderPolicyRetentionSvg,
  renderPolicyDiagnosticHtml,
} from "../src/index.js";

describe("compiler_opt_edu", () => {
  it("computes dominators, dominance frontiers, and natural loops", () => {
    const blocks = [
      { id: "entry", successors: ["hdr"] },
      { id: "hdr", successors: ["body", "exit"] },
      { id: "body", successors: ["hdr"] },
      { id: "exit", successors: [] },
    ];
    const cfg = analyzeControlFlowGraph(blocks, "entry");
    assert.equal(cfgDominates(cfg.idom, "entry", "body"), true);
    assert.equal(cfgDominates(cfg.idom, "hdr", "exit"), true);
    assert.equal(cfgDominates(cfg.idom, "body", "exit"), false);
    assert.deepEqual(cfg.backEdges, [["body", "hdr"]]);
    assert.equal(cfg.naturalLoops.length, 1);
    assert.deepEqual(cfg.naturalLoops[0]!.body, ["body", "hdr"]);
    assert.equal(computeCyclomaticComplexity(blocks), 2);
  });

  it("constructs SSA with phi nodes and eliminates trivial phis/copies", () => {
    const raw = [
      { id: "entry", successors: ["then", "else"], stmts: [{ kind: "assign" as const, dst: "x", args: ["1"] }] },
      { id: "then", successors: ["join"], stmts: [{ kind: "assign" as const, dst: "x", args: ["2"] }] },
      { id: "else", successors: ["join"], stmts: [{ kind: "copy" as const, dst: "y", args: ["x"] }] },
      { id: "join", successors: [], stmts: [{ kind: "op" as const, dst: "z", op: "add", args: ["x", "1"] }] },
    ];
    const placements = computePhiPlacements(raw, "entry");
    assert.deepEqual(placements["x"], ["join"]);
    const ssa = constructSsa(raw, "entry");
    const joinBlock = ssa.blocks.find((b) => b.id === "join")!;
    assert.equal(joinBlock.phis.some((p) => p.baseVar === "x"), true);
    const opt = propagateCopiesAndEliminateTrivialPhis(ssa);
    assert.ok(opt.eliminatedCopies >= 1);
  });

  it("allocates registers without conflicts using graph coloring and linear scan", () => {
    const intervals = [
      { variable: "a", start: 0, end: 4 },
      { variable: "b", start: 2, end: 6 },
      { variable: "c", start: 5, end: 8 },
      { variable: "d", start: 7, end: 10 },
    ];
    assert.equal(computeMaxLivePressure(intervals), 2);
    const gc = allocateRegistersGraphColoring(intervals, 2);
    const ls = allocateRegistersLinearScan(intervals, 2);
    assert.equal(gc.spillCount, 0);
    assert.equal(ls.spillCount, 0);
    assert.notEqual(gc.assignments["a"], gc.assignments["b"]);
    assert.notEqual(ls.assignments["a"], ls.assignments["b"]);
  });
});

describe("db_internals_edu", () => {
  it("manages buffer pool eviction policies (LRU, Clock, 2Q) and pins", () => {
    for (const policy of ["lru", "clock", "two-q"] as const) {
      const bpm = new BufferPoolManager(2, policy);
      const p1 = bpm.fetchPage(1, true);
      assert.equal(p1.hit, false);
      bpm.unpinPage(1, true);
      bpm.fetchPage(2);
      bpm.unpinPage(2);
      const p1Hit = bpm.fetchPage(1);
      assert.equal(p1Hit.hit, true);
      bpm.unpinPage(1);
      bpm.fetchPage(3); // triggers eviction of page 2
      bpm.unpinPage(3);
      assert.ok(bpm.getStats().evictions >= 1);
      assert.equal(bpm.getStats().residentPages, 2);
    }
  });

  it("detects 2PL deadlocks and evaluates MVCC snapshot visibility", () => {
    const lm = new TwoPhaseLockManager();
    assert.equal(lm.acquire("T1", "A", "X").granted, true);
    assert.equal(lm.acquire("T2", "B", "X").granted, true);
    const r1 = lm.acquire("T1", "B", "X");
    assert.equal(r1.granted, false);
    const r2 = lm.acquire("T2", "A", "X");
    assert.equal(r2.granted, false);
    assert.ok(r2.deadlockCycle.length >= 3);
    assert.equal(lm.pickDeadlockVictim(r2.deadlockCycle), "T2");
    lm.releaseAll("T2");
    assert.equal(lm.detectDeadlockCycle().length, 0);

    const visible = isMvccVersionVisible(
      { value: "v1", createdByTx: 1, commitTs: 5, deletedCommitTs: null },
      10,
      new Set([2]),
    );
    assert.equal(visible, true);
  });

  it("builds histograms, chooses join methods, and runs Selinger DP join ordering", () => {
    const hist = buildEquiDepthHistogram([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 5);
    assert.equal(hist.length, 5);
    assert.ok(estimateHistogramEqualitySelectivity(hist, 5) > 0);
    assert.ok(estimateHistogramRangeSelectivity(hist, 1, 5) > 0.35);
    assert.ok(chooseBestJoinMethod(10000, 10000).cost > 0);

    const plan = optimizeJoinOrderDp(
      [
        { name: "students", rowCount: 1000, pageCount: 20, distinctValues: { id: 1000 } },
        { name: "enrollments", rowCount: 5000, pageCount: 80, distinctValues: { sid: 1000, cid: 200 } },
        { name: "courses", rowCount: 200, pageCount: 5, distinctValues: { id: 200 } },
      ],
      [
        { left: "students", right: "enrollments", leftKey: "id", rightKey: "sid" },
        { left: "enrollments", right: "courses", leftKey: "cid", rightKey: "id" },
      ],
    );
    assert.equal(plan.relations.length, 3);
    assert.ok(plan.cumulativeCost < 1e5);
  });
});

describe("strings_edu", () => {
  it("agrees across KMP, Z-algorithm, Rabin-Karp, and Boyer-Moore", () => {
    const text = "ababcabcabababd";
    const pattern = "ababd";
    assert.deepEqual(kmpSearch(text, pattern).positions, [10]);
    assert.deepEqual(zAlgorithmSearch(text, pattern).positions, [10]);
    assert.deepEqual(rabinKarpSearch(text, pattern).positions, [10]);
    assert.deepEqual(boyerMooreSearch(text, pattern).positions, [10]);

    const rep = "aaaaaa";
    assert.deepEqual(kmpSearch(rep, "aa").positions, [0, 1, 2, 3, 4]);
    assert.deepEqual(zAlgorithmSearch(rep, "aa").positions, [0, 1, 2, 3, 4]);
  });

  it("builds suffix array, Kasai LCP, counts substrings, and round-trips BWT", () => {
    const s = "banana";
    const sa = buildSuffixArray(s);
    const lcp = buildLcpArrayKasai(s, sa);
    assert.deepEqual(sa, [5, 3, 1, 0, 4, 2]);
    assert.deepEqual(lcp, [0, 1, 3, 0, 0, 2]);
    assert.equal(countDistinctSubstrings("ababa"), 9);
    assert.deepEqual(searchSuffixArray(s, sa, "ana"), [1, 3]);

    const bwt = burrowsWheelerTransform("mississippi");
    assert.equal(inverseBurrowsWheelerTransform(bwt.transformed, bwt.primaryIndex), "mississippi");
  });

  it("runs Aho-Corasick multi-pattern matching and edit-distance alignment", () => {
    const ac = new AhoCorasickAutomaton();
    ac.addPattern("he");
    ac.addPattern("she");
    ac.addPattern("his");
    ac.addPattern("hers");
    ac.build();
    const hits = ac.search("ushers");
    const words = hits.map((h) => h.pattern).sort();
    assert.deepEqual(words, ["he", "hers", "she"]);

    assert.equal(damerauLevenshteinDistance("ca", "abc"), 3); // OSA restricted distance
    assert.equal(damerauLevenshteinDistance("teh", "the"), 1);
    const align = alignEditDistance("kitten", "sitting");
    assert.equal(align.distance, 3);
    assert.ok(align.script.length >= 6);
  });
});

describe("linalg_adv_edu", () => {
  it("computes Jacobi symmetric eigenpairs, thin SVD, reconstruction, and pseudoinverse", () => {
    const sym = [
      [4, 1],
      [1, 3],
    ];
    const eig = jacobiSymmetricEigen(sym);
    assert.equal(eig.converged, true);
    assert.ok(Math.abs(eig.eigenvalues[0]! + eig.eigenvalues[1]! - 7) < 1e-8);

    const rect = [
      [1, 2],
      [3, 4],
      [5, 6],
    ];
    const svd = computeThinSvd(rect);
    assert.equal(svd.rank, 2);
    const recon = reconstructFromSvd(svd);
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 2; j++) {
        assert.ok(Math.abs(recon[i]![j]! - rect[i]![j]!) < 1e-7);
      }
    }
    const pinv = moorePenrosePseudoinverse(rect);
    assert.equal(pinv.length, 2);
    assert.equal(pinv[0]!.length, 3);
  });

  it("converts CSR/CSC and solves SPD systems with CG and PCG", () => {
    const dense = [
      [4, 1, 0],
      [1, 3, 1],
      [0, 1, 2],
    ];
    const csr = denseToCsr(dense);
    const csc = csrToCsc(csr);
    assert.equal(csc.values.length, csr.values.length);
    const b = [1, 2, 3];
    const cg = conjugateGradientSolve(csr, b);
    const pcg = preconditionedCgSolve(csr, b);
    assert.equal(cg.converged, true);
    assert.equal(pcg.converged, true);
    const ax = csrMatVec(csr, cg.x);
    for (let i = 0; i < 3; i++) {
      assert.ok(Math.abs(ax[i]! - b[i]!) < 1e-8);
    }
  });

  it("round-trips FFT, multiplies polynomials, and solves symmetric Toeplitz systems", () => {
    const sig = [
      { re: 1, im: 0 }, { re: 2, im: 0 }, { re: 3, im: 0 }, { re: 4, im: 0 },
    ];
    const inv = fftRadix2(fftRadix2(sig, false), true);
    for (let i = 0; i < 4; i++) assert.ok(Math.abs(inv[i]!.re - sig[i]!.re) < 1e-9);

    // (1 + 2x) * (3 + 4x) = 3 + 10x + 8x^2
    const prod = multiplyPolynomialsFft([1, 2], [3, 4]);
    assert.ok(Math.abs(prod[0]! - 3) < 1e-9);
    assert.ok(Math.abs(prod[1]! - 10) < 1e-9);
    assert.ok(Math.abs(prod[2]! - 8) < 1e-9);
    assert.equal(evalPolyAscending([3, 10, 8], 2), 55);

    const tRow = [4, 1, 0.5];
    const rhs = [1, 2, 3];
    const x = solveSymmetricToeplitz(tRow, rhs);
    for (let i = 0; i < 3; i++) {
      let s = 0;
      for (let j = 0; j < 3; j++) s += tRow[Math.abs(i - j)]! * x[j]!;
      assert.ok(Math.abs(s - rhs[i]!) < 1e-8);
    }
  });
});

describe("probability_adv_edu", () => {
  it("runs exact variable elimination and approximate likelihood weighting on a Bayes net", () => {
    const nodes: BayesNode[] = [
      { name: "Rain", states: ["T", "F"], parents: [], cpt: { "": [0.2, 0.8] } },
      {
        name: "Sprinkler",
        states: ["T", "F"],
        parents: ["Rain"],
        cpt: { T: [0.01, 0.99], F: [0.4, 0.6] },
      },
      {
        name: "WetGrass",
        states: ["T", "F"],
        parents: ["Rain", "Sprinkler"],
        cpt: {
          "T|T": [0.99, 0.01],
          "T|F": [0.8, 0.2],
          "F|T": [0.9, 0.1],
          "F|F": [0.0, 1.0],
        },
      },
    ];
    const exact = bayesNetVariableElimination(nodes, "Rain", { WetGrass: "T" });
    const approx = bayesNetLikelihoodWeighting(nodes, "Rain", { WetGrass: "T" }, 6000, 77);
    assert.ok(Math.abs(exact["T"]! - 0.3577) < 0.01);
    assert.ok(Math.abs(approx["T"]! - exact["T"]!) < 0.04);
  });

  it("fits Gaussian Process regression with RBF and Matern kernels", () => {
    const trainX = [[0], [1], [2], [3], [4]];
    const trainY = trainX.map(([x]) => Math.sin(x!));
    const pred = fitAndPredictGaussianProcess(trainX, trainY, [[1], [2.5]], {
      kernel: "matern52",
      lengthScale: 1.5,
      signalVariance: 1.0,
      noiseVariance: 1e-3,
    });
    assert.ok(Math.abs(pred.mean[0]! - Math.sin(1)) < 0.02);
    assert.ok(pred.variance[1]! > pred.variance[0]!);
    assert.ok(Number.isFinite(pred.logMarginalLikelihood));
  });

  it("executes HMM forward-backward, Viterbi decoding, and Baum-Welch training", () => {
    const hmm = {
      numStates: 2,
      numSymbols: 2,
      initial: [0.6, 0.4],
      transition: [
        [0.7, 0.3],
        [0.4, 0.6],
      ],
      emission: [
        [0.9, 0.1],
        [0.2, 0.8],
      ],
    };
    const obs = [0, 0, 0, 1, 1, 1, 0, 0];
    const fb = hmmForwardBackward(hmm, obs);
    assert.ok(fb.logLikelihood < 0);
    const vit = hmmViterbi(hmm, obs);
    assert.equal(vit.path.length, obs.length);
    const trained = hmmBaumWelchTrain(hmm, obs, 10);
    assert.ok(trained.logLikelihoodHistory.length >= 2);
    const last = trained.logLikelihoodHistory[trained.logLikelihoodHistory.length - 1]!;
    const first = trained.logLikelihoodHistory[0]!;
    assert.ok(last >= first - 1e-6);
  });
});

describe("study_analytics_pro", () => {
  it("computes Kaplan-Meier curve, log-rank test, and cohort retention matrix", () => {
    const gA = [
      { timeWeeks: 2, eventOccurred: true },
      { timeWeeks: 4, eventOccurred: false },
      { timeWeeks: 6, eventOccurred: true },
      { timeWeeks: 8, eventOccurred: false },
    ];
    const gB = [
      { timeWeeks: 1, eventOccurred: true },
      { timeWeeks: 2, eventOccurred: true },
      { timeWeeks: 3, eventOccurred: true },
      { timeWeeks: 4, eventOccurred: true },
    ];
    const km = computeKaplanMeierCurve(gB);
    assert.equal(km.totalEvents, 4);
    assert.equal(km.medianSurvivalWeeks, 2);
    const lr = computeLogRankStatistic(gA, gB);
    assert.ok(lr.chiSquared > 1);

    const matrix = buildCohortRetentionMatrix([
      { cohortId: "Fall-26", weekIndex: 0, activeCount: 100 },
      { cohortId: "Fall-26", weekIndex: 1, activeCount: 82 },
      { cohortId: "Fall-26", weekIndex: 2, activeCount: 70 },
    ]);
    assert.deepEqual(matrix.retentionPct["Fall-26"], [100, 82, 70]);
  });

  it("evaluates spaced-practice policies and exports SVG and HTML diagnostics", () => {
    const cram = { name: "Cram", reviewDays: [0, 1, 2], minutesPerReview: 30 };
    const spaced = { name: "Spaced", reviewDays: [0, 3, 9, 13], minutesPerReview: 20 };
    const evalSpaced = evaluateSpacedPolicy(spaced, 14);
    assert.equal(evalSpaced.totalReviews, 4);
    const ranked = comparePracticePolicies([cram, spaced], 14);
    assert.equal(ranked[0]!.name, "Spaced");

    const svg = renderPolicyRetentionSvg(ranked);
    assert.ok(svg.startsWith("<svg"));
    assert.ok(svg.includes("Spaced"));

    const html = renderPolicyDiagnosticHtml("Retention Diagnostic", ranked);
    assert.ok(html.includes("<!DOCTYPE html>"));
    assert.ok(html.includes("Exam-Day Recall"));
  });
});
