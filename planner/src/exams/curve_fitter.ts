/**
 * Score-distribution curve fitter: linear shift, sqrt boost, power scaling,
 * normal z-score mapping, percentile estimation, and pass-rate audit.
 */

export interface CurveSummary {
  readonly method: "raw" | "linear_shift" | "sqrt_scale" | "z_target";
  readonly meanBefore: number;
  readonly meanAfter: number;
  readonly stdBefore: number;
  readonly stdAfter: number;
  readonly passRateBefore: number;
  readonly passRateAfter: number;
  readonly curvedScores: readonly number[];
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function mean(vals: readonly number[]): number {
  if (vals.length === 0) return 0;
  return vals.reduce((s, v) => s + v, 0) / vals.length;
}

function stdDev(vals: readonly number[], mu: number): number {
  if (vals.length < 2) return 0;
  const sumSq = vals.reduce((s, v) => s + (v - mu) * (v - mu), 0);
  return Math.sqrt(sumSq / vals.length);
}

/**
 * Compute empirical percentile rank in [0, 100] for a score within a cohort.
 */
export function empiricalPercentile(
  cohort: readonly number[],
  score: number,
): number {
  if (cohort.length === 0) return 0;
  let belowOrEqual = 0;
  for (const s of cohort) {
    if (s <= score) belowOrEqual++;
  }
  return round4((belowOrEqual / cohort.length) * 100);
}

/**
 * Apply a curve transformation to raw scores in `[0, maxScore]`.
 */
export function applyScoreCurve(
  rawScores: readonly number[],
  options: {
    readonly method: CurveSummary["method"];
    readonly maxScore?: number;
    readonly passThreshold?: number;
    readonly targetMean?: number;
    readonly targetStd?: number;
  },
): CurveSummary {
  const maxScore = options.maxScore ?? 100;
  const passThreshold = options.passThreshold ?? maxScore * 0.6;
  const clamp = (x: number) => round4(Math.max(0, Math.min(maxScore, x)));

  if (rawScores.length === 0) {
    return {
      method: options.method,
      meanBefore: 0,
      meanAfter: 0,
      stdBefore: 0,
      stdAfter: 0,
      passRateBefore: 0,
      passRateAfter: 0,
      curvedScores: [],
    };
  }

  const m0 = mean(rawScores);
  const s0 = stdDev(rawScores, m0);
  let curved: number[];

  if (options.method === "linear_shift") {
    const highest = Math.max(...rawScores);
    const delta = options.targetMean !== undefined ? options.targetMean - m0 : maxScore - highest;
    curved = rawScores.map((x) => clamp(x + delta));
  } else if (options.method === "sqrt_scale") {
    curved = rawScores.map((x) => clamp(Math.sqrt(Math.max(0, x) / maxScore) * maxScore));
  } else if (options.method === "z_target") {
    const tm = options.targetMean ?? maxScore * 0.75;
    const ts = options.targetStd ?? (s0 > 0 ? s0 : maxScore * 0.12);
    curved = rawScores.map((x) => {
      if (s0 < 1e-9) return clamp(tm);
      const z = (x - m0) / s0;
      return clamp(tm + z * ts);
    });
  } else {
    curved = rawScores.map((x) => clamp(x));
  }

  const m1 = mean(curved);
  const s1 = stdDev(curved, m1);
  const passBefore = rawScores.filter((x) => x >= passThreshold).length / rawScores.length;
  const passAfter = curved.filter((x) => x >= passThreshold).length / curved.length;

  return {
    method: options.method,
    meanBefore: round4(m0),
    meanAfter: round4(m1),
    stdBefore: round4(s0),
    stdAfter: round4(s1),
    passRateBefore: round4(passBefore),
    passRateAfter: round4(passAfter),
    curvedScores: curved,
  };
}
