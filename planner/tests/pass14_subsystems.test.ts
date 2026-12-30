import test from "node:test";
import assert from "node:assert/strict";

import {
  RaftClusterSim,
  SingleDecreePaxos,
  ConsistentHashRing,
  LamportClock,
  tickVectorClock,
  mergeEduVectorClocks,
  compareEduVectorClocks,
  PerceptronClassifier,
  LogisticRegressionBinary,
  predictKnn,
  entropyOfLabels,
  informationGain,
  runKMeans,
  principalComponentPowerIteration,
  computeConfusionMetrics,
  computeRocAuc,
  mat3Translate,
  mat3Scale,
  applyMat3,
  mat4Translate,
  applyMat4,
  rasterizeLineBresenham,
  rasterizeCircleMidpoint,
  sampleBezierCurve,
  intersectRaySphere,
  computePhongIntensity,
  computeDft,
  computeIdft,
  windowFunction,
  convolve1D,
  movingAverageFilter,
  crossCorrelate1D,
  computeSpectrogramFrames,
  simulatePidFirstOrder,
  analyzeStepResponse,
  checkRouthStabilityQuadratic,
  checkRouthStabilityCubic,
  solveOdeEuler,
  solveOdeRk2,
  solveOdeRk4,
  integrateTrapezoid,
  integrateSimpson,
  findRootBisection,
  findRootSecant,
  permutationsCount,
  combinationsCount,
  catalanNumber,
  stirlingSecondKind,
  sievePrimes,
  eulerTotient,
  mobiusFunction,
  greedyGraphColoring,
  maxBipartiteMatching,
} from "../src/index.js";

test("distributed_edu: Raft, Paxos, consistent hashing, and logical clocks", () => {
  const raft = new RaftClusterSim(["n1", "n2", "n3"]);
  const election = raft.startElection("n1");
  assert.equal(election.elected, true);
  const repl = raft.appendAndReplicate("n1", "SET x=1");
  assert.equal(repl.committed, true);
  assert.equal(raft.getNode("n2")?.commitIndex, 0);

  const paxos = new SingleDecreePaxos(["a1", "a2", "a3"]);
  const r1 = paxos.propose(1, "alpha");
  assert.equal(r1.chosen, true);
  assert.equal(r1.chosenValue, "alpha");
  const r2 = paxos.propose(2, "beta");
  assert.equal(r2.chosen, true);
  assert.equal(r2.chosenValue, "alpha");

  const ring = new ConsistentHashRing(24);
  ring.addNode("cache-a");
  ring.addNode("cache-b");
  const dist = ring.distribution(["k1", "k2", "k3", "k4", "k5", "k6"]);
  assert.equal((dist["cache-a"] ?? 0) + (dist["cache-b"] ?? 0), 6);

  const lc = new LamportClock();
  assert.equal(lc.tick(), 1);
  assert.equal(lc.receive(5), 6);

  const v1 = tickVectorClock({}, "A");
  const v2 = mergeEduVectorClocks({}, v1, "B");
  assert.equal(compareEduVectorClocks(v1, v2), "before");
  assert.equal(compareEduVectorClocks({ A: 2, B: 0 }, { A: 0, B: 2 }), "concurrent");
});

test("ml_edu: classifiers, k-means, PCA, confusion matrix, and ROC AUC", () => {
  const data = [
    { features: [0, 0], label: 0 },
    { features: [0, 1], label: 0 },
    { features: [1, 0], label: 0 },
    { features: [1, 1], label: 1 },
  ];
  const p = new PerceptronClassifier(2, 0.2);
  p.fit(data, 20);
  assert.equal(p.predict([1, 1]), 1);
  assert.equal(p.predict([0, 0]), 0);

  const lr = new LogisticRegressionBinary(2, 0.5);
  lr.fit(data, 200, 0.001);
  assert.ok(lr.predictProbability([1, 1]) > 0.6);

  assert.equal(predictKnn(data, [0.9, 0.9], 1), 1);
  assert.equal(entropyOfLabels(["y", "y", "n", "n"]), 1);
  assert.ok(
    informationGain(
      [
        { weather: "sun", play: "yes" },
        { weather: "rain", play: "no" },
      ],
      "weather",
      "play",
    ) === 1,
  );

  const km = runKMeans([[0, 0], [0.2, 0.1], [10, 10], [10.1, 9.9]], 2, { seed: 3 });
  assert.equal(km.centroids.length, 2);
  assert.equal(km.assignments[0], km.assignments[1]);

  const pca = principalComponentPowerIteration([[1, 1], [2, 2], [3, 3], [4, 4]]);
  assert.ok(pca.eigenvalue > 2);

  const cm = computeConfusionMetrics([1, 1, 0, 0], [1, 0, 0, 1]);
  assert.equal(cm.accuracy, 0.5);
  assert.equal(computeRocAuc([0, 0, 1, 1], [0.1, 0.3, 0.7, 0.9]), 1);
});

