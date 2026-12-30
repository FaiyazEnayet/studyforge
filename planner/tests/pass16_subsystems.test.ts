import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  analyzeEulerianUndirected,
  checkBipartiteGraph,
  findHamiltonian,
  hopcroftKarpMatching,
  checkPlanarityHeuristics,
  tarjanSccAndCondensation,
  findArticulationAndBridges,
  dinicMaxFlowMinCut,
  isStronglyConnected,
  bellmanFordShortestPaths,
  zeroOneBfs,
  floydWarshallAllPairs,
  johnsonAllPairs,
  reconstructAllPairsPath,
  BinaryLiftingLca,
  fitOlsWithDiagnostics,
  predictOls,
  fitRidgeRegression,
  fitLassoRegression,
  fitLogisticRegressionIrls,
  oneWayAnova,
  twoWayAnovaBalanced,
  tukeyKramerHsd,
  kruskalWallisTest,
  coulombForce,
  evaluateElectrostaticField,
  electricDipoleField,
  solidSphereField,
  parallelPlateCapacitor,
  solveLaplace2D,
  lorentzForce,
  cyclotronMotion,
  longWireMagneticField,
  solenoidMagneticField,
  analyzeSeriesRlc,
  rlcPowerAnalysis,
  analyzeParallelRlc,
  snellRefraction,
  lensmakersFocalLength,
  solveThinLens,
  doubleSlitIntensity,
  singleSlitMinimaDeg,
  diffractionGratingMaximaDeg,
  rayleighResolution,
  thinFilmInterference,
  malusLawIntensity,
  simulatePipeline5Stage,
  amdahlsSpeedup,
  CacheSimulator,
  computeMultiLevelAmat,
  assembleRiscV,
  disassembleRiscV,
  RiscVCpu,
  TreapSet,
  SplayTreeSet,
  RedBlackTreeSet,
  LazySegmentTree,
  FenwickTree,
  SparseTable,
  DisjointSetUnion,
  optimalBloomParams,
  EduBloomFilter,
  CountMinSketch,
  HyperLogLog,
  CuckooFilter,
  renderWeekCalendarSvg,
  renderMonthCalendarHtml,
  classifyExamUrgency,
  renderExamCountdownHtml,
  renderSyllabusTableHtml,
  composeStudyDashboardHtml,
} from "../src/index.js";

