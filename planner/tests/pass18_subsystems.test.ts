import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  analyzeParDag,
  buildForkJoinDag,
  computeBrentBounds,
  simulateListSchedule,
  simulateWorkStealing,
} from "../src/parallel_edu/dag_scheduler.js";
import {
  BoundedRingBuffer,
  CyclicBarrier,
  MichaelScottQueue,
  TreiberStack,
  simulateAbaScenario,
} from "../src/parallel_edu/sync_primitives.js";
import {
  parallelMergeSorted,
  traceBitonicSort,
  traceBlellochScan,
  traceParallelMergeSort,
  traceParallelReduction,
} from "../src/parallel_edu/parallel_algos.js";
import {
  buildMutexKripke,
  checkCtl,
  ctl,
  findDeadlockStates,
  formatCtl,
} from "../src/formal_methods_edu/model_checker.js";
import { ae, be, stmt, verifyHoareTriple } from "../src/formal_methods_edu/hoare_wp.js";
import {
  analyzePetriReachability,
  buildIncidenceMatrix,
  buildProducerConsumerNet,
  simulateFiringSequence,
  verifyPInvariant,
} from "../src/formal_methods_edu/petri_net.js";
import {
  computeSoftShadow2D,
  raymarch2D,
  renderSdfFieldGrid,
  sdfBox,
  sdfCircle,
  sdfNormal2D,
  sdfSmoothUnion,
  sdfSubtract,
  sdfUnion,
} from "../src/rendering_edu/sdf_2d.js";
import {
  computeBarycentric,
  createFramebuffer,
  rasterizeTriangle,
  readPixel,
} from "../src/rendering_edu/rasterizer_3d.js";
import {
  buildBvh,
  intersectBvh,
  renderPathTracedImage,
  toneMapAces,
  toneMapReinhard,
} from "../src/rendering_edu/path_tracer.js";
import {
  arithmeticDecode,
  arithmeticEncode,
  canonicalHuffmanDecode,
  canonicalHuffmanEncode,
} from "../src/compression_edu/entropy_coders.js";
import {
  lz4CompressBytes,
  lz4DecompressBytes,
  lz77Decode,
  lz77Encode,
  lzssDecode,
  lzssEncode,
} from "../src/compression_edu/lz_family.js";
import {
  bwtPipelineCompress,
  bwtPipelineDecompress,
  bwtPipelineForward,
  bwtPipelineInverse,
  mtfDecode,
  mtfEncode,
  rleDecode,
  rleEncode,
} from "../src/compression_edu/bwt_pipeline.js";
import {
  solveDualSimplex,
  verifyStrongDuality,
} from "../src/optimization_lp_edu/simplex_dual.js";
import {
  solveKnapsackBranchBound,
  solveTspBranchBound,
} from "../src/optimization_lp_edu/branch_bound.js";
import { solveInteriorPointBarrier } from "../src/optimization_lp_edu/interior_point.js";
import { TicTacToeState, searchAlphaBeta } from "../src/game_ai_edu/minimax_ab.js";
import { runMcts } from "../src/game_ai_edu/mcts_edu.js";
import {
  buildGridworldMdp,
  solveValueIteration,
  trainQLearning,
  trainSarsa,
} from "../src/game_ai_edu/mdp_rl.js";
import {
  renderPanelAllocationSvg,
  renderStudyWorkspaceHtml,
  renderWorkspaceRingSvg,
} from "../src/study_dashboard_v2/workspace_html.js";
import {
  exportBinderCsv,
  exportBinderMarkdown,
  exportBinderPrintHtml,
  summarizeSemesterBinder,
} from "../src/study_dashboard_v2/binder_export.js";

