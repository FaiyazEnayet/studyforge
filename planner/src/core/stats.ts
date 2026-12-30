/**
 * Statistical and numeric helpers for StudyForge scheduling analytics.
 */

/**
 * Arithmetic mean of a numeric array, returning 0 for empty input.
 */
export function mean(values: readonly number[]): number {
  if (values.length === 0) return 0;
  let total = 0;
  for (let i = 0; i < values.length; i += 1) {
    total += values[i] ?? 0;
  }
  return total / values.length;
}

/**
 * Sum of a numeric array.
 */
export function sum(values: readonly number[]): number {
  let total = 0;
  for (let i = 0; i < values.length; i += 1) {
    total += values[i] ?? 0;
  }
  return total;
}

/**
 * Population variance of a numeric array.
 */
export function populationVariance(values: readonly number[]): number {
  if (values.length <= 1) return 0;
  const avg = mean(values);
  let acc = 0;
  for (let i = 0; i < values.length; i += 1) {
    const diff = (values[i] ?? 0) - avg;
    acc += diff * diff;
  }
  return acc / values.length;
}

/**
 * Population standard deviation of a numeric array.
 */
export function populationStd(values: readonly number[]): number {
  return Math.sqrt(populationVariance(values));
}

/**
 * Population coefficient of variation matching Python's `_daily_cv`.
 */
export function coefficientOfVariation(values: readonly number[]): number {
  if (values.length <= 1) return 0;
  const avg = mean(values);
  if (avg <= 0) return 0;
  return populationStd(values) / avg;
}

/**
 * Gini coefficient for non-negative daily load distribution in [0, 1].
 */
export function giniCoefficient(values: readonly number[]): number {
  if (values.length <= 1) return 0;
  const sorted = [...values].map((v) => Math.max(0, v)).sort((a, b) => a - b);
  const total = sum(sorted);
  if (total <= 0) return 0;
  let weighted = 0;
  for (let i = 0; i < sorted.length; i += 1) {
    weighted += (i + 1) * (sorted[i] ?? 0);
  }
  const n = sorted.length;
  return (2 * weighted) / (n * total) - (n + 1) / n;
}

/**
 * Normalized Shannon entropy of a non-negative allocation vector in [0, 1].
 */
export function normalizedEntropy(values: readonly number[]): number {
  if (values.length <= 1) return 1;
  const total = sum(values.map((v) => Math.max(0, v)));
  if (total <= 0) return 0;
  let h = 0;
  for (const v of values) {
    if (v > 0) {
      const p = v / total;
      h -= p * Math.log(p);
    }
  }
  return h / Math.log(values.length);
}

/**
 * Linearly interpolated quantile for q in [0, 1].
 */
export function quantile(values: readonly number[], q: number): number {
  if (values.length === 0) return 0;
  const clamped = Math.max(0, Math.min(1, q));
  const sorted = [...values].sort((a, b) => a - b);
  const pos = clamped * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  const frac = pos - lo;
  return (sorted[lo] ?? 0) * (1 - frac) + (sorted[hi] ?? 0) * frac;
}

/**
 * Median of a numeric array.
 */
export function median(values: readonly number[]): number {
  return quantile(values, 0.5);
}

/**
 * Clamp a number into [min, max].
 */
export function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

/**
 * Round a floating-point number to a fixed number of decimal places.
 */
export function roundTo(value: number, decimals: number): number {
  const factor = 10 ** Math.max(0, decimals);
  return Math.round(value * factor) / factor;
}

/**
 * Ordinary least squares linear regression returning slope, intercept, and R^2.
 */
export function linearRegression(
  xs: readonly number[],
  ys: readonly number[],
): { slope: number; intercept: number; rSquared: number } {
  const n = Math.min(xs.length, ys.length);
  if (n < 2) {
    return { slope: 0, intercept: n === 1 ? (ys[0] ?? 0) : 0, rSquared: 1 };
  }
  const mx = mean(xs.slice(0, n));
  const my = mean(ys.slice(0, n));
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i += 1) {
    const dx = (xs[i] ?? 0) - mx;
    const dy = (ys[i] ?? 0) - my;
    sxy += dx * dy;
    sxx += dx * dx;
    syy += dy * dy;
  }
  if (sxx <= 1e-12) {
    return { slope: 0, intercept: my, rSquared: 0 };
  }
  const slope = sxy / sxx;
  const intercept = my - slope * mx;
  const rSquared = syy <= 1e-12 ? 1 : (sxy * sxy) / (sxx * syy);
  return { slope, intercept, rSquared };
}

/**
 * Compute Brier score between predicted probabilities and binary targets.
 */
export function brierScore(preds: readonly number[], targets: readonly number[]): number {
  const n = Math.min(preds.length, targets.length);
  if (n === 0) return 0;
  let acc = 0;
  for (let i = 0; i < n; i += 1) {
    const diff = (preds[i] ?? 0) - (targets[i] ?? 0);
    acc += diff * diff;
  }
  return acc / n;
}

/**
 * Compute binary cross-entropy log loss with probability clipping.
 */
export function logLoss(preds: readonly number[], targets: readonly number[]): number {
  const n = Math.min(preds.length, targets.length);
  if (n === 0) return 0;
  const eps = 1e-9;
  let acc = 0;
  for (let i = 0; i < n; i += 1) {
    const p = clamp(preds[i] ?? 0.5, eps, 1 - eps);
    const y = clamp(targets[i] ?? 0, 0, 1);
    acc -= y * Math.log(p) + (1 - y) * Math.log(1 - p);
  }
  return acc / n;
}

/**
 * Root mean squared error between predicted and target arrays.
 */
export function rmse(preds: readonly number[], targets: readonly number[]): number {
  return Math.sqrt(brierScore(preds, targets));
}
