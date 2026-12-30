import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { SeededRng } from "../src/core/prng.js";
import { encodeUtf8 } from "../src/core/crypto.js";

import {
  discretizeForwardEuler,
  isControllable,
  isObservable,
  matInverse,
  matMul,
  simulateContinuousLqr,
  simulateDiscreteLqr,
  solveCare,
  solveDare,
} from "../src/robotics_control_edu/lqr_riccati.js";
import {
  computePoseNees,
  createEkfSlamState,
  ekfLocalizeKnownMap,
  ekfPredict,
  ekfUpdate,
  getEstimatedLandmarks,
  getEstimatedPose,
  observeLandmark,
  wrapAngle,
} from "../src/robotics_control_edu/ekf_slam.js";
import {
  buildNaturalCubicSpline,
  evalSpline1D,
  fitSplineTrajectory,
  pathLength,
  planPotentialFieldPath,
  pointClearance,
  sampleSplineTrajectory,
  smoothPolyline,
} from "../src/robotics_control_edu/trajectory_opt.js";

import {
  base64UrlDecode,
  base64UrlEncode,
  buildAuthorizationUrl,
  createPkcePair,
  exchangeAuthCodeWithPkce,
  hmacSha256,
  isValidCodeVerifier,
  signJwtHs256,
  verifyJwtHs256,
  verifyPkceChallenge,
  type AuthCodeRecord,
} from "../src/security_protocols_edu/oauth_jwt.js";
import {
  ASN1_TAG,
  decodeAsn1Time,
  decodeOid,
  derInteger,
  derSequence,
  derTlv,
  derUtf8String,
  parseCompactDerCertSummary,
  parseDerNode,
  validateCertificateChain,
  type X509Certificate,
} from "../src/security_protocols_edu/cert_chain.js";
import {
  exponentialMechanism,
  gaussianMechanism,
  gaussianSigma,
  laplaceMechanism,
  laplaceScale,
  noisyHistogram,
  PrivacyAccountant,
} from "../src/security_protocols_edu/diff_privacy.js";
import {
  base32Decode,
  base32Encode,
  buildOtpAuthUri,
  generateHotpSha256,
  generateTotpSha256,
  verifyTotpSha256,
} from "../src/security_protocols_edu/totp_hotp.js";

import {
  computeConservation,
  createTwoBodyCircularOrbit,
  shiftToCenterOfMassFrame,
  simulateNBody,
} from "../src/simulation_science_edu/nbody_verlet.js";
import {
  computeWaveEnergy,
  createGrid2D,
  gridGet,
  gridSet,
  heatCflNumber,
  solveHeat2DExplicit,
  solveHeat2DImplicit,
  solveWave2DExplicit,
  waveCourantNumber,
} from "../src/simulation_science_edu/pde_fd.js";
import {
  computeEpidemicMetrics,
  simulateGrayScott,
  simulateSeir,
  simulateSir,
  sisEndemicFraction,
} from "../src/simulation_science_edu/epidemic_rd.js";

import {
  computeReachableAllocs,
  findReferencingPointers,
  getPointsToList,
  queryAlias,
  solveAndersenPointsTo,
} from "../src/compiler_analysis_edu/points_to.js";
import {
  analyzeAvailableExpressions,
  analyzeLiveness,
  analyzeReachingDefinitions,
  snapshotDataflowSets,
  type DataflowCfg,
} from "../src/compiler_analysis_edu/dataflow.js";
import {
  computeDominatorSets,
  findBackEdges,
  findLicmCandidates,
  findNaturalLoops,
} from "../src/compiler_analysis_edu/loop_opt.js";