describe("parallel_edu", () => {
  it("computes DAG work, span, Brent bounds, and satisfies makespan bounds", () => {
    const dag = buildForkJoinDag(3, 5);
    const metrics = analyzeParDag(dag);
    assert.ok(metrics.workT1 > metrics.spanTinf);
    assert.equal(metrics.criticalPath.length > 0, true);

    const bounds = computeBrentBounds(metrics, 4);
    const listRes = simulateListSchedule(dag, 4);
    assert.ok(listRes.makespan >= bounds.lowerBound - 1e-9);
    assert.ok(listRes.makespan <= bounds.upperBound + 1e-9);
    assert.equal(listRes.slots.length, dag.length);

    const stealRes = simulateWorkStealing(dag, 4, 123);
    assert.equal(stealRes.slots.length, dag.length);
    assert.ok(stealRes.makespan >= bounds.lowerBound - 1e-9);
    assert.ok(stealRes.steals >= 1);
  });

  it("simulates ABA mitigation, ring buffer, Treiber stack, MS queue, and cyclic barrier", () => {
    const aba = simulateAbaScenario();
    assert.equal(aba.plainCasSucceeded, true);
    assert.equal(aba.taggedCasSucceeded, false);
    assert.equal(aba.finalTaggedValue, "A");

    const rb = new BoundedRingBuffer<number>(3);
    assert.equal(rb.tryEnqueue(10), true);
    assert.equal(rb.tryEnqueue(20), true);
    assert.equal(rb.tryEnqueue(30), true);
    assert.equal(rb.tryEnqueue(40), false);
    assert.equal(rb.tryDequeue(), 10);
    assert.equal(rb.tryEnqueue(40), true);
    assert.deepEqual(rb.snapshot().items, [20, 30, 40]);

    const stack = new TreiberStack<string>();
    stack.push("a");
    stack.push("b");
    assert.deepEqual(stack.toArray(), ["b", "a"]);
    assert.equal(stack.pop().value, "b");
    assert.equal(stack.pop().value, "a");
    assert.equal(stack.pop().value, undefined);

    const q = new MichaelScottQueue<number>();
    q.enqueue(1);
    q.enqueue(2);
    q.enqueue(3);
    assert.equal(q.dequeue(), 1);
    assert.deepEqual(q.toArray(), [2, 3]);

    const barrier = new CyclicBarrier(2);
    assert.equal(barrier.arrive("w1").released, false);
    const rel = barrier.arrive("w2");
    assert.equal(rel.released, true);
    assert.equal(rel.phase, 0);
    assert.equal(barrier.getState().phase, 1);
  });

  it("traces reduction, Blelloch scan, bitonic sort, and parallel merge sort", () => {
    const red = traceParallelReduction([3, 1, 4, 1, 5, 9], "sum");
    assert.equal(red.result, 23);
    assert.equal(red.work, 5);
    assert.equal(red.span, 3);

    const scan = traceBlellochScan([3, 1, 7, 0, 4, 1, 6, 3]);
    assert.deepEqual(scan.exclusivePrefix, [0, 3, 4, 11, 11, 15, 16, 22]);
    assert.deepEqual(scan.inclusivePrefix, [3, 4, 11, 11, 15, 16, 22, 25]);
    assert.equal(scan.total, 25);

    const unsorted = [7, 2, 9, 4, 3, 8, 1, 6];
    const bitonic = traceBitonicSort(unsorted);
    assert.deepEqual(bitonic.output, [1, 2, 3, 4, 6, 7, 8, 9]);

    const merged = parallelMergeSorted([1, 4, 7], [2, 4, 8]);
    assert.deepEqual(merged, [1, 2, 4, 4, 7, 8]);

    const msort = traceParallelMergeSort([5, 2, 9, 1, 5, 6]);
    assert.deepEqual(msort.output, [1, 2, 5, 5, 6, 9]);
  });
});

