/**
 * Gaussian Process (GP) regression:
 * - RBF (squared exponential), Matern 3/2, and Matern 5/2 kernels
 * - Cholesky decomposition solver for symmetric positive-definite Gram matrices
 * - Exact posterior predictive mean, variance, and log marginal likelihood
 */

export type GpKernelKind = "rbf" | "matern32" | "matern52";

export interface GpHyperparams {
  readonly kernel?: GpKernelKind;
  readonly lengthScale?: number;
  readonly signalVariance?: number;
  readonly noiseVariance?: number;
}

export interface GpPrediction {
  readonly mean: readonly number[];
  readonly variance: readonly number[];
  readonly stdDev: readonly number[];
  readonly logMarginalLikelihood: number;
}

function euclideanDist(a: readonly number[], b: readonly number[]): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) {
    const d = a[i]! - b[i]!;
    s += d * d;
  }
  return Math.sqrt(s);
}

/**
 * Evaluates a GP covariance kernel between two input vectors.
 */
export function evaluateGpKernel(
  a: readonly number[],
  b: readonly number[],
  params: GpHyperparams = {},
): number {
  const kind = params.kernel ?? "rbf";
  const l = params.lengthScale ?? 1.0;
  const sf2 = params.signalVariance ?? 1.0;
  const r = euclideanDist(a, b);
  const scaled = r / Math.max(1e-9, l);

  if (kind === "rbf") {
    return sf2 * Math.exp(-0.5 * scaled * scaled);
  }
  if (kind === "matern32") {
    const sr3 = Math.sqrt(3) * scaled;
    return sf2 * (1 + sr3) * Math.exp(-sr3);
  }
  // matern52
  const sr5 = Math.sqrt(5) * scaled;
  return sf2 * (1 + sr5 + (sr5 * sr5) / 3) * Math.exp(-sr5);
}

function choleskyDecompose(A: readonly (readonly number[])[]): number[][] {
  const n = A.length;
  const L: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let sum = A[i]![j]!;
      for (let k = 0; k < j; k++) sum -= L[i]![k]! * L[j]![k]!;
      if (i === j) {
        if (sum <= 0) throw new Error("Kernel matrix is not positive definite.");
        L[i]![j] = Math.sqrt(sum);
      } else {
        L[i]![j] = sum / L[j]![j]!;
      }
    }
  }
  return L;
}

function solveLower(L: readonly (readonly number[])[], b: readonly number[]): number[] {
  const n = L.length;
  const y = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i++) {
    let sum = b[i]!;
    for (let k = 0; k < i; k++) sum -= L[i]![k]! * y[k]!;
    y[i] = sum / L[i]![i]!;
  }
  return y;
}

function solveUpperFromLowerT(L: readonly (readonly number[])[], y: readonly number[]): number[] {
  const n = L.length;
  const x = new Array<number>(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let sum = y[i]!;
    for (let k = i + 1; k < n; k++) sum -= L[k]![i]! * x[k]!;
    x[i] = sum / L[i]![i]!;
  }
  return x;
}

/**
 * Fits a zero-mean Gaussian Process on `(trainX, trainY)` and predicts posterior
 * mean and variance at `testX`.
 */
export function fitAndPredictGaussianProcess(
  trainX: readonly (readonly number[])[],
  trainY: readonly number[],
  testX: readonly (readonly number[])[],
  params: GpHyperparams = {},
): GpPrediction {
  const n = trainX.length;
  if (n === 0 || n !== trainY.length) {
    throw new Error("trainX and trainY must be non-empty and equal length.");
  }
  const noiseVar = params.noiseVariance ?? 1e-4;

  // Build K + sigma_n^2 * I
  const K: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = i; j < n; j++) {
      const val = evaluateGpKernel(trainX[i]!, trainX[j]!, params);
      K[i]![j] = i === j ? val + noiseVar : val;
      K[j]![i] = K[i]![j]!;
    }
  }

  const L = choleskyDecompose(K);
  const ySolved = solveLower(L, trainY);
  const alpha = solveUpperFromLowerT(L, ySolved);

  // Log marginal likelihood: -0.5 y^T alpha - sum log L_ii - 0.5 n log(2pi)
  let quad = 0;
  let logDetHalf = 0;
  for (let i = 0; i < n; i++) {
    quad += trainY[i]! * alpha[i]!;
    logDetHalf += Math.log(L[i]![i]!);
  }
  const logMarginalLikelihood =
    -0.5 * quad - logDetHalf - 0.5 * n * Math.log(2 * Math.PI);

  const mean: number[] = [];
  const variance: number[] = [];
  const stdDev: number[] = [];

  for (const xStar of testX) {
    const kStar = trainX.map((xi) => evaluateGpKernel(xi, xStar, params));
    let mu = 0;
    for (let i = 0; i < n; i++) mu += kStar[i]! * alpha[i]!;
    const v = solveLower(L, kStar);
    let vNorm2 = 0;
    for (let i = 0; i < n; i++) vNorm2 += v[i]! * v[i]!;
    const kss = evaluateGpKernel(xStar, xStar, params);
    const varPred = Math.max(0, kss - vNorm2);
    mean.push(mu);
    variance.push(varPred);
    stdDev.push(Math.sqrt(varPred));
  }

  return { mean, variance, stdDev, logMarginalLikelihood };
}
