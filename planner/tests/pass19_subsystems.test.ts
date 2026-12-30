import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { VirtualMemorySpace } from "../src/systems_edu/virtual_mem.js";
import { JournalingFileSystem } from "../src/systems_edu/filesystem_sim.js";
import { linkObjectFiles } from "../src/systems_edu/linker_sim.js";
import { AriesWalEngine } from "../src/database_recovery_edu/aries_wal.js";
import { LsmTreeEngine } from "../src/database_recovery_edu/lsm_tree.js";
import { DistributedKvCoordinator } from "../src/database_recovery_edu/dist_txn.js";
import { DnsResolverSim } from "../src/network_protocols_edu/dns_sim.js";
import { Tls13SessionSim } from "../src/network_protocols_edu/tls_state.js";
import { Http2MultiplexerSim } from "../src/network_protocols_edu/http2_mux.js";
import { BytecodeVmWithGc } from "../src/compiler_backend_edu/vm_gc.js";
import { runPeepholeOptimize, scheduleBasicBlock } from "../src/compiler_backend_edu/peephole.js";
import { formatHmType, hmExpr, inferHmType } from "../src/compiler_backend_edu/type_infer.js";
import { BiquadFilter, ParametricEqBank, biquadFrequencyResponse, designBiquad } from "../src/dsp_audio_edu/biquad_eq.js";
import { detectPitchAutocorr, detectPitchYin, synthesizeNote } from "../src/dsp_audio_edu/synth_pitch.js";
import { computeStft, extractMfccs } from "../src/dsp_audio_edu/mfcc_stft.js";
import { buildTetrahedron } from "../src/geometry_3d_edu/half_edge.js";
import { computeEpa2D, testGjk2D } from "../src/geometry_3d_edu/collision_gjk.js";
import { delaunayTriangulate, extractVoronoiDualEdges, verifyDelaunayProperty } from "../src/geometry_3d_edu/delaunay.js";
import { fitGmmEm, predictGmmCluster } from "../src/prob_ml_edu/gmm_em.js";
import { crossValidateSvm, predictSvmLabel, trainSvmSmo } from "../src/prob_ml_edu/svm_smo.js";
import { LinUcbBandit, ThompsonBernoulliBandit, evaluateOffPolicyBandit } from "../src/prob_ml_edu/bandits_edu.js";
import { layoutForceDirected, layoutLayeredDag, renderGraphLayoutSvg } from "../src/visualization_adv/graph_layouts.js";
import { renderChoroplethGridSvg, renderSunburstSvg, renderTreemapSvg } from "../src/visualization_adv/hierarchy_charts.js";
import { exportGanttTimelineHtml, renderGanttChartSvg } from "../src/visualization_adv/timeline_export.js";

describe("systems_edu", () => {
  it("handles multi-level translation, TLB hits, and Copy-on-Write fork", () => {
    const parent = new VirtualMemorySpace();
    parent.mapPage(0x1000, true, true);
    const r1 = parent.translate(0x1040, "read");
    assert.equal(r1.ok, true);
    assert.equal(r1.tlbHit, false);
    const r2 = parent.translate(0x1080, "read");
    assert.equal(r2.tlbHit, true);

    const child = parent.forkCow();
    assert.equal(parent.getFrameForVa(0x1000), child.getFrameForVa(0x1000));
    const w = child.translate(0x1000, "write");
    assert.equal(w.ok, true);
    assert.equal(w.cowCopy, true);
    assert.notEqual(parent.getFrameForVa(0x1000), child.getFrameForVa(0x1000));
  });

  it("supports journaling file system writes and crash recovery", () => {
    const fs = new JournalingFileSystem(64, 16);
    fs.mkdir("/docs", true);
    fs.writeFile("/docs/notes.txt", "hello world from studyforge", true);
    assert.equal(fs.readFile("/docs/notes.txt"), "hello world from studyforge");
    const freeBefore = fs.getFreeBlockCount();
    fs.writeFile("/docs/tmp.txt", "uncommitted crash data", false);
    const report = fs.recoverFromJournal();
    assert.equal(report.abortedTxIds.length, 1);
    assert.equal(fs.getFreeBlockCount(), freeBefore);
  });

  it("links object files with weak/global override and PC32/ABS32 relocations", () => {
    const res = linkObjectFiles([
      {
        name: "main.o",
        text: [0, 0, 0],
        data: [0],
        bssSize: 16,
        symbols: [
          { name: "_start", section: ".text", offset: 0, size: 3, binding: "GLOBAL" },
          { name: "helper", section: "UND", offset: 0, size: 0, binding: "GLOBAL" },
        ],
        relocations: [
          { section: ".text", offset: 1, symbolName: "helper", kind: "PC32", addend: 0 },
          { section: ".data", offset: 0, symbolName: "_start", kind: "ABS32", addend: 0 },
        ],
      },
      {
        name: "weak.o",
        text: [99],
        data: [],
        bssSize: 0,
        symbols: [{ name: "helper", section: ".text", offset: 0, size: 1, binding: "WEAK" }],
        relocations: [],
      },
      {
        name: "strong.o",
        text: [42],
        data: [],
        bssSize: 0,
        symbols: [{ name: "helper", section: ".text", offset: 0, size: 1, binding: "GLOBAL" }],
        relocations: [],
      },
    ]);
    assert.equal(res.ok, true);
    assert.equal(res.relocationsApplied, 2);
    assert.equal(res.imageData[0], res.entryAddress);
    assert.equal(res.symbolTable["helper"], res.layout.textBase + 4);
  });
});

