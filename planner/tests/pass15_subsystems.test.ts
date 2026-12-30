import test from "node:test";
import assert from "node:assert/strict";

import {
  QuantumStatevector,
  simulateGroverSearch,
  forwardKinematics2Link,
  inverseKinematics2Link,
  KalmanFilter1D,
  integrateDifferentialDrive,
  planGridAStar,
  shannonEntropyBits,
  klDivergenceBits,
  jsDivergenceBits,
  bscCapacityBits,
  becCapacityBits,
  buildHuffmanCodes,
  encodeHuffman,
  decodeHuffman,
  lzwCompress,
  lzwDecompress,
  priceBond,
  blackScholesMerton,
  binomialOptionPrice,
  historicalVarCvar,
  trainBpe,
  encodeBpeWord,
  BigramLaplaceLm,
  viterbiPosTag,
  computeStationaryDistribution,
  analyzeMm1Queue,
  simulateGeometricBrownianMotion,
  sampleMetropolisHastings,
  convexHullMonotoneChain,
  segmentsIntersect,
  pointInPolygon,
  KdTree2D,
} from "../src/index.js";

test("quantum_edu: Bell state, Bloch sphere, Grover search, and measurement sampling", () => {
  const sv = new QuantumStatevector(2).h(0).cnot(0, 1);
  const probs = sv.probabilities();
  assert.ok(Math.abs((probs[0] ?? 0) - 0.5) < 1e-6);
  assert.ok(Math.abs((probs[3] ?? 0) - 0.5) < 1e-6);

  const counts = sv.sampleMeasurements(200, 11);
  assert.equal((counts["00"] ?? 0) + (counts["11"] ?? 0), 200);

  const bloch = QuantumStatevector.blochCoordinatesSingleQubit({ re: 1, im: 0 }, { re: 0, im: 0 });
  assert.deepEqual(bloch, { x: 0, y: 0, z: 1 });

  const grover = simulateGroverSearch(3, 5);
  assert.equal(grover.topState, 5);
  assert.ok(grover.topProbability > 0.9);
});

test("robotics_edu: 2-link FK/IK, Kalman filter, diff-drive, and A* grid", () => {
  const fk = forwardKinematics2Link(1, 1, Math.PI / 4, Math.PI / 4);
  const ik = inverseKinematics2Link(1, 1, fk.endX, fk.endY);
  assert.equal(ik.reachable, true);
  const fkCheck = forwardKinematics2Link(1, 1, ik.theta1Rad, ik.theta2Rad);
  assert.ok(Math.abs(fkCheck.endX - fk.endX) < 1e-3);

  const kf = new KalmanFilter1D(0, 1, 0.1, 0.5);
  kf.predict(1);
  const est = kf.update(1.2);
  assert.ok(est > 0.8 && est < 1.3);

  const odom = integrateDifferentialDrive({ x: 0, y: 0, theta: 0 }, 0.5, [
    { vLeft: 1, vRight: 1, dt: 2 },
  ]);
  assert.equal(odom.at(-1)?.x, 2);

  const plan = planGridAStar(
    [
      [0, 0, 0],
      [1, 1, 0],
      [0, 0, 0],
    ],
    { row: 0, col: 0 },
    { row: 2, col: 0 },
  );
  assert.equal(plan.found, true);
  assert.equal(plan.path.length, 7);
});

test("info_theory: entropy, divergences, capacity, Huffman, and LZW", () => {
  assert.equal(shannonEntropyBits([0.5, 0.5]), 1);
  assert.equal(klDivergenceBits([0.5, 0.5], [0.5, 0.5]), 0);
  assert.ok(jsDivergenceBits([1, 0], [0, 1]) > 0.9);
  assert.equal(bscCapacityBits(0.5), 0);
  assert.equal(becCapacityBits(0.25), 0.75);

  const text = "abracadabraabracadabra";
  const codes = buildHuffmanCodes(text);
  const encoded = encodeHuffman(text, codes);
  assert.equal(decodeHuffman(encoded, codes), text);

  const comp = lzwCompress("TOBEORNOTTOBEORTOBEORNOT");
  assert.equal(lzwDecompress(comp), "TOBEORNOTTOBEORTOBEORNOT");
});

