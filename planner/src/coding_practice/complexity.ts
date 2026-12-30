/**
 * Empirical asymptotic time-complexity estimator using log-log regression
 * over observed `(n, runtimeMs)` benchmark points.
 */

export type ComplexityClass =
  | "O(1)"
  | "O(log n)"
  | "O(n)"
  | "O(n log n)"
  | "O(n^2)"
  | "O(n^3)"
  | "O(2^n)";

export interface TimingSample {
  readonly inputSize: number;
  readonly runtimeMs: number;
}

export interface ComplexityEstimate {
  readonly bestClass: ComplexityClass;
  readonly logLogSlope: number;
  readonly rSquared: number;
  readonly projectedAt10xMs: number;
}

const CLASSES: readonly { readonly label: ComplexityClass; readonly fn: (n: number) => number }[] = [
  { label: "O(1)", fn: () => 1 },
  { label: "O(log n)", fn: (n) => Math.log2(Math.max(2, n)) },
  { label: "O(n)", fn: (n) => n },
  { label: "O(n log n)", fn: (n) => n * Math.log2(Math.max(2, n)) },
  { label: "O(n^2)", fn: (n) => n * n },
  { label: "O(n^3)", fn: (n) => n * n * n },
  { label: "O(2^n)", fn: (n) => Math.pow(2, Math.min(40, n)) },
];

function computeRSquared(actual: readonly number[], predicted: readonly number[]): number {
  const meanY = actual.reduce((s, y) => s + y, 0) / actual.length;
  let ssTot = 0;
  let ssRes = 0;
  for (let i = 0; i < actual.length; i++) {
    const dy = actual[i]! - meanY;
    const dr = actual[i]! - predicted[i]!;
    ssTot += dy * dy;
    ssRes += dr * dr;
  }
  if (ssTot < 1e-12) return 1;
  return Math.max(0, 1 - ssRes / ssTot);
}

/**
 * Fit the best-matching asymptotic complexity class to benchmark samples.
 */
export function estimateTimeComplexity(
  samples: readonly TimingSample[],
): ComplexityEstimate {
  const valid = samples.filter((s) => s.inputSize > 0 && s.runtimeMs >= 0);
  if (valid.length < 2) {
    throw new Error("At least 2 valid timing samples are required");
  }

  const logX = valid.map((s) => Math.log(s.inputSize));
  const logY = valid.map((s) => Math.log(Math.max(1e-6, s.runtimeMs)));
  const mx = logX.reduce((a, b) => a + b, 0) / valid.length;
  const my = logY.reduce((a, b) => a + b, 0) / valid.length;
  let num = 0;
  let den = 0;
  for (let i = 0; i < valid.length; i++) {
    const dx = logX[i]! - mx;
    num += dx * (logY[i]! - my);
    den += dx * dx;
  }
  const slope = den < 1e-12 ? 0 : num / den;

  const actualY = valid.map((s) => s.runtimeMs);
  let bestLabel: ComplexityClass = "O(n)";
  let bestR2 = -1;
  let bestScale = 1;

  for (const cls of CLASSES) {
    const basis = valid.map((s) => cls.fn(s.inputSize));
    const denom = basis.reduce((s, b) => s + b * b, 0);
    if (denom < 1e-12 || !Number.isFinite(denom)) continue;
    const scale = Math.max(0, basis.reduce((s, b, i) => s + b * actualY[i]!, 0) / denom);
    const pred = basis.map((b) => b * scale);
    const r2 = computeRSquared(actualY, pred);
    if (r2 > bestR2) {
      bestR2 = r2;
      bestLabel = cls.label;
      bestScale = scale;
    }
  }

  const maxN = Math.max(...valid.map((s) => s.inputSize));
  const bestFn = CLASSES.find((c) => c.label === bestLabel)!.fn;
  const projected = bestScale * bestFn(maxN * 10);

  return {
    bestClass: bestLabel,
    logLogSlope: Math.round(slope * 1000) / 1000,
    rSquared: Math.round(bestR2 * 10000) / 10000,
    projectedAt10xMs: Math.round(Math.min(1e12, projected) * 100) / 100,
  };
}