describe("database_recovery_edu", () => {
  it("recovers committed winners and undoes loser updates with ARIES CLRs", () => {
    const wal = new AriesWalEngine();
    wal.beginTx(1);
    wal.logUpdate(1, "P1", 10, 20);
    wal.commitTx(1);

    wal.beginTx(2);
    wal.logUpdate(2, "P2", 100, 200);
    // Crash before tx 2 commits

    const res = wal.recover({ P1: 10, P2: 200 }, { P1: 0, P2: 5 });
    assert.deepEqual(res.winnerTxIds, [1]);
    assert.deepEqual(res.loserTxIds, [2]);
    assert.equal(res.finalPages["P1"], 20);
    assert.equal(res.finalPages["P2"], 100);
    assert.equal(res.clrRecords.length, 1);
  });

  it("flushes, compacts, tombstones, and scans LSM-tree with Bloom filters", () => {
    const lsm = new LsmTreeEngine(4, 2);
    for (let i = 0; i < 12; i++) {
      lsm.put(`k${String(i).padStart(2, "0")}`, `v${i}`);
    }
    lsm.delete("k03");
    lsm.put("k05", "updated");
    assert.equal(lsm.get("k03"), undefined);
    assert.equal(lsm.get("k05"), "updated");
    assert.equal(lsm.get("k10"), "v10");
    assert.equal(lsm.get("missing"), undefined);
    assert.ok(lsm.getStats().compactions >= 1);
    assert.ok(lsm.scanRange("k04", "k06").length === 3);
  });

  it("commits non-conflicting 2PC txns and aborts SSI write-skew cycles", () => {
    const coord = new DistributedKvCoordinator(4);
    const t0 = coord.begin();
    coord.write(t0.txId, "alice", "on");
    coord.write(t0.txId, "bob", "on");
    assert.equal(coord.commit(t0.txId).status, "committed");

    const t1 = coord.begin();
    const t2 = coord.begin();
    coord.read(t1.txId, "alice");
    coord.read(t1.txId, "bob");
    coord.read(t2.txId, "alice");
    coord.read(t2.txId, "bob");
    coord.write(t1.txId, "alice", "off");
    coord.write(t2.txId, "bob", "off");

    assert.equal(coord.commit(t1.txId).status, "committed");
    const r2 = coord.commit(t2.txId);
    assert.equal(r2.status, "aborted");
    assert.ok(r2.abortReason?.includes("SSI"));
  });
});