describe("graph_theory_edu", () => {
  it("detects Eulerian circuits, trails, bipartiteness, and Hamiltonian cycles", () => {
    const c4 = {
      numVertices: 4,
      edges: [
        { u: 0, v: 1 },
        { u: 1, v: 2 },
        { u: 2, v: 3 },
        { u: 3, v: 0 },
      ],
    };
    const eul = analyzeEulerianUndirected(c4);
    assert.equal(eul.hasCircuit, true);
    assert.equal(eul.trail.length, 5);
    assert.equal(eul.trail[0], eul.trail[eul.trail.length - 1]);

    const bip = checkBipartiteGraph(c4);
    assert.equal(bip.isBipartite, true);
    assert.equal(bip.leftSet.length, 2);

    const k5 = {
      numVertices: 5,
      edges: [
        { u: 0, v: 1 }, { u: 0, v: 2 }, { u: 0, v: 3 }, { u: 0, v: 4 },
        { u: 1, v: 2 }, { u: 1, v: 3 }, { u: 1, v: 4 },
        { u: 2, v: 3 }, { u: 2, v: 4 }, { u: 3, v: 4 },
      ],
    };
    const ham = findHamiltonian(k5, { requireCycle: true });
    assert.equal(ham.found, true);
    assert.equal(ham.isCycle, true);
    assert.equal(ham.satisfiesDirac, true);
    assert.equal(ham.satisfiesOre, true);

    const planar = checkPlanarityHeuristics(k5);
    assert.equal(planar.possiblyPlanar, false);
    assert.equal(planar.satisfiesEdgeBound, false);

    const k33 = {
      numVertices: 6,
      edges: [
        { u: 0, v: 3 }, { u: 0, v: 4 }, { u: 0, v: 5 },
        { u: 1, v: 3 }, { u: 1, v: 4 }, { u: 1, v: 5 },
        { u: 2, v: 3 }, { u: 2, v: 4 }, { u: 2, v: 5 },
      ],
    };
    assert.equal(checkPlanarityHeuristics(k33).possiblyPlanar, false);
    assert.equal(checkPlanarityHeuristics(c4).possiblyPlanar, true);
  });

  it("solves Hopcroft-Karp bipartite matching", () => {
    const res = hopcroftKarpMatching(3, 3, [[0, 1], [1], [1, 2]]);
    assert.equal(res.matchingSize, 3);
    assert.equal(res.pairs.length, 3);
  });

  it("computes Tarjan SCCs, articulation points, bridges, and Dinic max-flow/min-cut duality", () => {
    const edges = [
      { from: 0, to: 1 },
      { from: 1, to: 2 },
      { from: 2, to: 0 },
      { from: 2, to: 3 },
      { from: 3, to: 4 },
    ];
    const scc = tarjanSccAndCondensation(5, edges);
    assert.equal(scc.components.length, 3);
    assert.equal(isStronglyConnected(5, edges), false);
    assert.equal(scc.condensationEdges.length, 2);

    const bicon = findArticulationAndBridges(5, [
      { u: 0, v: 1 }, { u: 1, v: 2 }, { u: 2, v: 0 },
      { u: 2, v: 3 }, { u: 3, v: 4 },
    ]);
    assert.deepEqual(bicon.articulationPoints, [2, 3]);
    assert.deepEqual(bicon.bridges, [[2, 3], [3, 4]]);

    const flow = dinicMaxFlowMinCut(
      4,
      [
        { from: 0, to: 1, capacity: 10 },
        { from: 0, to: 2, capacity: 5 },
        { from: 1, to: 2, capacity: 15 },
        { from: 1, to: 3, capacity: 5 },
        { from: 2, to: 3, capacity: 10 },
      ],
      0,
      3,
    );
    assert.equal(flow.maxFlow, 15);
    assert.equal(flow.cutCapacitySum, flow.maxFlow);
  });

  it("agrees across Bellman-Ford, 0-1 BFS, Floyd-Warshall, Johnson, and BinaryLiftingLca", () => {
    const weighted = [
      { from: 0, to: 1, weight: 4 },
      { from: 0, to: 2, weight: 1 },
      { from: 2, to: 1, weight: 2 },
      { from: 1, to: 3, weight: 1 },
      { from: 3, to: 4, weight: -2 },
    ];
    const bf = bellmanFordShortestPaths(5, weighted, 0);
    assert.equal(bf.hasNegativeCycle, false);
    assert.deepEqual(bf.distances, [0, 3, 1, 4, 2]);

    const fw = floydWarshallAllPairs(5, weighted);
    const jh = johnsonAllPairs(5, weighted);
    assert.equal(fw.hasNegativeCycle, false);
    assert.equal(jh.hasNegativeCycle, false);
    assert.deepEqual(fw.distances[0], jh.distances[0]);
    assert.deepEqual(reconstructAllPairsPath(fw.next, 0, 4), [0, 2, 1, 3, 4]);

    const zo = zeroOneBfs(4, [
      { from: 0, to: 1, weight: 1 },
      { from: 0, to: 2, weight: 0 },
      { from: 2, to: 1, weight: 0 },
      { from: 1, to: 3, weight: 1 },
    ], 0);
    assert.deepEqual(zo.distances, [0, 0, 0, 1]);

    const lca = new BinaryLiftingLca(5, [
      { u: 0, v: 1, weight: 2 },
      { u: 0, v: 2, weight: 5 },
      { u: 1, v: 3, weight: 3 },
      { u: 1, v: 4, weight: 4 },
    ], 0);
    assert.equal(lca.lca(3, 4), 1);
    assert.equal(lca.lca(3, 2), 0);
    assert.equal(lca.distance(3, 4), 7);
    assert.equal(lca.edgeCountDistance(3, 2), 3);
  });
});

