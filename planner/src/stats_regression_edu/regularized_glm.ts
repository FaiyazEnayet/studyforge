/**
 * Regularized linear models and generalized linear models:
 * - Ridge regression (L2 closed-form solver with optional standardization)
 * - Lasso regression (L1 coordinate descent with soft-thresholding)
 * - Elastic Net regression (combined L1/L2 coordinate descent)
 * - Binary logistic regression via Iteratively Reweighted Least Squares (IRLS)
 */

import { invertSquareMatrix } from "./ols_diagnostics.js";

export interface LinearFitSummary {
  readonly intercept: number;
  readonly coefficients: readonly number[];
  readonly iterations: number;
  readonly converged: boolean;
  readonly mse: number;
  readonly rSquared: number;
}

export interface LogisticFitResult {
  readonly intercept: number;
  readonly coefficients: readonly number[];
  readonly probabilities: readonly number[];
  readonly predictions: readonly number[];
  readonly logLoss: number;
  readonly accuracy: number;
  readonly iterations: number;
  readonly converged: boolean;
}

function columnStats(X: readonly (readonly number[])[]): { means: number[]; stds: number[] } {
  const n = X.length;
  const p = X[0]!.length;
  const means = new Array<number>(p).fill(0);
  const stds = new Array<number>(p).fill(0);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < p; j++) means[j] = means[j]! + X[i]![j]!;
  }
  for (let j = 0; j < p; j++) means[j] = means[j]! / n;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < p; j++) {
      const d = X[i]![j]! - means[j]!;
      stds[j] = stds[j]! + d * d;
    }
  }
  for (let j = 0; j < p; j++) {
    const s = Math.sqrt(stds[j]! / n);
    stds[j] = s > 1e-12 ? s : 1;
  }
  return { means, stds };
}

function softThreshold(rho: number, gamma: number): number {
  if (rho < -gamma) return rho + gamma;
  if (rho > gamma) return rho - gamma;
  return 0;
}

function computeMseR2(
  X: readonly (readonly number[])[],
  y: readonly number[],
  intercept: number,
  coef: readonly number[],
): { mse: number; rSquared: number } {
  const n = X.length;
  const yMean = y.reduce((a, b) => a + b, 0) / n;
  let rss = 0;
  let tss = 0;
  for (let i = 0; i < n; i++) {
    let pred = intercept;
    for (let j = 0; j < coef.length; j++) pred += X[i]![j]! * coef[j]!;
    const r = y[i]! - pred;
    rss += r * r;
    const d = y[i]! - yMean;
    tss += d * d;
  }
  return {
    mse: rss / n,
    rSquared: tss > 1e-14 ? 1 - rss / tss : 1,
  };
}

/**
 * Closed-form Ridge regression (L2 penalty) minimizing
 * ||y - b - Xw||^2 + alpha * ||w||^2.
 */
export function fitRidgeRegression(
  X: readonly (readonly number[])[],
  y: readonly number[],
  alpha = 1.0,
): LinearFitSummary {
  const n = X.length;
  const p = X[0]!.length;
  if (n === 0 || n !== y.length) {
    throw new Error("X and y must be non-empty and equal length.");
  }
  const { means, stds } = columnStats(X);
  const yMean = y.reduce((a, b) => a + b, 0) / n;
  const Xs = X.map((row) => row.map((v, j) => (v - means[j]!) / stds[j]!));
  const yc = y.map((v) => v - yMean);

  const xtx: number[][] = Array.from({ length: p }, () => new Array<number>(p).fill(0));
  const xty = new Array<number>(p).fill(0);
  for (let i = 0; i < n; i++) {
    const row = Xs[i]!;
    const yi = yc[i]!;
    for (let j = 0; j < p; j++) {
      xty[j] = xty[j]! + row[j]! * yi;
      for (let k = j; k < p; k++) {
        xtx[j]![k] = xtx[j]![k]! + row[j]! * row[k]!;
      }
    }
  }
  for (let j = 0; j < p; j++) {
    xtx[j]![j] = xtx[j]![j]! + alpha;
    for (let k = 0; k < j; k++) xtx[j]![k] = xtx[k]![j]!;
  }

  const inv = invertSquareMatrix(xtx);
  const ws = inv.map((row) => {
    let s = 0;
    for (let j = 0; j < p; j++) s += row[j]! * xty[j]!;
    return s;
  });

  const coefficients = ws.map((wj, j) => wj / stds[j]!);
  let intercept = yMean;
  for (let j = 0; j < p; j++) intercept -= coefficients[j]! * means[j]!;
  const { mse, rSquared } = computeMseR2(X, y, intercept, coefficients);

  return { intercept, coefficients, iterations: 1, converged: true, mse, rSquared };
}

/**
 * Coordinate-descent Elastic Net / Lasso solver minimizing:
 * (1 / 2n) * ||y - b - Xw||^2 + alpha * l1Ratio * ||w||_1 + 0.5 * alpha * (1 - l1Ratio) * ||w||_2^2.
 * Setting l1Ratio = 1 gives exact Lasso.
 */