describe("network_protocols_edu", () => {
  it("resolves DNS CNAME chains, caches hits, and expires TTLs", () => {
    const dns = new DnsResolverSim();
    dns.addRecord({ name: "www.studyforge.dev", type: "CNAME", value: "edge.studyforge.dev", ttl: 30 });
    dns.addRecord({ name: "edge.studyforge.dev", type: "A", value: "93.184.216.34", ttl: 30 });
    const first = dns.resolve("www.studyforge.dev", "A");
    assert.equal(first.status, "NOERROR");
    assert.equal(first.cacheHit, false);
    assert.deepEqual(first.cnameChain, ["edge.studyforge.dev"]);

    const second = dns.resolve("edge.studyforge.dev", "A");
    assert.equal(second.cacheHit, true);

    dns.advanceTime(40);
    const third = dns.resolve("edge.studyforge.dev", "A");
    assert.equal(third.cacheHit, false);
  });

  it("completes TLS 1.3 handshake and authenticates application records", () => {
    const tls = new Tls13SessionSim();
    tls.sendClientHello("api.studyforge.dev", "client_pub_1");
    tls.receiveServerHello("server_pub_1");
    tls.receiveEncryptedExtensions("h2");
    tls.receiveCertificate("CN=api.studyforge.dev");
    tls.receiveCertificateVerify("sig_abc");
    tls.receiveServerFinishedAndComplete();
    assert.equal(tls.getState(), "CONNECTED");

    const frame = tls.sealRecord("client", "GET /v1/schedule");
    assert.equal(tls.openRecord("client", frame), "GET /v1/schedule");
    assert.throws(() => tls.openRecord("client", { ...frame, authTag: "0".repeat(32) }));
  });

  it("multiplexes HTTP/2 streams with HPACK dynamic table and flow control", () => {
    const mux = new Http2MultiplexerSim(30000);
    const s1 = mux.openStream(
      [
        { name: ":method", value: "GET" },
        { name: ":path", value: "/api/plan" },
        { name: "x-client", value: "studyforge-web" },
      ],
      64,
      12000
    );
    const s2 = mux.openStream(
      [
        { name: ":method", value: "GET" },
        { name: ":path", value: "/api/plan" },
        { name: "x-client", value: "studyforge-web" },
      ],
      16,
      12000
    );
    assert.equal(s2.encodedHeaders.every((h) => h.indexed), true);
    const round = mux.flushRound(8000);
    assert.equal(round[0]?.streamId, s1.stream.id);
    assert.equal(round.length, 2);
  });
});

describe("compiler_backend_edu", () => {
  it("executes bytecode VM and performs generational mark-sweep GC", () => {
    const vm = new BytecodeVmWithGc(100);
    const res = vm.execute([
      { op: "PUSH", value: 6 },
      { op: "PUSH", value: 7 },
      { op: "MUL" },
      { op: "STORE", slot: "ans" },
      { op: "PUSH", value: 999 },
      { op: "POP" },
      { op: "LOAD", slot: "ans" },
      { op: "HALT" },
    ]);
    assert.equal(res.top?.kind === "num" ? res.top.value : 0, 42);
    const minor = vm.collectMinor(2);
    assert.ok(minor.swept >= 1);
    const full = vm.collectFull();
    assert.equal(full.liveAfter, 1);
  });

  it("applies peephole identities, strength reduction, and instruction scheduling", () => {
    const opt = runPeepholeOptimize([
      { op: "LOADI", dst: "r1", imm: 4 },
      { op: "ADDI", dst: "r2", a: "r1", imm: 3 },
      { op: "MULI", dst: "r3", a: "r2", imm: 2 },
      { op: "MOV", dst: "r3", src: "r3" },
      { op: "MULI", dst: "r4", a: "r5", imm: 8 },
    ]);
    assert.equal(opt.optimized.length, 4);
    assert.equal(opt.optimized[3]?.op, "SHLI");

    const sched = scheduleBasicBlock([
      { op: "MULI", dst: "t1", a: "a", imm: 3 },
      { op: "ADDI", dst: "t2", a: "t1", imm: 1 },
      { op: "LOADI", dst: "t3", imm: 5 },
      { op: "ADDI", dst: "t4", a: "b", imm: 2 },
    ]);
    assert.ok(sched.cyclesAfter <= sched.cyclesBefore);
  });

  it("infers Hindley-Milner principal types and let-polymorphism", () => {
    // let id = \x. x in if (id true) (id 42) 0  :  Int
    const expr = hmExpr.letIn(
      "id",
      hmExpr.lam("x", hmExpr.v("x")),
      hmExpr.ifElse(
        hmExpr.app(hmExpr.v("id"), hmExpr.bool(true)),
        hmExpr.app(hmExpr.v("id"), hmExpr.int(42)),
        hmExpr.int(0)
      )
    );
    assert.equal(formatHmType(inferHmType(expr)), "Int");
    const compose = hmExpr.lam(
      "f",
      hmExpr.lam("g", hmExpr.lam("x", hmExpr.app(hmExpr.v("f"), hmExpr.app(hmExpr.v("g"), hmExpr.v("x")))))
    );
    assert.ok(formatHmType(inferHmType(compose)).includes("->"));
  });
});

