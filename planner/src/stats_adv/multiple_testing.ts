/**
 * Multiple-hypothesis testing corrections: Benjamini-Hochberg FDR,
 * Holm-Bonferroni step-down, and standard Bonferroni adjustments.
 */

export interface AdjustedPValue {
  readonly index: number;
  readonly rawP: number;
  readonly adjustedP: number;
  readonly reject: boolean;
}

function round6(n: number): number {
  return Math.round(Math.max(0, Math.min(1, n)) * 1_000_000) / 1_000_000;
}

/**
 * Benjamini-Hochberg false discovery rate (FDR) correction.
 */
export function adjustBenjaminiHochberg(
  pValues: readonly number[],
  alpha = 0.05,
): readonly AdjustedPValue[] {
  const m = pValues.length;
  if (m === 0) return [];
  const indexed = pValues.map((p, i) => ({ p: Math.max(0, Math.min(1, p)), i }));
  indexed.sort((a, b) => a.p - b.p);

  const q = Array<number>(m).fill(1);
  let runningMin = 1;
  for (let k = m - 1; k >= 0; k--) {
    const val = (indexed[k]!.p * m) / (k + 1);
    runningMin = Math.min(runningMin, val);
    q[k] = runningMin;
  }

  const out: AdjustedPValue[] = Array<AdjustedPValue>(m);
  for (let k = 0; k < m; k++) {
    const adj = round6(q[k]!);
    out[indexed[k]!.i] = {
      index: indexed[k]!.i,
      rawP: indexed[k]!.p,
      adjustedP: adj,
      reject: adj <= alpha,
    };
  }
  return out;
}

/**
 * Holm-Bonferroni step-down FWER correction.
 */
export function adjustHolmBonferroni(
  pValues: readonly number[],
  alpha = 0.05,
): readonly AdjustedPValue[] {
  const m = pValues.length;
  if (m === 0) return [];
  const indexed = pValues.map((p, i) => ({ p: Math.max(0, Math.min(1, p)), i }));
  indexed.sort((a, b) => a.p - b.p);

  const adj = Array<number>(m).fill(1);
  let runningMax = 0;
  for (let k = 0; k < m; k++) {
    const val = indexed[k]!.p * (m - k);
    runningMax = Math.max(runningMax, val);
    adj[k] = Math.min(1, runningMax);
  }

  const out: AdjustedPValue[] = Array<AdjustedPValue>(m);
  for (let k = 0; k < m; k++) {
    const a = round6(adj[k]!);
    out[indexed[k]!.i] = {
      index: indexed[k]!.i,
      rawP: indexed[k]!.p,
      adjustedP: a,
      reject: a <= alpha,
    };
  }
  return out;
}

/**
 * Standard Bonferroni FWER correction.
 */
export function adjustBonferroni(
  pValues: readonly number[],
  alpha = 0.05,
): readonly AdjustedPValue[] {
  const m = Math.max(1, pValues.length);
  return pValues.map((rawP, index) => {
    const adjustedP = round6(rawP * m);
    return { index, rawP, adjustedP, reject: adjustedP <= alpha };
  });
}