describe("formal_methods_edu", () => {
  it("verifies CTL safety and liveness properties on mutex Kripke structure", () => {
    const model = buildMutexKripke();
    assert.deepEqual(findDeadlockStates(model), []);

    const safety = ctl.AG(ctl.not(ctl.and(ctl.atom("c1"), ctl.atom("c2"))));
    const safeRes = checkCtl(model, safety);
    assert.equal(safeRes.holds, true);
    assert.equal(formatCtl(safety), "AG(!(c1 & c2))");

    const reachC1 = checkCtl(model, ctl.EF(ctl.atom("c1")));
    assert.equal(reachC1.holds, true);
    assert.ok(reachC1.witnessTrace && reachC1.witnessTrace.length >= 2);
  });

  it("verifies Hoare triples with wp calculus and detects invalid postconditions", () => {
    // {x >= 0} y := x + 1 {y >= 1}
    const validReport = verifyHoareTriple(
      be.cmp(">=", ae.v("x"), ae.num(0)),
      stmt.assign("y", ae.add(ae.v("x"), ae.num(1))),
      be.cmp(">=", ae.v("y"), ae.num(1)),
      { minVal: -3, maxVal: 5 }
    );
    assert.equal(validReport.allValid, true);

    // {true} x := x - 1 {x >= 0} -> invalid with counterexample
    const badReport = verifyHoareTriple(
      be.bool(true),
      stmt.assign("x", ae.sub(ae.v("x"), ae.num(1))),
      be.cmp(">=", ae.v("x"), ae.num(0)),
      { minVal: -2, maxVal: 2 }
    );
    assert.equal(badReport.allValid, false);
    assert.ok(badReport.conditions[0]?.counterexample !== undefined);
  });

  it("analyzes Petri net reachability, P-invariants, and firing traces", () => {
    const net = buildProducerConsumerNet(2);
    assert.equal(verifyPInvariant(net, { buf_full: 1, buf_empty: 1 }), true);
    assert.equal(verifyPInvariant(net, { prod_ready: 1, item_ready: 1 }), true);

    const inc = buildIncidenceMatrix(net);
    assert.equal(inc.length, net.places.length);

    const trace = simulateFiringSequence(net, ["produce", "put", "take"]);
    assert.equal(trace.length, 4);
    assert.equal(trace[3]?.buf_empty, 2);

    const reach = analyzePetriReachability(net);
    assert.equal(reach.bounded, true);
    assert.deepEqual(reach.deadlockMarkings, []);
    assert.equal(reach.deadTransitions.length, 0);
  });
});