describe("pass20: robotics_control_edu", () => {
  it("solves DARE and stabilizes a discrete double integrator", () => {
    const a = [
      [1, 1],
      [0, 1],
    ];
    const b = [[0.5], [1]];
    const c = [[1, 0]];
    const q = [
      [1, 0],
      [0, 1],
    ];
    const r = [[1]];

    assert.equal(isControllable(a, b), true);
    assert.equal(isObservable(a, c), true);

    const invCheck = matMul(a, matInverse(a));
    assert.ok(Math.abs(invCheck[0]![0]! - 1) < 1e-9);
    assert.ok(Math.abs(invCheck[0]![1]!) < 1e-9);

    const res = solveDare(a, b, q, r);
    assert.equal(res.converged, true);
    assert.ok(res.residualNorm < 1e-8);

    const trace = simulateDiscreteLqr(a, b, q, r, res.gainK, [5, -2], 30);
    const finalState = trace.states[trace.states.length - 1]!;
    assert.ok(Math.hypot(finalState[0]!, finalState[1]!) < 0.05);
    assert.ok(trace.cost > 0);
  });

  it("solves CARE and stabilizes a continuous-time damped oscillator", () => {
    const a = [
      [0, 1],
      [-2, -0.5],
    ];
    const b = [[0], [1]];
    const q = [
      [10, 0],
      [0, 1],
    ];
    const r = [[1]];

    const care = solveCare(a, b, q, r, { dt: 0.01, maxSteps: 10000, tol: 1e-7 });
    assert.equal(care.converged, true);
    assert.ok(care.gainK[0]![0]! > 0);

    const { ad, bd } = discretizeForwardEuler(a, b, 0.05);
    assert.equal(ad.length, 2);
    assert.equal(bd.length, 2);

    const sim = simulateContinuousLqr(a, b, q, r, care.gainK, [2, 0], 0.02, 400);
    const last = sim.states[sim.states.length - 1]!;
    assert.ok(Math.hypot(last[0]!, last[1]!) < 0.05);
  });

  it("runs EKF-SLAM initialization, gating, updates, and known-map localization", () => {
    assert.ok(Math.abs(wrapAngle(3 * Math.PI) - Math.PI) < 1e-9);
    const landmarks = [
      { id: 1, x: 4, y: 1 },
      { id: 2, x: 2, y: 5 },
    ];
    const cfg = {
      motionNoise: [0.02, 0.02, 0.01] as const,
      obsNoise: [0.05, 0.03] as const,
      mahalanobisGate: 20,
    };

    const slam = createEkfSlamState({ x: 0, y: 0, theta: 0 });
    const truePose = { x: 0, y: 0, theta: 0 };
    const initObs = landmarks.map((lm) => observeLandmark(truePose, lm));
    const s0 = ekfUpdate(slam, initObs, cfg);
    assert.equal(s0.initializedLandmarks, 2);

    ekfPredict(slam, { v: 1.0, omega: 0.0, dt: 0.5 }, cfg);
    const movedTrue = { x: 0.5, y: 0, theta: 0 };
    const obs1 = landmarks.map((lm) => observeLandmark(movedTrue, lm));
    const s1 = ekfUpdate(slam, obs1, cfg);
    assert.equal(s1.updatedLandmarks, 2);

    // Outlier observation should be gated out
    const outlier = ekfUpdate(slam, [{ landmarkId: 1, range: 50, bearing: 1.5 }], cfg);
    assert.equal(outlier.gatedOutLandmarks, 1);

    const estPose = getEstimatedPose(slam);
    assert.ok(Math.hypot(estPose.x - movedTrue.x, estPose.y - movedTrue.y) < 0.2);
    assert.ok(computePoseNees(estPose, movedTrue, slam.cov) < 20);
    assert.equal(getEstimatedLandmarks(slam).length, 2);

    const loc = ekfLocalizeKnownMap(
      { x: 0.7, y: 0.15, theta: 0.05 },
      [
        [0.5, 0, 0],
        [0, 0.5, 0],
        [0, 0, 0.2],
      ],
      obs1,
      landmarks,
      cfg.obsNoise,
    );
    assert.equal(loc.updates, 2);
    assert.ok(Math.hypot(loc.pose.x - movedTrue.x, loc.pose.y - movedTrue.y) < 0.25);
  });

  it("plans potential-field paths, smooths polylines, and fits natural cubic splines", () => {
    const spline = buildNaturalCubicSpline([0, 1, 2, 3], [0, 2, 1, 3]);
    assert.ok(Math.abs(evalSpline1D(spline, 0).value - 0) < 1e-9);
    assert.ok(Math.abs(evalSpline1D(spline, 1).value - 2) < 1e-9);
    assert.ok(Math.abs(evalSpline1D(spline, 0).secondDeriv) < 1e-9);
    assert.ok(Math.abs(evalSpline1D(spline, 3).secondDeriv) < 1e-9);

    const traj = fitSplineTrajectory(
      [
        { x: 0, y: 0 },
        { x: 2, y: 1 },
        { x: 4, y: 0 },
        { x: 6, y: 2 },
      ],
      2.0,
    );
    const samples = sampleSplineTrajectory(traj, 21);
    assert.equal(samples.length, 21);
    assert.ok(samples.every((s) => Number.isFinite(s.curvature) && s.speed > 0));

    const obstacles = [{ x: 2.5, y: 0.0, radius: 0.6 }];
    const plan = planPotentialFieldPath(
      { x: 0, y: 0 },
      { x: 5, y: 0 },
      obstacles,
      {
        attractiveGain: 1.0,
        repulsiveGain: 0.8,
        influenceRadius: 1.4,
        stepSize: 0.1,
        goalTolerance: 0.2,
        maxSteps: 300,
      },
    );
    assert.equal(plan.reachedGoal, true);
    assert.ok(plan.minClearance > 0);
    assert.ok(pointClearance({ x: 0, y: 0 }, obstacles) > 1.0);

    const smoothed = smoothPolyline(plan.path, obstacles, 0.05);
    assert.ok(smoothed.length <= plan.path.length);
    assert.ok(pathLength(smoothed) <= pathLength(plan.path) + 1e-6);
  });
});