describe("stats_regression_edu", () => {
  it("fits OLS with exact coefficients and valid diagnostics", () => {
    const X = [
      [1, 2], [2, 1], [3, 4], [4, 2], [5, 5], [6, 3], [7, 6], [8, 4],
    ];
    // y = 3 + 2*x1 - 1*x2
    const y = X.map(([a, b]) => 3 + 2 * a! - b!);
    const fit = fitOlsWithDiagnostics(X, y);
    assert.ok(Math.abs(fit.coefficients[0]! - 3) < 1e-8);
    assert.ok(Math.abs(fit.coefficients[1]! - 2) < 1e-8);
    assert.ok(Math.abs(fit.coefficients[2]! + 1) < 1e-8);
    assert.ok(fit.rSquared > 0.999999);
    const preds = predictOls(fit, [[10, 5]]);
    assert.ok(Math.abs(preds[0]! - 18) < 1e-8);
    assert.equal(fit.vif.length, 2);
  });

  it("fits Ridge, Lasso, and Logistic IRLS models", () => {
    const X = [
      [1, 0], [2, 0.1], [3, -0.1], [4, 0.2], [5, -0.2], [6, 0.05],
    ];
    const y = X.map(([a]) => 1 + 2 * a!);
    const ridge = fitRidgeRegression(X, y, 0.01);
    assert.ok(ridge.rSquared > 0.999);

    const lasso = fitLassoRegression(X, y, 0.05);
    assert.ok(lasso.converged);
    assert.ok(Math.abs(lasso.coefficients[1]!) < Math.abs(lasso.coefficients[0]!));

    const clsX = [[-3], [-2], [-1], [1], [2], [3]];
    const clsY = [0, 0, 0, 1, 1, 1];
    const log = fitLogisticRegressionIrls(clsX, clsY, { l2: 0.01 });
    assert.equal(log.accuracy, 1);
    assert.ok(log.logLoss < 0.1);
  });

  it("computes one-way ANOVA, two-way ANOVA, Tukey HSD, and Kruskal-Wallis", () => {
    const g1 = [10, 11, 12, 11];
    const g2 = [15, 16, 17, 16];
    const g3 = [22, 23, 21, 22];
    const a1 = oneWayAnova([g1, g2, g3]);
    assert.ok(a1.fStatistic > 100);
    assert.ok(a1.etaSquared > 0.95);

    const tukey = tukeyKramerHsd([g1, g2, g3]);
    assert.equal(tukey.length, 3);
    assert.ok(tukey.every((t) => t.significantApprox));

    const a2 = twoWayAnovaBalanced([
      [[2, 3], [5, 6]],
      [[8, 9], [11, 12]],
    ]);
    assert.ok(a2.fA > 10);
    assert.ok(a2.fB > 10);
    assert.ok(Math.abs(a2.ssTotal - (a2.ssA + a2.ssB + a2.ssInteraction + a2.ssError)) < 1e-9);

    const kw = kruskalWallisTest([g1, g2, g3]);
    assert.equal(kw.df, 2);
    assert.ok(kw.hStatisticTieCorrected > 9);
  });
});