describe("dsp_audio_edu", () => {
  it("designs RBJ biquad filters and evaluates frequency response", () => {
    const sr = 16000;
    const lp = designBiquad("lowpass", sr, 1000);
    const low = biquadFrequencyResponse(lp, sr, 100);
    const high = biquadFrequencyResponse(lp, sr, 6000);
    assert.ok(low.magnitudeDb > high.magnitudeDb + 15);

    const filter = new BiquadFilter(lp);
    const out = filter.processBuffer([1, 0, 0, 0, 0, 0, 0, 0]);
    assert.equal(out.length, 8);

    const eq = new ParametricEqBank([designBiquad("peaking", sr, 1000, 1.5, 6)]);
    assert.ok(eq.combinedResponseDb(sr, 1000) > 5);
  });

  it("synthesizes ADSR notes and detects pitch with YIN and autocorrelation", () => {
    const sr = 8000;
    const sig = synthesizeNote("sine", 440, sr, 0.1, {
      attackSec: 0.005,
      decaySec: 0.01,
      sustainLevel: 0.8,
      releaseSec: 0.01,
    });
    const slice = sig.slice(200, 700);
    const yin = detectPitchYin(slice, sr);
    const ac = detectPitchAutocorr(slice, sr);
    assert.ok(yin.frequencyHz !== null && Math.abs(yin.frequencyHz - 440) < 10);
    assert.ok(ac.frequencyHz !== null && Math.abs(ac.frequencyHz - 440) < 15);
  });

  it("computes STFT frames and extracts MFCC vectors", () => {
    const sr = 8000;
    const sig = synthesizeNote("saw", 220, sr, 0.05);
    const stft = computeStft(sig, 64, 32);
    assert.ok(stft.length >= 4);
    const mfccs = extractMfccs(sig, sr, { frameSize: 64, hopSize: 32, numMelFilters: 12, numCoeffs: 8 });
    assert.equal(mfccs.length, stft.length);
    assert.equal(mfccs[0]?.length, 8);
  });
});

describe("geometry_3d_edu", () => {
  it("builds closed half-edge tetrahedron and preserves Euler characteristic on subdivision", () => {
    const tet = buildTetrahedron();
    assert.equal(tet.isClosedManifold(), true);
    assert.equal(tet.eulerCharacteristic(), 2);
    assert.equal(tet.computeVertexNormals().length, 4);

    const sub = tet.subdivideLoop();
    assert.equal(sub.faceCount, 16);
    assert.equal(sub.isClosedManifold(), true);
    assert.equal(sub.eulerCharacteristic(), 2);
  });

  it("detects convex intersection and penetration depth via GJK and EPA", () => {
    const a = [
      { x: 0, y: 0 },
      { x: 2, y: 0 },
      { x: 2, y: 2 },
      { x: 0, y: 2 },
    ];
    const bHit = [
      { x: 1.5, y: 0 },
      { x: 3.5, y: 0 },
      { x: 3.5, y: 2 },
      { x: 1.5, y: 2 },
    ];
    const bMiss = [
      { x: 5, y: 0 },
      { x: 7, y: 0 },
      { x: 7, y: 2 },
      { x: 5, y: 2 },
    ];
    assert.equal(testGjk2D(a, bHit).intersects, true);
    assert.equal(testGjk2D(a, bMiss).intersects, false);

    const epa = computeEpa2D(a, bHit);
    assert.equal(epa.intersects, true);
    assert.ok(Math.abs(epa.depth - 0.5) < 0.05);
  });

  it("triangulates points with Bowyer-Watson Delaunay and extracts Voronoi dual edges", () => {
    const pts = [
      { x: 0, y: 0 },
      { x: 4, y: 0 },
      { x: 4, y: 4 },
      { x: 0, y: 4 },
      { x: 2, y: 1.8 },
    ];
    const tris = delaunayTriangulate(pts);
    assert.equal(tris.length, 4);
    assert.equal(verifyDelaunayProperty(pts, tris), true);
    const vor = extractVoronoiDualEdges(tris);
    assert.ok(vor.length >= 2);
  });
});