describe("rendering_edu", () => {
  it("evaluates 2D SDF primitives, CSG ops, raymarching, and soft shadows", () => {
    const circle = sdfCircle({ x: 0, y: 0 }, 1);
    const box = sdfBox({ x: 1.2, y: 0 }, { x: 0.6, y: 0.6 });
    const scene = sdfUnion(circle, box);
    const cut = sdfSubtract(circle, sdfCircle({ x: 0.4, y: 0 }, 0.3));
    const smooth = sdfSmoothUnion(circle, box, 0.2);

    assert.ok(scene({ x: 0, y: 0 }) < 0);
    assert.ok(cut({ x: 0.4, y: 0 }) > 0);
    assert.ok(smooth({ x: 0.9, y: 0 }) <= scene({ x: 0.9, y: 0 }));

    const hit = raymarch2D(circle, { x: -4, y: 0 }, { x: 1, y: 0 });
    assert.equal(hit.hit, true);
    assert.ok(Math.abs(hit.distance - 3) < 0.02);
    const n = sdfNormal2D(circle, { x: -1, y: 0 });
    assert.ok(n.x < -0.99);

    const shadow = computeSoftShadow2D(circle, { x: 3, y: 0 }, { x: -3, y: 0 });
    assert.equal(shadow, 0);
    const grid = renderSdfFieldGrid(circle, { x: 2, y: 2 }, 16, 12, {
      minX: -2,
      maxX: 2,
      minY: -2,
      maxY: 2,
    });
    assert.equal(grid.length, 16 * 12);
  });

  it("rasterizes triangles with barycentric interpolation and z-buffer occlusion", () => {
    const bc = computeBarycentric(0, 0, 10, 0, 0, 10, 2, 2);
    assert.ok(bc !== null);
    assert.ok(Math.abs(bc.alpha + bc.beta + bc.gamma - 1) < 1e-9);

    const fb = createFramebuffer(32, 32);
    const farCount = rasterizeTriangle(
      fb,
      { x: 4, y: 4, z: 0.8, invW: 1, u: 0, v: 0, color: { r: 255, g: 0, b: 0 }, normal: { x: 0, y: 0, z: 1 } },
      { x: 28, y: 4, z: 0.8, invW: 1, u: 1, v: 0, color: { r: 255, g: 0, b: 0 }, normal: { x: 0, y: 0, z: 1 } },
      { x: 16, y: 28, z: 0.8, invW: 1, u: 0.5, v: 1, color: { r: 255, g: 0, b: 0 }, normal: { x: 0, y: 0, z: 1 } }
    );
    assert.ok(farCount > 50);

    rasterizeTriangle(
      fb,
      { x: 10, y: 8, z: 0.3, invW: 1, u: 0, v: 0, color: { r: 0, g: 255, b: 0 }, normal: { x: 0, y: 0, z: 1 } },
      { x: 22, y: 8, z: 0.3, invW: 1, u: 1, v: 0, color: { r: 0, g: 255, b: 0 }, normal: { x: 0, y: 0, z: 1 } },
      { x: 16, y: 22, z: 0.3, invW: 1, u: 0.5, v: 1, color: { r: 0, g: 255, b: 0 }, normal: { x: 0, y: 0, z: 1 } }
    );

    const center = readPixel(fb, 16, 14);
    assert.ok(center.g > center.r);
    assert.ok(center.depth < 0.5);
  });

  it("accelerates rays with BVH, tone maps, and renders small path-traced buffer", () => {
    const spheres = [
      { id: "s1", center: { x: 0, y: 0, z: 0 }, radius: 1, material: { albedo: { r: 0.8, g: 0.2, b: 0.2 } } },
      { id: "s2", center: { x: 0, y: -101, z: 0 }, radius: 100, material: { albedo: { r: 0.7, g: 0.7, b: 0.7 } } },
      { id: "light", center: { x: 2, y: 4, z: 1 }, radius: 0.8, material: { albedo: { r: 1, g: 1, b: 1 }, emission: { r: 4, g: 4, b: 3.5 } } },
    ];
    const bvh = buildBvh(spheres);
    const hit = intersectBvh(bvh, { origin: { x: 0, y: 0, z: 4 }, dir: { x: 0, y: 0, z: -1 } });
    assert.equal(hit?.sphere.id, "s1");

    const r = toneMapReinhard({ r: 2, g: 2, b: 2 });
    const a = toneMapAces({ r: 2, g: 2, b: 2 });
    assert.ok(r.r > 0 && r.r < 1);
    assert.ok(a.r > 0 && a.r < 1);

    const img = renderPathTracedImage(spheres, 8, 6, 2, 3, 19);
    assert.equal(img.length, 8 * 6 * 3);
    assert.ok(img.every((v) => v >= 0 && v <= 1));
  });
});

describe("compression_edu", () => {
  it("round-trips canonical Huffman and arithmetic entropy coders", () => {
    const sample = "studyforge scheduler spaced repetition optimization algorithms studyforge";
    const huff = canonicalHuffmanEncode(sample);
    assert.ok(huff.averageBitsPerSymbol >= huff.shannonEntropy - 1e-9);
    assert.equal(canonicalHuffmanDecode(huff.bitstring, huff.codeLengths), sample);

    const arith = arithmeticEncode("abracadabra!abracadabra!");
    assert.equal(arithmeticDecode(arith), "abracadabra!abracadabra!");
  });

  it("round-trips LZ77, LZSS, and byte-level LZ4 codecs", () => {
    const text = "ABCABCABCABC_STUDY_STUDY_STUDY_ABCABC";
    const t77 = lz77Encode(text);
    assert.equal(lz77Decode(t77), text);

    const tss = lzssEncode(text);
    assert.equal(lzssDecode(tss), text);

    const raw = new TextEncoder().encode(text.repeat(3));
    const comp = lz4CompressBytes(raw);
    const decomp = lz4DecompressBytes(comp);
    assert.ok(comp.length < raw.length);
    assert.deepEqual(decomp, raw);
  });

  it("round-trips BWT, MTF, RLE, and the full bzip2-style pipeline", () => {
    const input = "BANANA_BANDANA_BANANA_BANDANA";
    const bwt = bwtPipelineForward(input);
    assert.equal(bwtPipelineInverse(bwt.transformed, bwt.primaryIndex), input);

    const mtf = mtfEncode(bwt.transformed);
    assert.equal(mtfDecode(mtf.indices, mtf.alphabet), bwt.transformed);

    const rle = rleEncode(mtf.indices);
    assert.deepEqual(rleDecode(rle), mtf.indices);

    const archive = bwtPipelineCompress(input);
    assert.equal(bwtPipelineDecompress(archive), input);
  });
});