describe("physics_em_optics", () => {
  it("computes electrostatics, dipoles, capacitors, and 2D Laplace relaxation", () => {
    const f = coulombForce(
      { position: { x: 0, y: 0, z: 0 }, charge: 1e-6 },
      { position: { x: 1, y: 0, z: 0 }, charge: 1e-6 },
    );
    assert.ok(f.x > 0.008 && f.x < 0.01);

    const sample = evaluateElectrostaticField(
      [{ position: { x: 0, y: 0, z: 0 }, charge: 1e-9 }],
      { x: 0, y: 1, z: 0 },
    );
    assert.ok(sample.potential > 8.5 && sample.potential < 9.5);
    assert.ok(sample.field.y > 0);

    const dip = electricDipoleField({ x: 0, y: 0, z: 1e-9 }, { x: 0, y: 0, z: 2 });
    assert.ok(dip.potential > 0);
    assert.ok(solidSphereField(1e-6, 1, 0.5) < solidSphereField(1e-6, 1, 1));

    const cap = parallelPlateCapacitor(0.01, 0.001, 100, 2);
    assert.ok(cap.capacitance > 1e-10);
    assert.ok(cap.storedEnergy > 0);

    const grid = [
      [100, 100, 100, 100, 100],
      [0, 0, 0, 0, 0],
      [0, 0, 0, 0, 0],
      [0, 0, 0, 0, 0],
      [0, 0, 0, 0, 0],
    ];
    const mask = grid.map((row, r) => row.map((_, c) => r === 0 || r === 4 || c === 0 || c === 4));
    const sol = solveLaplace2D(grid, mask, 300, 1e-4);
    assert.ok(sol.grid[2]![2]! > 0 && sol.grid[2]![2]! < 100);
  });

  it("computes Lorentz force, magnetostatics, and RLC AC phasor resonance", () => {
    const lf = lorentzForce(1, { x: 1, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 });
    assert.equal(lf.z, 1);

    const cyc = cyclotronMotion(1e-26, 1.6e-19, 1e5, 0.5);
    assert.ok(cyc.radius > 0 && cyc.period > 0);
    assert.ok(longWireMagneticField(10, 0.1) > 0);
    assert.ok(solenoidMagneticField(1000, 2) > 0);

    const r = 100;
    const l = 0.01;
    const c = 1e-6;
    const f0 = 1 / (2 * Math.PI * Math.sqrt(l * c));
    const res = analyzeSeriesRlc(r, l, c, f0);
    assert.ok(Math.abs(res.magnitude - r) < 1e-6);
    assert.ok(Math.abs(res.phaseRad) < 1e-6);
    assert.ok(Math.abs(res.powerFactor - 1) < 1e-6);

    const pwr = rlcPowerAnalysis(120, r, l, c, f0);
    assert.ok(Math.abs(pwr.rmsCurrent - 1.2) < 1e-6);
    const par = analyzeParallelRlc(r, l, c, f0);
    assert.ok(Math.abs(par.magnitude - r) < 1e-6);
  });

  it("computes Snell refraction, lenses, interference, diffraction, and Rayleigh limit", () => {
    const tir = snellRefraction(1.5, 1.0, 60);
    assert.equal(tir.totalInternalReflection, true);
    assert.ok(tir.criticalAngleDeg !== null && tir.criticalAngleDeg > 40 && tir.criticalAngleDeg < 43);

    const f = lensmakersFocalLength(1.5, 0.2, -0.2);
    assert.ok(Math.abs(f - 0.2) < 1e-9);
    const img = solveThinLens(0.2, 0.4);
    assert.ok(Math.abs(img.imageDistance - 0.4) < 1e-9);
    assert.ok(Math.abs(img.magnification + 1) < 1e-9);

    assert.ok(Math.abs(doubleSlitIntensity(500, 2000, 0) - 1) < 1e-9);
    assert.ok(singleSlitMinimaDeg(500, 2000, 2).length === 2);
    assert.ok(diffractionGratingMaximaDeg(500, 2000, 3).length >= 3);
    assert.ok(rayleighResolution(550e-9, 0.1).angleArcsec > 1);
    assert.equal(thinFilmInterference(550, 1.0, 1.38, 1.5, 2).phaseShiftsPi, 0);
    assert.ok(Math.abs(malusLawIntensity(100, 60) - 25) < 1e-9);
  });
});