describe("pass20: security_protocols_edu", () => {
  it("validates RFC 4231-style HMAC-SHA256, PKCE S256, and JWT HS256 flows", () => {
    const raw = encodeUtf8("studyforge-pkce-test-payload");
    assert.deepEqual(base64UrlDecode(base64UrlEncode(raw)), raw);

    // RFC 4231 test case 2: key = "Jefe", data = "what do ya want for nothing?"
    const mac = hmacSha256(encodeUtf8("Jefe"), encodeUtf8("what do ya want for nothing?"));
    const hex = Array.from(mac)
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    assert.equal(hex, "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843");

    const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
    assert.equal(isValidCodeVerifier(verifier), true);
    const pkce = createPkcePair(verifier);
    assert.equal(pkce.codeChallenge, "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
    assert.equal(verifyPkceChallenge(verifier, pkce.codeChallenge, "S256"), true);
    assert.equal(verifyPkceChallenge(verifier + "x", pkce.codeChallenge, "S256"), false);

    const authUrl = buildAuthorizationUrl({
      authorizeEndpoint: "https://auth.example.edu/authorize",
      clientId: "studyforge-web",
      redirectUri: "https://studyforge.example.edu/callback",
      scope: ["openid", "profile"],
      state: "xyz123",
      codeChallenge: pkce.codeChallenge,
    });
    assert.ok(authUrl.includes("code_challenge_method=S256"));

    const record: AuthCodeRecord = {
      code: "code-123",
      clientId: "studyforge-web",
      redirectUri: "https://studyforge.example.edu/callback",
      codeChallenge: pkce.codeChallenge,
      codeChallengeMethod: "S256",
      scope: ["openid", "profile"],
      subject: "student-42",
      expiresAtSec: 2000,
      used: false,
    };

    const ex = exchangeAuthCodeWithPkce(
      record,
      {
        code: "code-123",
        clientId: "studyforge-web",
        redirectUri: "https://studyforge.example.edu/callback",
        codeVerifier: verifier,
        nowSec: 1500,
      },
      "super-secret-key",
      600,
    );
    assert.equal(ex.ok, true);
    assert.ok(ex.accessToken);

    // Replay must fail
    const replay = exchangeAuthCodeWithPkce(
      record,
      {
        code: "code-123",
        clientId: "studyforge-web",
        redirectUri: "https://studyforge.example.edu/callback",
        codeVerifier: verifier,
        nowSec: 1501,
      },
      "super-secret-key",
    );
    assert.equal(replay.ok, false);

    const jwt = signJwtHs256(
      { sub: "alice", iss: "https://auth.example.edu", aud: "api", iat: 1000, exp: 2000 },
      "my-hs256-secret",
      { kid: "key-1" },
    );
    assert.equal(
      verifyJwtHs256(jwt, "my-hs256-secret", {
        nowSec: 1500,
        issuer: "https://auth.example.edu",
        audience: "api",
      }).valid,
      true,
    );
    assert.equal(verifyJwtHs256(jwt, "wrong-secret", { nowSec: 1500 }).valid, false);
    assert.equal(verifyJwtHs256(jwt, "my-hs256-secret", { nowSec: 2500 }).valid, false);
  });

  it("parses ASN.1 DER structures and validates X.509 certificate chains", () => {
    const oidBytes = Uint8Array.from([0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x0b]);
    assert.equal(decodeOid(oidBytes), "1.2.840.113549.1.1.11");

    const derCert = derSequence([
      derInteger(42),
      derUtf8String("CN=leaf.example.edu"),
      derUtf8String("CN=Intermediate CA"),
      derTlv(ASN1_TAG.UTC_TIME, encodeUtf8("250101000000Z")),
      derTlv(ASN1_TAG.GENERALIZED_TIME, encodeUtf8("20300101000000Z")),
      derTlv(ASN1_TAG.OID, oidBytes),
    ]);
    const node = parseDerNode(derCert);
    assert.equal(node.tag, ASN1_TAG.SEQUENCE);
    assert.equal(decodeAsn1Time(node.children[3]!).getUTCFullYear(), 2025);

    const summary = parseCompactDerCertSummary(derCert);
    assert.equal(summary.serial, 42);
    assert.equal(summary.subject, "CN=leaf.example.edu");
    assert.equal(summary.signatureOid, "1.2.840.113549.1.1.11");

    const nowMs = Date.UTC(2026, 6, 1);
    const root: X509Certificate = {
      serialNumber: "1",
      subject: "CN=Root CA",
      issuer: "CN=Root CA",
      notBeforeMs: Date.UTC(2020, 0, 1),
      notAfterMs: Date.UTC(2035, 0, 1),
      isCa: true,
      keyUsage: ["keyCertSign"],
      fingerprint: "fp-root",
    };
    const inter: X509Certificate = {
      serialNumber: "2",
      subject: "CN=Intermediate CA",
      issuer: "CN=Root CA",
      notBeforeMs: Date.UTC(2024, 0, 1),
      notAfterMs: Date.UTC(2030, 0, 1),
      isCa: true,
      pathLenConstraint: 0,
      keyUsage: ["keyCertSign"],
      fingerprint: "fp-inter",
    };
    const leaf: X509Certificate = {
      serialNumber: "3",
      subject: "CN=*.example.edu",
      issuer: "CN=Intermediate CA",
      notBeforeMs: Date.UTC(2025, 0, 1),
      notAfterMs: Date.UTC(2028, 0, 1),
      isCa: false,
      keyUsage: ["digitalSignature"],
      dnsNames: ["*.example.edu"],
      fingerprint: "fp-leaf",
    };

    const ok = validateCertificateChain([leaf, inter, root], {
      nowMs,
      trustedRoots: [root],
      expectedHostname: "api.example.edu",
    });
    assert.equal(ok.valid, true);
    assert.equal(ok.trustAnchor, "CN=Root CA");

    const badHost = validateCertificateChain([leaf, inter, root], {
      nowMs,
      trustedRoots: [root],
      expectedHostname: "a.b.example.edu",
    });
    assert.equal(badHost.valid, false);
  });

  it("computes DP mechanisms and tracks composition budgets", () => {
    const rng = new SeededRng(2026);
    assert.equal(laplaceScale(2, 0.5), 4);
    assert.ok(gaussianSigma(1, 1, 1e-5) > 4.0);

    const lap = laplaceMechanism(100, 1, 0.5, rng);
    assert.ok(Number.isFinite(lap.noisyValue));
    const gauss = gaussianMechanism(100, 1, 1.0, 1e-5, rng);
    assert.ok(Number.isFinite(gauss.noisyValue));

    const exp = exponentialMechanism(["a", "b", "c"], [1, 10, 2], 1, 1.0, rng);
    assert.ok(exp.probabilities[1]! > exp.probabilities[0]!);
    const hist = noisyHistogram([10, 0, 25], 1.0, rng, true);
    assert.equal(hist.length, 3);
    assert.ok(hist.every((v) => v >= 0));

    const acct = new PrivacyAccountant(5.0, 1e-5);
    acct.recordLaplace(0.5, "q1");
    acct.recordLaplace(0.5, "q2");
    acct.recordGaussian(4.0, 1.0, 1e-6, "q3");
    const report = acct.summarize();
    assert.equal(report.totalQueries, 3);
    assert.ok(report.basicEpsilon > 1.9);
    assert.ok(report.rdpConvertedEpsilon > 0);
  });

  it("encodes Base32 and verifies HOTP/TOTP SHA-256 tokens", () => {
    const raw = encodeUtf8("StudyForgeSecretKey");
    const b32 = base32Encode(raw);
    assert.deepEqual(base32Decode(b32), raw);

    const hotp0 = generateHotpSha256(raw, 0, 6);
    assert.match(hotp0, /^\d{6}$/);
    assert.equal(hotp0, generateHotpSha256(raw, 0, 6));

    const code = generateTotpSha256(raw, { unixTimeSec: 1_700_000_000, periodSec: 30, digits: 6 });
    const vOk = verifyTotpSha256(raw, code, {
      unixTimeSec: 1_700_000_025,
      periodSec: 30,
      skewSteps: 1,
    });
    assert.equal(vOk.valid, true);
    assert.equal(vOk.matchedOffset, -1);

    const uri = buildOtpAuthUri({
      issuer: "StudyForge",
      accountName: "student@example.edu",
      secretBase32: b32,
    });
    assert.ok(uri.startsWith("otpauth://totp/"));
  });
});

describe("pass20: simulation_science_edu", () => {
  it("conserves energy and momentum in a two-body circular orbit with Velocity Verlet", () => {
    const bodies = shiftToCenterOfMassFrame(createTwoBodyCircularOrbit(2.0, 1.0, 3.0, 1.0));
    const init = computeConservation(bodies, 0, 1.0, 0.0);
    assert.ok(Math.abs(init.linearMomentum.x) < 1e-12);
    assert.ok(Math.abs(init.linearMomentum.y) < 1e-12);

    const sim = simulateNBody(bodies, {
      gravitationalConstant: 1.0,
      softening: 0.0,
      dt: 0.01,
      steps: 1000,
      snapshotEvery: 50,
    });
    assert.ok(sim.maxRelativeEnergyDrift < 1e-4);
    assert.ok(sim.maxMomentumDrift < 1e-10);
  });

  it("solves 2D heat diffusion and 2D wave propagation stably", () => {
    const g = createGrid2D(15, 15, 0);
    gridSet(g, 7, 7, 100);
    const cfl = heatCflNumber(0.1, 0.1, 1, 1);
    assert.ok(cfl <= 0.5);

    const explicit = solveHeat2DExplicit(g, {
      alpha: 0.1,
      dx: 1,
      dy: 1,
      dt: 0.1,
      steps: 20,
      boundary: "periodic",
    });
    assert.equal(explicit.stable, true);
    assert.ok(Math.abs(explicit.totalMass - 100) < 1e-9);
    assert.ok(explicit.maxValue < 100);

    const implicit = solveHeat2DImplicit(g, {
      alpha: 1.0,
      dx: 1,
      dy: 1,
      dt: 0.5,
      steps: 5,
      solverIterations: 25,
    });
    assert.equal(implicit.stable, true);
    assert.ok(gridGet(implicit.grid, 7, 7) < 100);

    const waveInit = createGrid2D(17, 17, 0);
    gridSet(waveInit, 8, 8, 1.0);
    assert.ok(waveCourantNumber(1.0, 0.4, 1, 1) < 1.0);
    const wave = solveWave2DExplicit(waveInit, null, {
      waveSpeed: 1.0,
      dx: 1,
      dy: 1,
      dt: 0.4,
      steps: 10,
      damping: 0.0,
    });
    assert.equal(wave.stable, true);
    assert.ok(wave.energy > 0);
    assert.ok(computeWaveEnergy(wave.current, wave.previous, 1.0, 1, 1, 0.4) > 0);
  });

  it("simulates SIR/SEIR epidemics with population conservation and Gray-Scott patterns", () => {
    const metrics = computeEpidemicMetrics(0.4, 0.1);
    assert.ok(Math.abs(metrics.r0 - 4.0) < 1e-9);
    assert.ok(Math.abs(metrics.herdImmunityThreshold - 0.75) < 1e-9);
    assert.ok(Math.abs(sisEndemicFraction(0.4, 0.1) - 0.75) < 1e-9);

    const sir = simulateSir(
      { beta: 0.4, gamma: 0.1, population: 1000 },
      { s0: 990, i0: 10, r0: 0 },
      0.1,
      800,
    );
    assert.ok(sir.maxPopulationError < 1e-6);
    assert.ok(sir.peakInfected > 100);
    assert.ok(sir.finalAttackRate > 0.9);

    const seir = simulateSeir(
      { beta: 0.5, sigma: 0.2, gamma: 0.1, population: 1000 },
      { s0: 990, e0: 5, i0: 5, r0: 0 },
      0.2,
      200,
    );
    const last = seir[seir.length - 1]!;
    assert.ok(Math.abs(last.s + last.e + last.i + last.r - 1000) < 1e-6);

    const gs = simulateGrayScott({
      nx: 16,
      ny: 16,
      du: 0.16,
      dv: 0.08,
      feedRate: 0.035,
      killRate: 0.065,
      dt: 1.0,
      steps: 15,
    });
    assert.ok(gs.minU >= 0 && gs.maxU <= 1);
    assert.ok(gs.meanV > 0);
  });
});

describe("pass20: compiler_analysis_edu", () => {
  it("solves Andersen points-to constraints and answers alias/escape queries", () => {
    const sol = solveAndersenPointsTo([
      { kind: "addr", target: "p", alloc: "o1" },
      { kind: "addr", target: "q", alloc: "o2" },
      { kind: "copy", target: "r", source: "p" },
      { kind: "addr", target: "pp", alloc: "p" },
      { kind: "store", targetPtr: "pp", source: "q" },
      { kind: "load", target: "s", sourcePtr: "pp" },
    ]);
    assert.equal(sol.converged, true);
    assert.deepEqual(getPointsToList(sol, "p"), ["o1", "o2"]);
    assert.deepEqual(getPointsToList(sol, "r"), ["o1", "o2"]);
    assert.deepEqual(getPointsToList(sol, "s"), ["o1", "o2"]);

    const alias = queryAlias(sol, "p", "q");
    assert.equal(alias.mayAlias, true);
    assert.deepEqual(alias.sharedObjects, ["o2"]);
    assert.ok(findReferencingPointers(sol, "o2").includes("q"));
    assert.deepEqual(computeReachableAllocs(sol, ["pp"]), ["o1", "o2", "p"]);
  });

  it("computes liveness, reaching definitions, available expressions, natural loops, and LICM", () => {
    const cfg: DataflowCfg = {
      entry: "B0",
      blocks: [
        {
          id: "B0",
          preds: [],
          succs: ["B1"],
          instructions: [
            { id: "d1", op: "assign", dest: "a", args: ["1"] },
            { id: "d2", op: "assign", dest: "b", args: ["2"] },
            { id: "d3", op: "assign", dest: "i", args: ["0"] },
          ],
        },
        {
          id: "B1",
          preds: ["B0", "B2"],
          succs: ["B2", "B3"],
          instructions: [
            { id: "d4", op: "binop", dest: "t", args: ["a", "b"], exprKey: "a+b" },
            { id: "d5", op: "branch", args: ["i"] },
          ],
        },
        {
          id: "B2",
          preds: ["B1"],
          succs: ["B1"],
          instructions: [
            { id: "d6", op: "binop", dest: "i", args: ["i", "1"], exprKey: "i+1" },
          ],
        },
        {
          id: "B3",
          preds: ["B1"],
          succs: [],
          instructions: [
            { id: "d7", op: "return", args: ["t"] },
          ],
        },
      ],
    };

    const live = analyzeLiveness(cfg);
    assert.ok(live.inSets.get("B3")?.has("t"));
    assert.ok(live.inSets.get("B1")?.has("a"));

    const reach = analyzeReachingDefinitions(cfg);
    const reachSnap = snapshotDataflowSets(reach.inSets);
    assert.ok(reachSnap["B1"]?.includes("d1"));
    assert.ok(reachSnap["B1"]?.includes("d6"));

    const avail = analyzeAvailableExpressions(cfg);
    assert.ok(avail.outSets.get("B1")?.has("a+b"));
    assert.ok(avail.inSets.get("B3")?.has("a+b"));

    const dom = computeDominatorSets(cfg);
    assert.ok(dom.get("B2")?.has("B1"));

    const backEdges = findBackEdges(cfg, dom);
    assert.deepEqual(backEdges, [{ latch: "B2", header: "B1" }]);

    const loops = findNaturalLoops(cfg);
    assert.equal(loops.length, 1);
    assert.deepEqual(loops[0]?.blocks, ["B1", "B2"]);
    assert.deepEqual(loops[0]?.preheaderCandidates, ["B0"]);

    const licm = findLicmCandidates(cfg, loops[0]!);
    assert.ok(licm.hoistedIds.includes("d4"));
  });
});