describe("optimization_lp_edu", () => {
  it("solves primal LP with dual simplex and satisfies strong duality", () => {
    const problem = {
      c: [3, 5],
      A: [
        [1, 0],
        [0, 2],
        [3, 2],
      ],
      b: [4, 12, 18],
    };
    const sol = solveDualSimplex(problem);
    assert.equal(sol.status, "optimal");
    assert.ok(Math.abs(sol.objective - 36) < 1e-6);
    assert.ok(Math.abs((sol.primal[0] ?? 0) - 2) < 1e-6);
    assert.ok(Math.abs((sol.primal[1] ?? 0) - 6) < 1e-6);

    const dualCheck = verifyStrongDuality(problem, sol);
    assert.equal(dualCheck.valid, true);
    assert.equal(sol.rhsSensitivity.length, 3);
  });

  it("solves 0-1 knapsack and TSP exactly via branch-and-bound", () => {
    const ks = solveKnapsackBranchBound(
      [
        { id: "a", weight: 2, value: 12 },
        { id: "b", weight: 1, value: 10 },
        { id: "c", weight: 3, value: 20 },
        { id: "d", weight: 2, value: 15 },
      ],
      5
    );
    assert.equal(ks.bestValue, 37);
    assert.ok(ks.totalWeight <= 5);

    const tsp = solveTspBranchBound([
      [0, 10, 15, 20],
      [10, 0, 35, 25],
      [15, 35, 0, 30],
      [20, 25, 30, 0],
    ]);
    assert.equal(tsp.bestCost, 80);
    assert.equal(tsp.tour.length, 4);
  });

  it("converges with log-barrier interior-point solver on a convex QP", () => {
    // minimize 0.5*(x1^2 + x2^2) - 2*x1 - x2  subject to x1>=0, x2>=0, x1+x2<=2
    const qp = solveInteriorPointBarrier(
      {
        Q: [
          [1, 0],
          [0, 1],
        ],
        c: [-2, -1],
        A: [
          [-1, 0],
          [0, -1],
          [1, 1],
        ],
        b: [0, 0, 2],
      },
      [0.5, 0.5]
    );
    assert.equal(qp.converged, true);
    assert.ok(qp.slacks.every((s) => s > 0));
    assert.ok(Math.abs((qp.x[0] ?? 0) - 1.5) < 0.02);
    assert.ok(Math.abs((qp.x[1] ?? 0) - 0.5) < 0.02);
  });
});