describe("comp_arch_edu", () => {
  it("simulates 5-stage pipeline hazards with and without forwarding", () => {
    const prog = [
      { id: 1, op: "LOAD" as const, dst: "x1", src1: "x2" },
      { id: 2, op: "ALU" as const, dst: "x3", src1: "x1", src2: "x4" },
      { id: 3, op: "ALU" as const, dst: "x5", src1: "x3", src2: "x1" },
      { id: 4, op: "BRANCH" as const, src1: "x5", src2: "x0", branchTaken: true },
      { id: 5, op: "STORE" as const, src1: "x5", src2: "x2" },
    ];
    const withFwd = simulatePipeline5Stage(prog, { forwarding: true, branchPredictor: "two-bit" });
    const noFwd = simulatePipeline5Stage(prog, { forwarding: false, branchPredictor: "not-taken" });
    assert.ok(withFwd.totalCycles < noFwd.totalCycles);
    assert.ok(withFwd.stallCycles < noFwd.stallCycles);
    assert.ok(amdahlsSpeedup(0.8, 4) > 2.4 && amdahlsSpeedup(0.8, 4) < 2.6);
  });

  it("simulates set-associative cache with write-back dirty evictions and AMAT", () => {
    const cache = new CacheSimulator({
      cacheSizeBytes: 64,
      blockSizeBytes: 16,
      associativity: 2,
      replacement: "lru",
      writePolicy: "write-back",
      hitLatencyCycles: 1,
      missPenaltyCycles: 40,
    });
    const stats = cache.runTrace([
      { address: 0, isWrite: true },
      { address: 4, isWrite: false },
      { address: 32, isWrite: false },
      { address: 64, isWrite: false },
      { address: 0, isWrite: false },
    ]);
    assert.equal(stats.hits, 1);
    assert.equal(stats.misses, 4);
    assert.ok(stats.dirtyWritebacks >= 1);
    assert.ok(computeMultiLevelAmat(1, 0.05, 10, 0.2, 100) < 3);
  });

  it("assembles, disassembles, and executes an RV32I loop computing 1..10 sum", () => {
    const src = `
      LI a0, 0
      LI t0, 1
      LI t1, 11
    loop:
      ADD a0, a0, t0
      ADDI t0, t0, 1
      BNE t0, t1, loop
      HALT
    `;
    const prog = assembleRiscV(src);
    assert.ok(disassembleRiscV(prog[0]!).startsWith("ADDI"));
    const cpu = new RiscVCpu(prog);
    const state = cpu.run(500);
    assert.equal(state.halted, true);
    assert.equal(state.registers[10], 55); // a0 = sum(1..10)
    assert.equal(state.registers[0], 0);
  });
});

describe("data_structures_edu", () => {
  it("maintains Treap, SplayTree, and RedBlackTree invariants", () => {
    const treap = new TreapSet(123);
    const rb = new RedBlackTreeSet();
    const splay = new SplayTreeSet();
    const keys = [40, 10, 60, 5, 25, 50, 75, 15, 30, 65];
    for (const k of keys) {
      assert.equal(treap.insert(k), true);
      assert.equal(rb.insert(k), true);
      assert.equal(splay.insert(k), true);
    }
    const sorted = [...keys].sort((a, b) => a - b);
    assert.deepEqual(treap.toSortedArray(), sorted);
    assert.equal(treap.verifyInvariants(), true);
    assert.equal(treap.kthSmallest(3), sorted[3]);

    assert.deepEqual(rb.toSortedArray(), sorted);
    assert.equal(rb.verifyInvariants().valid, true);

    assert.equal(splay.has(25), true);
    assert.equal(splay.getRootKey(), 25);
    assert.equal(splay.delete(25), true);
    assert.equal(splay.has(25), false);
  });

  it("answers range queries identically via LazySegmentTree, FenwickTree, SparseTable, and DSU", () => {
    const arr = [3, 1, 4, 1, 5, 9, 2, 6];
    const seg = new LazySegmentTree(arr);
    const bit = new FenwickTree(arr);
    const st = new SparseTable(arr, "min");
    assert.equal(seg.rangeSum(1, 5), 20);
    assert.equal(bit.rangeSum(1, 5), 20);
    seg.rangeAdd(2, 4, 10);
    assert.equal(seg.rangeSum(1, 5), 50);
    bit.add(2, 10);
    assert.equal(bit.rangeSum(1, 5), 30);
    assert.equal(st.query(1, 6), 1);

    const dsu = new DisjointSetUnion(5);
    dsu.union(0, 1);
    dsu.union(1, 2);
    assert.equal(dsu.connected(0, 2), true);
    assert.equal(dsu.connected(0, 3), false);
    assert.equal(dsu.componentCount(), 3);
    assert.equal(dsu.sizeOf(2), 3);
  });

  it("supports Bloom, Count-Min Sketch, HyperLogLog, and Cuckoo Filter", () => {
    const params = optimalBloomParams(200, 0.01);
    const bf = new EduBloomFilter(params.bits, params.hashes);
    bf.add("alpha");
    bf.add("beta");
    assert.equal(bf.mightContain("alpha"), true);
    assert.equal(bf.mightContain("beta"), true);

    const cms = new CountMinSketch(128, 4);
    cms.update("eigenvalue", 5);
    cms.update("eigenvalue", 3);
    assert.ok(cms.estimate("eigenvalue") >= 8);

    const hll = new HyperLogLog(10);
    for (let i = 0; i < 300; i++) hll.add(`doc-${i}`);
    const est = hll.estimate();
    assert.ok(est > 220 && est < 380);

    const cf = new CuckooFilter(64, 4);
    assert.equal(cf.add("term-1"), true);
    assert.equal(cf.mightContain("term-1"), true);
    assert.equal(cf.delete("term-1"), true);
    assert.equal(cf.mightContain("term-1"), false);
  });
});

