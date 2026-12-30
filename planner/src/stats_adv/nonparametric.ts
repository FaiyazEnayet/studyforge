/**
 * Non-parametric hypothesis tests: Mann-Whitney U (tie-corrected normal
 * approximation) and Wilcoxon signed-rank test.
 */

import { normalCdf } from "../math/distributions.js";

export interface NonParametricTestResult {
  readonly statistic: number;
  readonly zScore: number;
  readonly pValueTwoSided: number;
  readonly significantAt05: boolean;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function assignAverageRanks(values: readonly number[]): {
  readonly ranks: number[];
  readonly tieCorrection: number;
} {
  const indexed = values.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
  const ranks = Array<number>(values.length).fill(0);
  let tieCorrection = 0;

  let start = 0;
  while (start < indexed.length) {
    let end = start + 1;
    while (end < indexed.length && indexed[end]!.v === indexed[start]!.v) end++;
    const avgRank = (start + 1 + end) / 2;
    for (let k = start; k < end; k++) {
      ranks[indexed[k]!.i] = avgRank;
    }
    const t = end - start;
    if (t > 1) tieCorrection += t * t * t - t;
    start = end;
  }
  return { ranks, tieCorrection };
}

/**
 * Two-sided Mann-Whitney U test comparing two independent samples.
 */
export function mannWhitneyUTest(
  sampleA: readonly number[],
  sampleB: readonly number[],
): NonParametricTestResult {
  const n1 = sampleA.length;
  const n2 = sampleB.length;
  if (n1 === 0 || n2 === 0) throw new Error("Samples must be non-empty");

  const combined = [...sampleA, ...sampleB];
  const { ranks, tieCorrection } = assignAverageRanks(combined);
  let rankSumA = 0;
  for (let i = 0; i < n1; i++) rankSumA += ranks[i]!;

  const uA = rankSumA - (n1 * (n1 + 1)) / 2;
  const uB = n1 * n2 - uA;
  const u = Math.min(uA, uB);

  const N = n1 + n2;
  const meanU = (n1 * n2) / 2;
  const tieTerm = N > 1 ? tieCorrection / (N * (N - 1)) : 0;
  const varU = ((n1 * n2) / 12) * Math.max(0, N + 1 - tieTerm);
  const sdU = Math.sqrt(varU);
  const z = sdU < 1e-12 ? 0 : (uA - meanU) / sdU;
  const p = Math.max(0, Math.min(1, 2 * (1 - normalCdf(Math.abs(z)))));

  return {
    statistic: round4(u),
    zScore: round4(z),
    pValueTwoSided: round4(p),
    significantAt05: p < 0.05,
  };
}

/**
 * Two-sided Wilcoxon signed-rank test for paired observations.
 */
export function wilcoxonSignedRankTest(
  before: readonly number[],
  after: readonly number[],
): NonParametricTestResult {
  if (before.length !== after.length || before.length === 0) {
    throw new Error("Paired arrays must be equal length and non-empty");
  }
  const diffs: number[] = [];
  for (let i = 0; i < before.length; i++) {
    const d = after[i]! - before[i]!;
    if (d !== 0) diffs.push(d);
  }
  const n = diffs.length;
  if (n === 0) {
    return { statistic: 0, zScore: 0, pValueTwoSided: 1, significantAt05: false };
  }

  const absDiffs = diffs.map((d) => Math.abs(d));
  const { ranks, tieCorrection } = assignAverageRanks(absDiffs);
  let wPlus = 0;
  let wMinus = 0;
  for (let i = 0; i < n; i++) {
    if (diffs[i]! > 0) wPlus += ranks[i]!;
    else wMinus += ranks[i]!;
  }
  const w = Math.min(wPlus, wMinus);
  const meanW = (n * (n + 1)) / 4;
  const varW = (n * (n + 1) * (2 * n + 1)) / 24 - tieCorrection / 48;
  const sdW = Math.sqrt(Math.max(0, varW));
  const z = sdW < 1e-12 ? 0 : (wPlus - meanW) / sdW;
  const p = Math.max(0, Math.min(1, 2 * (1 - normalCdf(Math.abs(z)))));

  return {
    statistic: round4(w),
    zScore: round4(z),
    pValueTwoSided: round4(p),
    significantAt05: p < 0.05,
  };
}
