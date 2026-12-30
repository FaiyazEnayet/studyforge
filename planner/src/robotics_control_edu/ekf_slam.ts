/**
 * Extended Kalman Filter (EKF) localization and landmark SLAM simulator
 * for a planar differential-drive / unicycle mobile robot with range-bearing sensing.
 */

import {
  matAdd,
  matClone,
  matInverse,
  matMul,
  matSub,
  matSymmetrize,
  matTranspose,
  matVecMul,
  type Matrix,
} from "./lqr_riccati.js";

export interface Pose2D {
  readonly x: number;
  readonly y: number;
  readonly theta: number;
}

export interface Landmark2D {
  readonly id: number;
  readonly x: number;
  readonly y: number;
}

export interface ControlInput {
  readonly v: number;
  readonly omega: number;
  readonly dt: number;
}

export interface RangeBearingObs {
  readonly landmarkId: number;
  readonly range: number;
  readonly bearing: number;
}

export interface EkfConfig {
  readonly motionNoise: readonly [number, number, number];
  readonly obsNoise: readonly [number, number];
  readonly mahalanobisGate?: number;
  readonly initialLandmarkVar?: number;
}

export interface EkfSlamState {
  mean: number[];
  cov: Matrix;
  landmarkOrder: number[];
  landmarkIndex: Map<number, number>;
}

export interface EkfStepStats {
  readonly updatedLandmarks: number;
  readonly initializedLandmarks: number;
  readonly gatedOutLandmarks: number;
  readonly meanInnovationNorm: number;
}

export function wrapAngle(angle: number): number {
  let a = angle;
  while (a > Math.PI) a -= 2 * Math.PI;
  while (a <= -Math.PI) a += 2 * Math.PI;
  return a;
}

function zeros(rows: number, cols: number): Matrix {
  return Array.from({ length: rows }, () => Array<number>(cols).fill(0));
}

function eye(n: number): Matrix {
  const m = zeros(n, n);
  for (let i = 0; i < n; i += 1) m[i]![i] = 1;
  return m;
}

/**
 * Initialize an EKF-SLAM filter state with robot pose [x, y, theta] and covariance.
 */
export function createEkfSlamState(initialPose: Pose2D, initialPoseCov?: Matrix): EkfSlamState {
  const cov = initialPoseCov
    ? matClone(initialPoseCov)
    : [
        [1e-4, 0, 0],
        [0, 1e-4, 0],
        [0, 0, 1e-4],
      ];
  return {
    mean: [initialPose.x, initialPose.y, wrapAngle(initialPose.theta)],
    cov,
    landmarkOrder: [],
    landmarkIndex: new Map<number, number>(),
  };
}

/**
 * Unicycle motion model prediction:
 * x' = x + v * cos(theta) * dt
 * y' = y + v * sin(theta) * dt
 * theta' = wrap(theta + omega * dt)
 */
export function ekfPredict(state: EkfSlamState, u: ControlInput, config: EkfConfig): void {
  const n = state.mean.length;
  const x = state.mean[0] ?? 0;
  const y = state.mean[1] ?? 0;
  const theta = state.mean[2] ?? 0;
  const { v, omega, dt } = u;

  const cosT = Math.cos(theta);
  const sinT = Math.sin(theta);

  state.mean[0] = x + v * cosT * dt;
  state.mean[1] = y + v * sinT * dt;
  state.mean[2] = wrapAngle(theta + omega * dt);

  const g = eye(n);
  g[0]![2] = -v * sinT * dt;
  g[1]![2] = v * cosT * dt;

  const q = zeros(n, n);
  q[0]![0] = config.motionNoise[0] * config.motionNoise[0];
  q[1]![1] = config.motionNoise[1] * config.motionNoise[1];
  q[2]![2] = config.motionNoise[2] * config.motionNoise[2];

  state.cov = matSymmetrize(matAdd(matMul(matMul(g, state.cov), matTranspose(g)), q));
}