describe("game_ai_edu", () => {
  it("finds winning move via alpha-beta search and draws from empty Tic-Tac-Toe", () => {
    // X to play and win immediately at index 2
    const state = new TicTacToeState([1, 1, 0, -1, -1, 0, 0, 0, 0], 1);
    const res = searchAlphaBeta(state, 5);
    assert.equal(res.bestMove, 2);
    assert.equal(res.score, 1);

    const empty = new TicTacToeState();
    const drawSearch = searchAlphaBeta(empty, 9);
    assert.equal(drawSearch.score, 0);
    assert.ok(drawSearch.betaCutoffs > 0);
  });

  it("finds winning move via deterministic MCTS with UCB1 and PUCT", () => {
    const almostWin = new TicTacToeState([1, 1, 0, -1, -1, 0, 0, 0, 0], 1);
    const ucb = runMcts(almostWin, { iterations: 200, policy: "ucb1", seed: 7 });
    assert.equal(ucb.bestMove, 2);

    const puct = runMcts(almostWin, { iterations: 200, policy: "puct", seed: 7 });
    assert.equal(puct.bestMove, 2);
  });

  it("solves Gridworld MDP with Value Iteration, Q-learning, and SARSA", () => {
    const mdp = buildGridworldMdp(0.9);
    const vi = solveValueIteration(mdp);
    assert.ok((vi.values["0,0"] ?? 0) > 0);
    assert.notEqual(vi.policy["0,1"], "D"); // avoid hazard at (1,1)

    const ql = trainQLearning(mdp, "0,0", { episodes: 500, seed: 42 });
    assert.equal(ql.episodeReturns.length, 500);
    assert.ok((ql.qTable["2,1"]?.R ?? 0) > 5);

    const sarsa = trainSarsa(mdp, "0,0", { episodes: 500, seed: 43 });
    assert.equal(sarsa.episodeReturns.length, 500);
    assert.ok((sarsa.qTable["2,1"]?.R ?? 0) > 4);
  });
});

describe("study_dashboard_v2", () => {
  it("renders accessible workspace HTML with inline SVGs", () => {
    const panels = [
      {
        id: "today",
        label: "Today",
        heading: "Today's Focus",
        items: [
          { id: "t1", title: "Review Graph Theory", status: "done" as const, minutes: 45, badge: "Core" },
          { id: "t2", title: "Simplex Practice", status: "active" as const, minutes: 60 },
        ],
      },
      {
        id: "upcoming",
        label: "Upcoming",
        heading: "Next 7 Days",
        items: [{ id: "u1", title: "Midterm Prep", status: "risk" as const, minutes: 90 }],
      },
    ];
    const html = renderStudyWorkspaceHtml(panels, {
      title: "StudyForge Command Deck",
      termLabel: "Fall 2026",
      completedMinutes: 45,
      totalMinutesGoal: 180,
    });
    assert.ok(html.includes('role="tablist"'));
    assert.ok(html.includes('role="tabpanel"'));
    assert.ok(html.includes("skip-link"));
    assert.ok(renderWorkspaceRingSvg(75, "Progress").includes("75%"));
    assert.ok(renderPanelAllocationSvg(panels).includes("<svg"));
  });

  it("summarizes and exports semester binder in Markdown, CSV, and printable HTML", () => {
    const binder = {
      studentLabel: "FaiyazEnayet",
      term: "Fall 2026",
      generatedDate: "2026-12-29",
      modules: [
        {
          code: "CS-301",
          title: "Algorithms",
          credits: 3,
          completedWeeks: 10,
          totalWeeks: 14,
          currentGrade: 95,
          milestones: [
            { title: "Exam 1", dueDate: "2026-10-15", weightPct: 25, completed: true, scorePct: 94.5 },
            { title: "Final", dueDate: "2026-12-15", weightPct: 40, completed: false },
          ],
        },
        {
          code: "MATH-261",
          title: "Multivariable Calculus",
          credits: 4,
          completedWeeks: 12,
          totalWeeks: 14,
          currentGrade: 92,
          milestones: [
            { title: "Midterm", dueDate: "2026-11-01", weightPct: 30, completed: true, scorePct: 91 },
          ],
        },
      ],
    };

    const sum = summarizeSemesterBinder(binder);
    assert.equal(sum.totalCredits, 7);
    assert.equal(sum.completedMilestones, 2);
    assert.equal(sum.totalMilestones, 3);
    assert.equal(sum.upcomingMilestones.length, 1);

    const md = exportBinderMarkdown(binder);
    assert.ok(md.includes("# Fall 2026 Study Binder"));
    assert.ok(md.includes("CS-301"));

    const csv = exportBinderCsv(binder);
    assert.ok(csv.startsWith("module_code,module_title"));
    assert.equal(csv.trim().split("\n").length, 4);

    const printHtml = exportBinderPrintHtml(binder);
    assert.ok(printHtml.includes("@media print"));
    assert.ok(printHtml.includes("Multivariable Calculus"));
  });
});