describe("ui_widgets_pro", () => {
  it("renders accessible week SVG and month HTML calendars", () => {
    const events = [
      {
        id: "e1",
        title: "PHY 131 Lecture",
        dateIso: "2026-12-28",
        startMinute: 9 * 60,
        endMinute: 10 * 60 + 20,
        color: "#2563eb",
        location: "Javits 100",
      },
      {
        id: "e2",
        title: "Study <Group>",
        dateIso: "2026-12-28",
        startMinute: 9 * 60 + 30,
        endMinute: 11 * 60,
        color: "#16a34a",
      },
    ];
    const svg = renderWeekCalendarSvg(events, { weekStartIso: "2026-12-28" });
    assert.ok(svg.startsWith("<svg"));
    assert.ok(svg.includes('role="img"'));
    assert.ok(svg.includes("Study &lt;Group&gt;"));

    const month = renderMonthCalendarHtml(events, {
      year: 2026,
      month: 12,
      todayIso: "2026-12-28",
    });
    assert.ok(month.includes('role="grid"'));
    assert.ok(month.includes('aria-current="date"'));
    assert.ok(month.includes("PHY 131 Lecture"));
  });

  it("composes exam countdowns, syllabus table, and print-ready HTML report", () => {
    assert.equal(classifyExamUrgency(1, 5), "critical");
    assert.equal(classifyExamUrgency(20, 4), "on-track");

    const exams = [
      {
        course: "AMS 261",
        title: "Final Exam",
        examDateIso: "2027-01-05",
        weightPct: 35,
        targetHours: 20,
        completedHours: 8,
      },
    ];
    const rows = [
      { category: "Homework", items: 10, weightPct: 25 },
      { category: "Midterms", items: 2, weightPct: 40 },
      { category: "Final Exam", items: 1, weightPct: 35 },
    ];
    const cd = renderExamCountdownHtml(exams, "2026-12-29");
    assert.ok(cd.includes("AMS 261"));
    const tbl = renderSyllabusTableHtml(rows);
    assert.ok(tbl.includes('data-weight-status="balanced"'));

    const html = composeStudyDashboardHtml({
      title: "Study Report",
      termLabel: "Winter Prep",
      generatedAtIso: "2026-12-29T21:00:00Z",
      todayIso: "2026-12-29",
      exams,
      syllabusRows: rows,
      weeklyGoalHours: 25,
      weeklyLoggedHours: 15,
      streakDays: 9,
    });
    assert.ok(html.includes("@media print"));
    assert.ok(html.includes("60%"));
  });
});