function initializeLandmark(
  state: EkfSlamState,
  obs: RangeBearingObs,
  config: EkfConfig,
): void {
  const n = state.mean.length;
  const rx = state.mean[0] ?? 0;
  const ry = state.mean[1] ?? 0;
  const rTheta = state.mean[2] ?? 0;
  const absAngle = rTheta + obs.bearing;
  const lx = rx + obs.range * Math.cos(absAngle);
  const ly = ry + obs.range * Math.sin(absAngle);

  const idx = state.landmarkOrder.length;
  state.landmarkOrder.push(obs.landmarkId);
  state.landmarkIndex.set(obs.landmarkId, idx);
  state.mean.push(lx, ly);

  const newN = n + 2;
  const nextCov = zeros(newN, newN);
  for (let i = 0; i < n; i += 1) {
    for (let j = 0; j < n; j += 1) {
      nextCov[i]![j] = state.cov[i]?.[j] ?? 0;
    }
  }
  const initVar = config.initialLandmarkVar ?? 10.0;
  nextCov[n]![n] = initVar;
  nextCov[n + 1]![n + 1] = initVar;

  const cosA = Math.cos(absAngle);
  const sinA = Math.sin(absAngle);
  const gr = [
    [1, 0, -obs.range * sinA],
    [0, 1, obs.range * cosA],
  ];
  const rObs = [
    [config.obsNoise[0] * config.obsNoise[0], 0],
    [0, config.obsNoise[1] * config.obsNoise[1]],
  ];
  const gw = [
    [cosA, -obs.range * sinA],
    [sinA, obs.range * cosA],
  ];

  const poseCov = state.cov.slice(0, 3).map((row) => row.slice(0, 3));
  const lmCov = matAdd(
    matMul(matMul(gr, poseCov), matTranspose(gr)),
    matMul(matMul(gw, rObs), matTranspose(gw)),
  );
  nextCov[n]![n] = lmCov[0]![0]!;
  nextCov[n]![n + 1] = lmCov[0]![1]!;
  nextCov[n + 1]![n] = lmCov[1]![0]!;
  nextCov[n + 1]![n + 1] = lmCov[1]![1]!;

  for (let j = 0; j < n; j += 1) {
    const col0 =
      (gr[0]![0]! * (state.cov[0]?.[j] ?? 0)) +
      (gr[0]![1]! * (state.cov[1]?.[j] ?? 0)) +
      (gr[0]![2]! * (state.cov[2]?.[j] ?? 0));
    const col1 =
      (gr[1]![0]! * (state.cov[0]?.[j] ?? 0)) +
      (gr[1]![1]! * (state.cov[1]?.[j] ?? 0)) +
      (gr[1]![2]! * (state.cov[2]?.[j] ?? 0));
    nextCov[n]![j] = col0;
    nextCov[n + 1]![j] = col1;
    nextCov[j]![n] = col0;
    nextCov[j]![n + 1] = col1;
  }

  state.cov = matSymmetrize(nextCov);
}

/**
 * Process a batch of range-bearing landmark observations with optional Mahalanobis gating.
 */
export function ekfUpdate(
  state: EkfSlamState,
  observations: readonly RangeBearingObs[],
  config: EkfConfig,
): EkfStepStats {
  const gate = config.mahalanobisGate ?? 16.0;
  const rObs: Matrix = [
    [config.obsNoise[0] * config.obsNoise[0], 0],
    [0, config.obsNoise[1] * config.obsNoise[1]],
  ];

  let updatedLandmarks = 0;
  let initializedLandmarks = 0;
  let gatedOutLandmarks = 0;
  let innovSum = 0;

  for (const obs of observations) {
    const lmSlot = state.landmarkIndex.get(obs.landmarkId);
    if (lmSlot === undefined) {
      initializeLandmark(state, obs, config);
      initializedLandmarks += 1;
      continue;
    }

    const n = state.mean.length;
    const base = 3 + 2 * lmSlot;
    const rx = state.mean[0] ?? 0;
    const ry = state.mean[1] ?? 0;
    const rTheta = state.mean[2] ?? 0;
    const lx = state.mean[base] ?? 0;
    const ly = state.mean[base + 1] ?? 0;

    const dx = lx - rx;
    const dy = ly - ry;
    const qDist = Math.max(dx * dx + dy * dy, 1e-12);
    const sqrtQ = Math.sqrt(qDist);

    const predRange = sqrtQ;
    const predBearing = wrapAngle(Math.atan2(dy, dx) - rTheta);
    const innov: [number, number] = [
      obs.range - predRange,
      wrapAngle(obs.bearing - predBearing),
    ];

    const h = zeros(2, n);
    h[0]![0] = -dx / sqrtQ;
    h[0]![1] = -dy / sqrtQ;
    h[0]![2] = 0;
    h[0]![base] = dx / sqrtQ;
    h[0]![base + 1] = dy / sqrtQ;

    h[1]![0] = dy / qDist;
    h[1]![1] = -dx / qDist;
    h[1]![2] = -1;
    h[1]![base] = -dy / qDist;
    h[1]![base + 1] = dx / qDist;

    const ht = matTranspose(h);
    const pHt = matMul(state.cov, ht);
    const s = matAdd(matMul(h, pHt), rObs);
    const sInv = matInverse(s);
    const sInvInnov = matVecMul(sInv, innov);
    const mahalanobis2 = innov[0] * (sInvInnov[0] ?? 0) + innov[1] * (sInvInnov[1] ?? 0);

    if (mahalanobis2 > gate) {
      gatedOutLandmarks += 1;
      continue;
    }

    const kGain = matMul(pHt, sInv);
    const delta = matVecMul(kGain, innov);
    for (let i = 0; i < n; i += 1) {
      state.mean[i] = (state.mean[i] ?? 0) + (delta[i] ?? 0);
    }
    state.mean[2] = wrapAngle(state.mean[2] ?? 0);

    // Joseph-form covariance update for numerical PSD stability
    const iMinusKH = matSub(eye(n), matMul(kGain, h));
    const left = matMul(matMul(iMinusKH, state.cov), matTranspose(iMinusKH));
    const right = matMul(matMul(kGain, rObs), matTranspose(kGain));
    state.cov = matSymmetrize(matAdd(left, right));

    innovSum += Math.hypot(innov[0], innov[1]);
    updatedLandmarks += 1;
  }

  return {
    updatedLandmarks,
    initializedLandmarks,
    gatedOutLandmarks,
    meanInnovationNorm: updatedLandmarks > 0 ? innovSum / updatedLandmarks : 0,
  };
}

