/**
 * Chi-squared goodness-of-fit and contingency-table independence tests
 * with Cramer's V effect size.
 */

import { regularizedGammaP } from "../math/distributions.js";

export interface ChiSquaredResult {
  readonly statistic: number;
  readonly degreesOfFreedom: number;
  readonly pValue: number;
  readonly cramersV?: number;
  readonly significantAt05: boolean;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function chiSquaredUpperTail(stat: number, df: number): number {
  if (df <= 0 || stat <= 0) return 1;
  return Math.max(0, Math.min(1, 1 - regularizedGammaP(df / 2, stat / 2)));
}

/**
 * Chi-squared goodness-of-fit test comparing observed counts against expected counts.
 */
export function chiSquaredGoodnessOfFit(
  observed: readonly number[],
  expected: readonly number[],
): ChiSquaredResult {
  if (observed.length !== expected.length || observed.length < 2) {
    throw new Error("Observed and expected arrays must have equal length >= 2");
  }
  let stat = 0;
  for (let i = 0; i < observed.length; i++) {
    const exp = expected[i]!;
    if (exp <= 0) throw new Error("Expected counts must be strictly positive");
    const diff = observed[i]! - exp;
    stat += (diff * diff) / exp;
  }
  const df = observed.length - 1;
  const p = chiSquaredUpperTail(stat, df);
  return {
    statistic: round4(stat),
    degreesOfFreedom: df,
    pValue: round4(p),
    significantAt05: p < 0.05,
  };
}

/**
 * Chi-squared test of independence on an R x C contingency table.
 */
export function chiSquaredIndependence(
  table: readonly (readonly number[])[],
): ChiSquaredResult {
  const rows = table.length;
  if (rows < 2) throw new Error("Contingency table requires at least 2 rows");
  const cols = table[0]!.length;
  if (cols < 2) throw new Error("Contingency table requires at least 2 columns");

  const rowSums = Array<number>(rows).fill(0);
  const colSums = Array<number>(cols).fill(0);
  let total = 0;

  for (let r = 0; r < rows; r++) {
    if (table[r]!.length !== cols) throw new Error("Ragged contingency table");
    for (let c = 0; c < cols; c++) {
      const v = table[r]![c]!;
      rowSums[r] = rowSums[r]! + v;
      colSums[c] = colSums[c]! + v;
      total += v;
    }
  }
  if (total <= 0) throw new Error("Contingency table total must be positive");

  let stat = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const exp = (rowSums[r]! * colSums[c]!) / total;
      if (exp <= 0) continue;
      const diff = table[r]![c]! - exp;
      stat += (diff * diff) / exp;
    }
  }
  const df = (rows - 1) * (cols - 1);
  const p = chiSquaredUpperTail(stat, df);
  const minDim = Math.min(rows - 1, cols - 1);
  const cramersV = minDim > 0 ? Math.sqrt(stat / (total * minDim)) : 0;

  return {
    statistic: round4(stat),
    degreesOfFreedom: df,
    pValue: round4(p),
    cramersV: round4(cramersV),
    significantAt05: p < 0.05,
  };
}