describe("prob_ml_edu", () => {
  it("fits a 2-component GMM via EM with monotone log-likelihood increase", () => {
    const data = [
      [-5, -5], [-4.8, -5.2], [-5.3, -4.9], [-4.7, -4.6], [-5.1, -5.1],
      [5, 5], [5.2, 4.8], [4.9, 5.3], [4.8, 4.7], [5.1, 5.2],
    ];
    const res = fitGmmEm(data, 2, { maxIterations: 30, seed: 5 });
    assert.equal(res.components.length, 2);
    assert.ok(res.logLikelihoodHistory[res.logLikelihoodHistory.length - 1]! >= res.logLikelihoodHistory[0]! - 1e-6);
    assert.notEqual(predictGmmCluster(res.components, [-5, -5]), predictGmmCluster(res.components, [5, 5]));
  });

  it("trains linear SVM via SMO and runs k-fold cross-validation", () => {
    const X = [
      [-2, -2], [-1.5, -2.5], [-2.5, -1], [-1, -1.5],
      [2, 2], [2.5, 1.5], [1.5, 2.5], [1.8, 1.2],
    ];
    const y = [-1, -1, -1, -1, 1, 1, 1, 1];
    const model = trainSvmSmo(X, y, { C: 2, maxPasses: 30 });
    assert.equal(predictSvmLabel(model, [-2, -2]), -1);
    assert.equal(predictSvmLabel(model, [2, 2]), 1);
    assert.ok(model.supportVectors.length >= 1);

    const cv = crossValidateSvm(X, y, 4, { C: 2 });
    assert.ok(cv.meanAccuracy >= 0.75);
  });

  it("runs LinUCB, Thompson Sampling, and IPS/DR off-policy estimators", () => {
    const lin = new LinUcbBandit(2, 2, 0.3);
    for (let t = 0; t < 20; t++) {
      const ctx = [1, 0.5];
      const pick = lin.selectArm(ctx);
      lin.update(pick.arm, ctx, pick.arm === 1 ? 1 : 0);
    }
    assert.equal(lin.selectArm([1, 0.5]).arm, 1);

    const ts = new ThompsonBernoulliBandit(2, 11);
    for (let i = 0; i < 30; i++) {
      ts.update(0, 0);
      ts.update(1, 1);
    }
    const means = ts.getPosteriorMeans();
    assert.ok(means[1]! > means[0]!);

    const ope = evaluateOffPolicyBandit([
      { action: 1, reward: 1, loggingProb: 0.5, targetProb: 1.0, estimatedRewardTarget: 0.8, estimatedRewardAction: 0.8 },
      { action: 0, reward: 0, loggingProb: 0.5, targetProb: 0.0, estimatedRewardTarget: 0.8, estimatedRewardAction: 0.2 },
    ]);
    assert.equal(ope.ipsEstimate, 1.0);
    assert.ok(ope.drEstimate > 0.5);
  });
});

describe("visualization_adv", () => {
  it("computes force-directed and layered DAG SVG layouts", () => {
    const nodes = [{ id: "A" }, { id: "B" }, { id: "C" }, { id: "D" }];
    const edges = [
      { from: "A", to: "B" },
      { from: "A", to: "C" },
      { from: "B", to: "D" },
      { from: "C", to: "D" },
    ];
    const fd = layoutForceDirected(nodes, edges);
    const dag = layoutLayeredDag(nodes, edges);
    assert.equal(fd.nodes.length, 4);
    assert.equal(dag.nodes.find((n) => n.id === "D")?.layer, 2);
    assert.ok(renderGraphLayoutSvg(dag).includes("<svg"));
  });

  it("renders treemap, sunburst, choropleth grid, and Gantt HTML/SVG", () => {
    const tm = renderTreemapSvg([
      { id: "cs", label: "Algorithms", value: 120 },
      { id: "math", label: "Linear Alg", value: 90 },
    ]);
    assert.ok(tm.includes("<rect"));

    const sb = renderSunburstSvg([
      {
        id: "stem",
        label: "STEM",
        children: [
          { id: "a", label: "CS", value: 60 },
          { id: "b", label: "Math", value: 40 },
        ],
      },
    ]);
    assert.ok(sb.includes("<path"));

    const ch = renderChoroplethGridSvg([[0, 2, 5], [1, 4, 3]]);
    assert.ok(ch.includes("<rect"));

    const gantt = renderGanttChartSvg([
      { id: "1", label: "Review Lectures", startDay: 0, durationDays: 5, progressPct: 80 },
      { id: "2", label: "Midterm", startDay: 5, durationDays: 0, milestone: true },
    ]);
    assert.ok(gantt.includes("<polygon"));
    assert.ok(exportGanttTimelineHtml([{ id: "1", label: "Prep", startDay: 0, durationDays: 3 }]).includes("<!DOCTYPE html>"));
  });
});