export function fitElasticNetCoordinateDescent(
  X: readonly (readonly number[])[],
  y: readonly number[],
  options: { alpha?: number; l1Ratio?: number; maxIter?: number; tol?: number } = {},
): LinearFitSummary {
  const alpha = options.alpha ?? 0.1;
  const l1Ratio = options.l1Ratio ?? 1.0;
  const maxIter = options.maxIter ?? 1000;
  const tol = options.tol ?? 1e-6;
  const n = X.length;
  const p = X[0]!.length;

  const { means, stds } = columnStats(X);
  const yMean = y.reduce((a, b) => a + b, 0) / n;
  const Xs = X.map((row) => row.map((v, j) => (v - means[j]!) / stds[j]!));
  const yc = y.map((v) => v - yMean);

  const l1Penalty = alpha * l1Ratio;
  const l2Penalty = alpha * (1 - l1Ratio);
  const colSqSum = new Array<number>(p).fill(0);
  for (let j = 0; j < p; j++) {
    let s = 0;
    for (let i = 0; i < n; i++) s += Xs[i]![j]! * Xs[i]![j]!;
    colSqSum[j] = s / n;
  }

  const ws = new Array<number>(p).fill(0);
  const resid = yc.slice();
  let converged = false;
  let iter = 0;

  for (; iter < maxIter; iter++) {
    let maxChange = 0;
    for (let j = 0; j < p; j++) {
      const oldW = ws[j]!;
      // Add back contribution of feature j to get partial residual correlation
      let rho = 0;
      for (let i = 0; i < n; i++) {
        const partial = resid[i]! + Xs[i]![j]! * oldW;
        rho += Xs[i]![j]! * partial;
      }
      rho /= n;
      const denom = colSqSum[j]! + l2Penalty;
      const newW = denom > 1e-14 ? softThreshold(rho, l1Penalty) / denom : 0;
      const delta = newW - oldW;
      if (Math.abs(delta) > 0) {
        ws[j] = newW;
        for (let i = 0; i < n; i++) {
          resid[i] = resid[i]! - Xs[i]![j]! * delta;
        }
        if (Math.abs(delta) > maxChange) maxChange = Math.abs(delta);
      }
    }
    if (maxChange < tol) {
      converged = true;
      iter++;
      break;
    }
  }

  const coefficients = ws.map((wj, j) => wj / stds[j]!);
  let intercept = yMean;
  for (let j = 0; j < p; j++) intercept -= coefficients[j]! * means[j]!;
  const { mse, rSquared } = computeMseR2(X, y, intercept, coefficients);

  return { intercept, coefficients, iterations: iter, converged, mse, rSquared };
}

export function fitLassoRegression(
  X: readonly (readonly number[])[],
  y: readonly number[],
  alpha = 0.1,
  maxIter = 1000,
  tol = 1e-6,
): LinearFitSummary {
  return fitElasticNetCoordinateDescent(X, y, { alpha, l1Ratio: 1.0, maxIter, tol });
}

function sigmoid(z: number): number {
  if (z >= 0) {
    const e = Math.exp(-z);
    return 1 / (1 + e);
  }
  const e = Math.exp(z);
  return e / (1 + e);
}

/**
 * Binary logistic regression fitted via Newton-Raphson / IRLS with optional
 * L2 regularization for numerical stability on separable data.
 */
export function fitLogisticRegressionIrls(
  X: readonly (readonly number[])[],
  y: readonly number[],
  options: { l2?: number; maxIter?: number; tol?: number } = {},
): LogisticFitResult {
  const l2 = options.l2 ?? 1e-4;
  const maxIter = options.maxIter ?? 100;
  const tol = options.tol ?? 1e-7;
  const n = X.length;
  const pRaw = X[0]!.length;
  const design = X.map((row) => [1, ...row]);
  const p = pRaw + 1;

  let beta = new Array<number>(p).fill(0);
  let converged = false;
  let iter = 0;

  for (; iter < maxIter; iter++) {
    const grad = new Array<number>(p).fill(0);
    const hess: number[][] = Array.from({ length: p }, () => new Array<number>(p).fill(0));

    for (let i = 0; i < n; i++) {
      const row = design[i]!;
      let eta = 0;
      for (let j = 0; j < p; j++) eta += row[j]! * beta[j]!;
      const prob = sigmoid(eta);
      const err = prob - y[i]!;
      const w = Math.max(1e-8, prob * (1 - prob));
      for (let j = 0; j < p; j++) {
        grad[j] = grad[j]! + row[j]! * err;
        for (let k = j; k < p; k++) {
          hess[j]![k] = hess[j]![k]! + w * row[j]! * row[k]!;
        }
      }
    }

    for (let j = 0; j < p; j++) {
      if (j > 0) {
        grad[j] = grad[j]! + l2 * beta[j]!;
        hess[j]![j] = hess[j]![j]! + l2;
      } else {
        hess[j]![j] = hess[j]![j]! + 1e-8;
      }
      for (let k = 0; k < j; k++) hess[j]![k] = hess[k]![j]!;
    }

    const hessInv = invertSquareMatrix(hess);
    let maxStep = 0;
    const nextBeta = new Array<number>(p);
    for (let j = 0; j < p; j++) {
      let step = 0;
      for (let k = 0; k < p; k++) step += hessInv[j]![k]! * grad[k]!;
      nextBeta[j] = beta[j]! - step;
      if (Math.abs(step) > maxStep) maxStep = Math.abs(step);
    }
    beta = nextBeta;
    if (maxStep < tol) {
      converged = true;
      iter++;
      break;
    }
  }

  const probabilities: number[] = [];
  const predictions: number[] = [];
  let logLoss = 0;
  let correct = 0;
  for (let i = 0; i < n; i++) {
    let eta = 0;
    for (let j = 0; j < p; j++) eta += design[i]![j]! * beta[j]!;
    const prob = Math.max(1e-15, Math.min(1 - 1e-15, sigmoid(eta)));
    probabilities.push(prob);
    const pred = prob >= 0.5 ? 1 : 0;
    predictions.push(pred);
    if (pred === y[i]) correct++;
    logLoss -= y[i]! * Math.log(prob) + (1 - y[i]!) * Math.log(1 - prob);
  }
  logLoss /= n;

  return {
    intercept: beta[0]!,
    coefficients: beta.slice(1),
    probabilities,
    predictions,
    logLoss,
    accuracy: correct / n,
    iterations: iter,
    converged,
  };
}