test("finance_quant: bonds, BSM Greeks, binomial tree, and VaR/CVaR", () => {
  const bond = priceBond({
    faceValue: 1000,
    couponRate: 0.05,
    yieldToMaturity: 0.05,
    yearsToMaturity: 5,
  });
  assert.ok(Math.abs(bond.price - 1000) < 0.1);
  assert.ok(bond.modifiedDuration > 0 && bond.convexity > 0);

  const call = blackScholesMerton({
    spot: 100,
    strike: 100,
    timeYears: 1,
    riskFreeRate: 0.05,
    volatility: 0.2,
    optionType: "call",
  });
  const binCall = binomialOptionPrice({
    spot: 100,
    strike: 100,
    timeYears: 1,
    riskFreeRate: 0.05,
    volatility: 0.2,
    steps: 80,
    optionType: "call",
  });
  assert.ok(Math.abs(call.price - binCall) < 0.25);

  const risk = historicalVarCvar([-0.1, -0.05, -0.02, 0.01, 0.03, 0.04], 0.85);
  assert.ok(risk.cvarLoss >= risk.varLoss);
});

test("nlp_edu: BPE, bigram Laplace LM, and Viterbi POS tagging", () => {
  const model = trainBpe(["low low low lower lowest", "new newer widest"], 6);
  assert.ok(model.merges.length > 0);
  assert.ok(encodeBpeWord("low", model).length <= 4);

  const lm = new BigramLaplaceLm();
  lm.fit([["the", "cat", "sat"], ["the", "dog", "ran"]]);
  assert.ok(lm.prob("the", "cat") > lm.prob("the", "ran"));
  assert.ok(lm.perplexity(["the", "cat"]) > 0);

  const tags = viterbiPosTag(
    ["the", "cat"],
    ["DET", "N"],
    { DET: 0.9, N: 0.1 },
    { DET: { DET: 0.1, N: 0.9 }, N: { DET: 0.5, N: 0.5 } },
    { DET: { the: 0.9, cat: 0.01 }, N: { the: 0.01, cat: 0.9 } },
  );
  assert.deepEqual(tags, ["DET", "N"]);
});

test("probability_stochastic: Markov chain, M/M/1, GBM, and MCMC", () => {
  const stat = computeStationaryDistribution([[0.7, 0.3], [0.4, 0.6]]);
  assert.ok(Math.abs((stat[0] ?? 0) - 4 / 7) < 0.01);

  const q = analyzeMm1Queue(2, 4);
  assert.equal(q.stable, true);
  assert.equal(q.utilization, 0.5);
  assert.equal(q.avgInSystem, 1);

  const gbm = simulateGeometricBrownianMotion({ s0: 100, mu: 0.05, sigma: 0.2, dt: 0.01, steps: 20 });
  assert.equal(gbm.length, 21);

  const mcmc = sampleMetropolisHastings({
    logTargetPdf: (x) => -0.5 * x * x,
    initialX: 0,
    proposalStd: 1,
    samples: 300,
    seed: 17,
  });
  assert.equal(mcmc.chain.length, 300);
  assert.ok(mcmc.acceptanceRate > 0.2);
});

test("geometry_comp: convex hull, segment intersect, point-in-polygon, and KD-tree", () => {
  const hull = convexHullMonotoneChain([
    { x: 0, y: 0 },
    { x: 4, y: 0 },
    { x: 4, y: 4 },
    { x: 0, y: 4 },
    { x: 2, y: 2 },
  ]);
  assert.equal(hull.length, 4);
  assert.equal(
    segmentsIntersect({ x: 0, y: 0 }, { x: 4, y: 4 }, { x: 0, y: 4 }, { x: 4, y: 0 }),
    true,
  );
  assert.equal(pointInPolygon({ x: 2, y: 2 }, hull), true);
  assert.equal(pointInPolygon({ x: 5, y: 5 }, hull), false);

  const kd = new KdTree2D([
    { x: 0, y: 0 },
    { x: 5, y: 5 },
    { x: 10, y: 1 },
  ]);
  const nn = kd.nearest({ x: 4.8, y: 5.1 });
  assert.deepEqual(nn?.point, { x: 5, y: 5 });
});
