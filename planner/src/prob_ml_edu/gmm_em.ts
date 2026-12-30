/**
 * Expectation-Maximization (EM) for diagonal-covariance Gaussian Mixture Models
 * (GMM) with log-likelihood tracking, responsibilities, BIC, and soft clustering.
 */

import { SeededRng } from "../core/prng.js";

export interface GmmComponent {
  readonly weight: number;
  readonly mean: readonly number[];
  readonly variance: readonly number[];
}

export interface GmmFitResult {
  readonly components: readonly GmmComponent[];
  readonly responsibilities: readonly (readonly number[])[];
  readonly logLikelihoodHistory: readonly number[];
  readonly finalLogLikelihood: number;
  readonly bic: number;
  readonly iterations: number;
  readonly converged: boolean;
}

function logGaussianDiag(
  x: readonly number[],
  mean: readonly number[],
  variance: readonly number[]
): number {
  const d = x.length;
  let logDet = 0;
  let quad = 0;
  for (let j = 0; j < d; j++) {
    const v = Math.max(1e-6, variance[j] ?? 1);
    const diff = (x[j] ?? 0) - (mean[j] ?? 0);
    logDet += Math.log(v);
    quad += (diff * diff) / v;
  }
  return -0.5 * (d * Math.log(2 * Math.PI) + logDet + quad);
}

function logSumExp(values: readonly number[]): number {
  const maxVal = Math.max(...values);
  let sum = 0;
  for (const v of values) sum += Math.exp(v - maxVal);
  return maxVal + Math.log(Math.max(1e-300, sum));
}

/**
 * Fit a K-component diagonal-covariance Gaussian Mixture Model via EM.
 */
export function fitGmmEm(
  data: readonly (readonly number[])[],
  k: number,
  options: { maxIterations?: number; tol?: number; regVar?: number; seed?: number } = {}
): GmmFitResult {
  const n = data.length;
  const d = data[0]?.length ?? 0;
  if (n < k || d === 0 || k < 1) {
    throw new Error("Invalid data dimensions or component count for GMM");
  }

  const maxIterations = options.maxIterations ?? 80;
  const tol = options.tol ?? 1e-5;
  const regVar = options.regVar ?? 1e-4;
  const rng = new SeededRng(options.seed ?? 42);

  // Initialize means by sampling distinct points deterministically.
  const chosenIdx = new Set<number>();
  const means: number[][] = [];
  while (means.length < k) {
    const idx = rng.nextInt(0, n - 1);
    if (!chosenIdx.has(idx)) {
      chosenIdx.add(idx);
      means.push(data[idx]!.slice());
    }
  }

  const globalVar = new Array<number>(d).fill(0);
  for (let j = 0; j < d; j++) {
    const m = data.reduce((s, row) => s + (row[j] ?? 0), 0) / n;
    const v = data.reduce((s, row) => s + ((row[j] ?? 0) - m) ** 2, 0) / n;
    globalVar[j] = Math.max(regVar, v);
  }

  const variances: number[][] = Array.from({ length: k }, () => globalVar.slice());
  const weights: number[] = new Array<number>(k).fill(1 / k);
  const responsibilities: number[][] = Array.from({ length: n }, () => new Array<number>(k).fill(1 / k));

  const logLikelihoodHistory: number[] = [];
  let prevLl = Number.NEGATIVE_INFINITY;
  let converged = false;

  for (let iter = 0; iter < maxIterations; iter++) {
    // E-step
    let totalLl = 0;
    for (let i = 0; i < n; i++) {
      const logProbs = new Array<number>(k);
      for (let c = 0; c < k; c++) {
        logProbs[c] =
          Math.log(Math.max(1e-12, weights[c]!)) +
          logGaussianDiag(data[i]!, means[c]!, variances[c]!);
      }
      const lse = logSumExp(logProbs);
      totalLl += lse;
      for (let c = 0; c < k; c++) {
        responsibilities[i]![c] = Math.exp(logProbs[c]! - lse);
      }
    }
    logLikelihoodHistory.push(totalLl);

    // M-step
    for (let c = 0; c < k; c++) {
      let nk = 0;
      for (let i = 0; i < n; i++) nk += responsibilities[i]![c]!;
      const safeNk = Math.max(1e-8, nk);
      weights[c] = safeNk / n;

      for (let j = 0; j < d; j++) {
        let sumM = 0;
        for (let i = 0; i < n; i++) sumM += responsibilities[i]![c]! * (data[i]![j] ?? 0);
        means[c]![j] = sumM / safeNk;

        let sumV = 0;
        for (let i = 0; i < n; i++) {
          const diff = (data[i]![j] ?? 0) - means[c]![j]!;
          sumV += responsibilities[i]![c]! * diff * diff;
        }
        variances[c]![j] = Math.max(regVar, sumV / safeNk);
      }
    }

    if (Math.abs(totalLl - prevLl) < tol) {
      converged = true;
      break;
    }
    prevLl = totalLl;
  }

  const finalLogLikelihood = logLikelihoodHistory[logLikelihoodHistory.length - 1] ?? 0;
  // Parameters: (k - 1) weights + k*d means + k*d variances
  const numParams = (k - 1) + 2 * k * d;
  const bic = numParams * Math.log(n) - 2 * finalLogLikelihood;

  return {
    components: means.map((m, c) => ({
      weight: weights[c]!,
      mean: m,
      variance: variances[c]!,
    })),
    responsibilities,
    logLikelihoodHistory,
    finalLogLikelihood,
    bic,
    iterations: logLikelihoodHistory.length,
    converged,
  };
}

/**
 * Predict hard cluster assignment for a new observation under a fitted GMM.
 */
export function predictGmmCluster(
  components: readonly GmmComponent[],
  x: readonly number[]
): number {
  let bestCluster = 0;
  let bestScore = Number.NEGATIVE_INFINITY;
  for (let c = 0; c < components.length; c++) {
    const comp = components[c]!;
    const score = Math.log(Math.max(1e-12, comp.weight)) + logGaussianDiag(x, comp.mean, comp.variance);
    if (score > bestScore) {
      bestScore = score;
      bestCluster = c;
    }
  }
  return bestCluster;
}
