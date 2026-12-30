import { SeededRng } from "../core/prng.js";

export function stepMarkovDistribution(
  dist: ReadonlyArray<number>,
  transitionMatrix: ReadonlyArray<ReadonlyArray<number>>,
): number[] {
  const n = dist.length;
  const next = Array.from({ length: n }, () => 0);
  for (let i = 0; i < n; i += 1) {
    const pi = dist[i] ?? 0;
    const row = transitionMatrix[i] ?? [];
    for (let j = 0; j < n; j += 1) {
      next[j] = (next[j] ?? 0) + pi * (row[j] ?? 0);
    }
  }
  return next;
}

export function computeStationaryDistribution(
  transitionMatrix: ReadonlyArray<ReadonlyArray<number>>,
  iterations = 100,
): number[] {
  const n = transitionMatrix.length;
  if (n === 0) return [];
  let dist = Array.from({ length: n }, () => 1 / n);
  for (let iter = 0; iter < iterations; iter += 1) {
    dist = stepMarkovDistribution(dist, transitionMatrix);
  }
  return dist.map((x) => Math.round(x * 10000) / 10000);
}

export interface Mm1Metrics {
  readonly utilization: number;
  readonly avgInSystem: number;
  readonly avgInQueue: number;
  readonly avgTimeInSystem: number;
  readonly avgWaitInQueue: number;
  readonly stable: boolean;
}

export function analyzeMm1Queue(arrivalRate: number, serviceRate: number): Mm1Metrics {
  if (arrivalRate < 0 || serviceRate <= 0) {
    throw new Error("Require arrivalRate >= 0 and serviceRate > 0");
  }
  const rho = arrivalRate / serviceRate;
  if (rho >= 1) {
    return {
      utilization: rho,
      avgInSystem: Infinity,
      avgInQueue: Infinity,
      avgTimeInSystem: Infinity,
      avgWaitInQueue: Infinity,
      stable: false,
    };
  }
  const l = rho / (1 - rho);
  const lq = (rho * rho) / (1 - rho);
  const w = 1 / (serviceRate - arrivalRate);
  const wq = arrivalRate / (serviceRate * (serviceRate - arrivalRate));
  const r4 = (v: number) => Math.round(v * 10000) / 10000;
  return {
    utilization: r4(rho),
    avgInSystem: r4(l),
    avgInQueue: r4(lq),
    avgTimeInSystem: r4(w),
    avgWaitInQueue: r4(wq),
    stable: true,
  };
}

export function simulateGeometricBrownianMotion(params: {
  s0: number;
  mu: number;
  sigma: number;
  dt: number;
  steps: number;
  seed?: number;
}): number[] {
  const rng = new SeededRng(params.seed ?? 77);
  const path: number[] = [params.s0];
  let s = params.s0;
  const sqrtDt = Math.sqrt(params.dt);
  for (let i = 0; i < params.steps; i += 1) {
    const u1 = Math.max(1e-9, rng.nextFloat());
    const u2 = rng.nextFloat();
    const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    s *= Math.exp((params.mu - 0.5 * params.sigma * params.sigma) * params.dt + params.sigma * sqrtDt * z);
    path.push(Math.round(s * 10000) / 10000);
  }
  return path;
}

export function sampleMetropolisHastings(params: {
  logTargetPdf: (x: number) => number;
  initialX: number;
  proposalStd: number;
  samples: number;
  burnIn?: number;
  seed?: number;
}): { chain: number[]; acceptanceRate: number } {
  const rng = new SeededRng(params.seed ?? 99);
  const burnIn = params.burnIn ?? Math.floor(params.samples * 0.2);
  let x = params.initialX;
  let logP = params.logTargetPdf(x);
  let accepted = 0;
  const total = params.samples + burnIn;
  const chain: number[] = [];

  for (let i = 0; i < total; i += 1) {
    const u1 = Math.max(1e-9, rng.nextFloat());
    const u2 = rng.nextFloat();
    const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    const prop = x + params.proposalStd * z;
    const logProp = params.logTargetPdf(prop);
    if (Math.log(Math.max(1e-12, rng.nextFloat())) < logProp - logP) {
      x = prop;
      logP = logProp;
      accepted += 1;
    }
    if (i >= burnIn) chain.push(x);
  }
  return { chain, acceptanceRate: Math.round((accepted / total) * 10000) / 10000 };
}