/**
 * Pure localization update using known landmark positions (no map augmentation).
 */
export function ekfLocalizeKnownMap(
  pose: Pose2D,
  cov: Matrix,
  observations: readonly RangeBearingObs[],
  landmarks: readonly Landmark2D[],
  obsNoise: readonly [number, number],
): { pose: Pose2D; cov: Matrix; updates: number } {
  const map = new Map<number, Landmark2D>();
  for (const lm of landmarks) map.set(lm.id, lm);

  let mean = [pose.x, pose.y, wrapAngle(pose.theta)];
  let p = matClone(cov);
  const rObs: Matrix = [
    [obsNoise[0] * obsNoise[0], 0],
    [0, obsNoise[1] * obsNoise[1]],
  ];
  let updates = 0;

  for (const obs of observations) {
    const lm = map.get(obs.landmarkId);
    if (!lm) continue;
    const dx = lm.x - (mean[0] ?? 0);
    const dy = lm.y - (mean[1] ?? 0);
    const qDist = Math.max(dx * dx + dy * dy, 1e-12);
    const sqrtQ = Math.sqrt(qDist);
    const innov = [
      obs.range - sqrtQ,
      wrapAngle(obs.bearing - wrapAngle(Math.atan2(dy, dx) - (mean[2] ?? 0))),
    ];
    const h: Matrix = [
      [-dx / sqrtQ, -dy / sqrtQ, 0],
      [dy / qDist, -dx / qDist, -1],
    ];
    const ht = matTranspose(h);
    const pHt = matMul(p, ht);
    const sInv = matInverse(matAdd(matMul(h, pHt), rObs));
    const k = matMul(pHt, sInv);
    const delta = matVecMul(k, innov);
    mean = [
      (mean[0] ?? 0) + (delta[0] ?? 0),
      (mean[1] ?? 0) + (delta[1] ?? 0),
      wrapAngle((mean[2] ?? 0) + (delta[2] ?? 0)),
    ];
    const iMinusKH = matSub(eye(3), matMul(k, h));
    p = matSymmetrize(
      matAdd(
        matMul(matMul(iMinusKH, p), matTranspose(iMinusKH)),
        matMul(matMul(k, rObs), matTranspose(k)),
      ),
    );
    updates += 1;
  }

  return {
    pose: { x: mean[0]!, y: mean[1]!, theta: mean[2]! },
    cov: p,
    updates,
  };
}

/**
 * Compute Normalized Estimation Error Squared (NEES) for robot pose consistency.
 */
export function computePoseNees(estimatedPose: Pose2D, truePose: Pose2D, cov: Matrix): number {
  const err = [
    estimatedPose.x - truePose.x,
    estimatedPose.y - truePose.y,
    wrapAngle(estimatedPose.theta - truePose.theta),
  ];
  const poseCov = cov.slice(0, 3).map((row) => row.slice(0, 3));
  const invCov = matInverse(poseCov);
  const v = matVecMul(invCov, err);
  return err[0]! * (v[0] ?? 0) + err[1]! * (v[1] ?? 0) + err[2]! * (v[2] ?? 0);
}

/**
 * Extract the estimated robot pose from an EKF-SLAM state.
 */
export function getEstimatedPose(state: EkfSlamState): Pose2D {
  return {
    x: state.mean[0] ?? 0,
    y: state.mean[1] ?? 0,
    theta: state.mean[2] ?? 0,
  };
}

/**
 * Extract estimated landmark positions keyed by landmark ID.
 */
export function getEstimatedLandmarks(state: EkfSlamState): Landmark2D[] {
  const out: Landmark2D[] = [];
  for (let i = 0; i < state.landmarkOrder.length; i += 1) {
    const id = state.landmarkOrder[i]!;
    const base = 3 + 2 * i;
    out.push({
      id,
      x: state.mean[base] ?? 0,
      y: state.mean[base + 1] ?? 0,
    });
  }
  return out;
}

/**
 * Compute expected noiseless range-bearing observation for a landmark.
 */
export function observeLandmark(pose: Pose2D, landmark: Landmark2D): RangeBearingObs {
  const dx = landmark.x - pose.x;
  const dy = landmark.y - pose.y;
  return {
    landmarkId: landmark.id,
    range: Math.hypot(dx, dy),
    bearing: wrapAngle(Math.atan2(dy, dx) - pose.theta),
  };
}
