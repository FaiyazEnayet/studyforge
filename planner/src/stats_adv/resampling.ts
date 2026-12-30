/**
 * Deterministic resampling inference: two-sample permutation test runner and
 * bootstrap percentile confidence intervals.
 */

import { SeededRng } from "../core/prng.js";

export interface PermutationTestResult {
  readonly observedDiff: number;
  readonly pValueTwoSided: number;
  readonly iterations: number;
}

export interface BootstrapCiResult {
  readonly estimate: number;
  readonly lower: number;
  readonly upper: number;
  readonly confidenceLevel: number;
  readonly iterations: number;
}

function mean(vals: readonly number[]): number {
  if (vals.length === 0) return 0;
  return vals.reduce((s, v) => s + v, 0) / vals.length;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

/**
 * Two-sided permutation test for difference in means between two groups.
 */
export function runPermutationMeanTest(
  groupA: readonly number[],
  groupB: readonly number[],
  iterations = 1000,
  seed = 42,
): PermutationTestResult {
  const nA = groupA.length;
  const nB = groupB.length;
  if (nA === 0 || nB === 0) throw new Error("Groups must be non-empty");

  const observedDiff = mean(groupA) - mean(groupB);
  const absObs = Math.abs(observedDiff);
  const pool = [...groupA, ...groupB];
  const rng = new SeededRng(seed);
  const iters = Math.max(50, iterations);
  let extreme = 0;

  for (let r = 0; r < iters; r++) {
    for (let i = pool.length - 1; i > 0; i--) {
      const j = rng.nextInt(0, i);
      const tmp = pool[i]!;
      pool[i] = pool[j]!;
      pool[j] = tmp;
    }
    let sumA = 0;
    let sumB = 0;
    for (let i = 0; i < nA; i++) sumA += pool[i]!;
    for (let i = nA; i < pool.length; i++) sumB += pool[i]!;
    const diff = sumA / nA - sumB / nB;
    if (Math.abs(diff) >= absObs - 1e-12) extreme++;
  }

  return {
    observedDiff: round4(observedDiff),
    pValueTwoSided: round4((extreme + 1) / (iters + 1)),
    iterations: iters,
  };
}

/**
 * Deterministic bootstrap percentile confidence interval for the sample mean.
 */
export function bootstrapMeanConfidenceInterval(
  sample: readonly number[],
  options?: {
    readonly confidenceLevel?: number;
    readonly iterations?: number;
    readonly seed?: number;
  },
): BootstrapCiResult {
  if (sample.length === 0) throw new Error("Sample must be non-empty");
  const confidenceLevel = Math.max(0.5, Math.min(0.999, options?.confidenceLevel ?? 0.95));
  const iterations = Math.max(50, options?.iterations ?? 1000);
  const rng = new SeededRng(options?.seed ?? 42);
  const n = sample.length;
  const bootMeans: number[] = [];

  for (let r = 0; r < iterations; r++) {
    let sum = 0;
    for (let i = 0; i < n; i++) {
      sum += sample[rng.nextInt(0, n - 1)]!;
    }
    bootMeans.push(sum / n);
  }
  bootMeans.sort((a, b) => a - b);

  const alpha = 1 - confidenceLevel;
  const loIdx = Math.max(0, Math.floor((alpha / 2) * (iterations - 1)));
  const hiIdx = Math.min(iterations - 1, Math.ceil((1 - alpha / 2) * (iterations - 1)));

  return {
    estimate: round4(mean(sample)),
    lower: round4(bootMeans[loIdx]!),
    upper: round4(bootMeans[hiIdx]!),
    confidenceLevel,
    iterations,
  };
}