test("graphics_edu: transforms, rasterizers, Bezier, ray-sphere, and Phong", () => {
  assert.deepEqual(applyMat3(mat3Translate(3, 4), { x: 1, y: 2 }), { x: 4, y: 6 });
  assert.deepEqual(applyMat3(mat3Scale(2, 3), { x: 2, y: 4 }), { x: 4, y: 12 });
  assert.deepEqual(applyMat4(mat4Translate(1, 2, 3), { x: 1, y: 1, z: 1 }), { x: 2, y: 3, z: 4 });

  const line = rasterizeLineBresenham(0, 0, 4, 2);
  assert.equal(line.length, 5);
  const circle = rasterizeCircleMidpoint(0, 0, 5);
  assert.ok(circle.length >= 20);

  const curve = sampleBezierCurve([{ x: 0, y: 0 }, { x: 5, y: 10 }, { x: 10, y: 0 }], 10);
  assert.equal(curve.length, 11);
  assert.deepEqual(curve[0], { x: 0, y: 0 });

  const tHit = intersectRaySphere({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: 5 }, 1);
  assert.ok(tHit !== null && Math.abs(tHit - 4) < 1e-6);

  const intensity = computePhongIntensity({
    normal: { x: 0, y: 0, z: 1 },
    lightDir: { x: 0, y: 0, z: 1 },
    viewDir: { x: 0, y: 0, z: 1 },
    ka: 0.1,
    kd: 0.6,
    ks: 0.3,
    shininess: 16,
  });
  assert.equal(intensity, 1);
});

test("signals_edu: DFT/IDFT roundtrip, windows, filters, convolution, and spectrogram", () => {
  const sig = [1, 0, -1, 0];
  const spec = computeDft(sig);
  const rec = computeIdft(spec);
  for (let i = 0; i < sig.length; i += 1) {
    assert.ok(Math.abs((rec[i] ?? 0) - sig[i]!) < 1e-6);
  }
  assert.equal(windowFunction(8, "hann").length, 8);
  assert.deepEqual(convolve1D([1, 2], [3, 4]), [3, 10, 8]);
  assert.equal(movingAverageFilter([2, 4, 6], 2)[2], 5);
  assert.equal(crossCorrelate1D([1, 2, 3], [1, 2, 3]).length, 5);
  assert.ok(computeSpectrogramFrames([1, 2, 3, 4, 5, 6, 7, 8], 4, 2).length === 3);
});

test("control_edu: PID simulation, step response, and Routh-Hurwitz stability", () => {
  const trace = simulatePidFirstOrder({
    pid: { kp: 2.5, ki: 1.2, kd: 0.1, dt: 0.05 },
    setpoint: 1,
    initialValue: 0,
    plantTau: 0.5,
    steps: 120,
  });
  assert.ok((trace.at(-1)?.measurement ?? 0) > 0.9);
  const metrics = analyzeStepResponse(trace, 1);
  assert.ok(metrics.riseTime !== null);
  assert.equal(checkRouthStabilityQuadratic(1, 3, 2), true);
  assert.equal(checkRouthStabilityCubic(1, 2, 3, 1), true);
  assert.equal(checkRouthStabilityCubic(1, 1, 1, 5), false);
});

test("numerical_methods: ODE solvers, quadrature, and root finders", () => {
  const f = (_t: number, y: number) => y;
  const exact = Math.E;
  const eul = solveOdeEuler(f, 0, 1, 1, 100).at(-1)!.y;
  const rk2 = solveOdeRk2(f, 0, 1, 1, 100).at(-1)!.y;
  const rk4 = solveOdeRk4(f, 0, 1, 1, 20).at(-1)!.y;
  assert.ok(Math.abs(rk4 - exact) < Math.abs(rk2 - exact));
  assert.ok(Math.abs(rk2 - exact) < Math.abs(eul - exact));

  const simp = integrateSimpson((x) => x * x, 0, 3, 20);
  const trap = integrateTrapezoid((x) => x * x, 0, 3, 20);
  assert.ok(Math.abs(simp - 9) < 1e-6);
  assert.ok(Math.abs(trap - 9) < 0.05);

  const b = findRootBisection((x) => x * x - 2, 1, 2);
  const s = findRootSecant((x) => x * x - 2, 1, 2);
  assert.ok(b.converged && Math.abs(b.root - Math.SQRT2) < 1e-7);
  assert.ok(s.converged && Math.abs(s.root - Math.SQRT2) < 1e-7);
});

test("discrete_math: combinatorics, number theory, coloring, and matching", () => {
  assert.equal(permutationsCount(5, 2), 20);
  assert.equal(combinationsCount(5, 2), 10);
  assert.equal(catalanNumber(4), 14);
  assert.equal(stirlingSecondKind(4, 2), 7);
  assert.deepEqual(sievePrimes(15), [2, 3, 5, 7, 11, 13]);
  assert.equal(eulerTotient(9), 6);
  assert.equal(mobiusFunction(6), 1);
  assert.equal(mobiusFunction(4), 0);

  const coloring = greedyGraphColoring(["A", "B", "C"], [["A", "B"], ["B", "C"], ["A", "C"]]);
  assert.equal(coloring.chromaticUpperBound, 3);

  const match = maxBipartiteMatching(["u1", "u2", "u3"], {
    u1: ["j1", "j2"],
    u2: ["j1"],
    u3: ["j2", "j3"],
  });
  assert.equal(match.size, 3);
});
