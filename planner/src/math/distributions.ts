/**
 * Special functions and probability distributions (Normal, Student-t, Gamma,
 * Beta, Poisson) with PDF/PMF, CDF, inverse quantile, and Welch's t-test.
 */

const LANCZOS_COEFFS: readonly number[] = [
  676.5203681218851,
  -1259.1392167224028,
  771.32342877765313,
  -176.61502916214059,
  12.507343278686905,
  -0.13857109526572012,
  9.9843695780195716e-6,
  1.5056327351493116e-7,
];

/**
 * Natural logarithm of the Gamma function via Lanczos approximation.
 */
export function logGamma(z: number): number {
  if (z < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  }
  let x = 0.99999999999980993;
  const zm = z - 1;
  for (let i = 0; i < LANCZOS_COEFFS.length; i += 1) {
    x += LANCZOS_COEFFS[i]! / (zm + i + 1);
  }
  const t = zm + LANCZOS_COEFFS.length - 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (zm + 0.5) * Math.log(t) - t + Math.log(x);
}

export function gammaFn(z: number): number {
  return Math.exp(logGamma(z));
}

/**
 * Error function erf(x) using Abramowitz & Stegun 7.1.26 approximation.
 */
export function erf(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const y =
    1 -
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t +
      0.254829592) *
      t) *
      Math.exp(-ax * ax);
  return sign * y;
}

export function normalPdf(x: number, mean = 0, std = 1): number {
  const s = Math.max(1e-12, std);
  const z = (x - mean) / s;
  return Math.exp(-0.5 * z * z) / (s * Math.sqrt(2 * Math.PI));
}

export function normalCdf(x: number, mean = 0, std = 1): number {
  const s = Math.max(1e-12, std);
  return 0.5 * (1 + erf((x - mean) / (s * Math.SQRT2)));
}

/**
 * Standard normal inverse CDF (quantile) via bisection to 1e-8 precision.
 */
export function normalQuantile(p: number, mean = 0, std = 1): number {
  if (p <= 0 || p >= 1) throw new RangeError("Quantile probability must be in (0, 1)");
  let lo = -8;
  let hi = 8;
  for (let i = 0; i < 64; i += 1) {
    const mid = 0.5 * (lo + hi);
    if (normalCdf(mid) < p) lo = mid;
    else hi = mid;
  }
  return mean + std * 0.5 * (lo + hi);
}

/**
 * Regularized lower incomplete gamma function P(a, x).
 */
export function regularizedGammaP(a: number, x: number): number {
  if (x <= 0) return 0;
  if (x < a + 1) {
    let ap = a;
    let sum = 1 / a;
    let del = sum;
    for (let n = 1; n <= 200; n += 1) {
      ap += 1;
      del *= x / ap;
      sum += del;
      if (Math.abs(del) < Math.abs(sum) * 1e-10) break;
    }
    return Math.min(1, Math.max(0, sum * Math.exp(-x + a * Math.log(x) - logGamma(a))));
  }
  let b = x + 1 - a;
  let c = 1 / 1e-30;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i <= 200; i += 1) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < 1e-30) d = 1e-30;
    c = b + an / c;
    if (Math.abs(c) < 1e-30) c = 1e-30;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 1e-10) break;
  }
  const q = Math.exp(-x + a * Math.log(x) - logGamma(a)) * h;
  return Math.min(1, Math.max(0, 1 - q));
}

export function gammaPdf(x: number, shape: number, rate = 1): number {
  if (x <= 0) return 0;
  return Math.exp(shape * Math.log(rate) + (shape - 1) * Math.log(x) - rate * x - logGamma(shape));
}

export function gammaCdf(x: number, shape: number, rate = 1): number {
  if (x <= 0) return 0;
  return regularizedGammaP(shape, rate * x);
}

export function betaPdf(x: number, alpha: number, beta: number): number {
  if (x <= 0 || x >= 1) return 0;
  const logB = logGamma(alpha) + logGamma(beta) - logGamma(alpha + beta);
  return Math.exp((alpha - 1) * Math.log(x) + (beta - 1) * Math.log(1 - x) - logB);
}

function betaContinuedFraction(x: number, a: number, b: number): number {
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < 1e-30) d = 1e-30;
  d = 1 / d;
  let h = d;

  for (let m = 1; m <= 200; m += 1) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < 1e-30) d = 1e-30;
    c = 1 + aa / c;
    if (Math.abs(c) < 1e-30) c = 1e-30;
    d = 1 / d;
    h *= d * c;

    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < 1e-30) d = 1e-30;
    c = 1 + aa / c;
    if (Math.abs(c) < 1e-30) c = 1e-30;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 1e-10) break;
  }
  return h;
}

/**
 * Regularized incomplete beta function I_x(alpha, beta).
 */
export function betaCdf(x: number, alpha: number, beta: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(
    logGamma(alpha + beta) -
      logGamma(alpha) -
      logGamma(beta) +
      alpha * Math.log(x) +
      beta * Math.log(1 - x),
  );
  if (x < (alpha + 1) / (alpha + beta + 2)) {
    return (bt * betaContinuedFraction(x, alpha, beta)) / alpha;
  }
  return 1 - (bt * betaContinuedFraction(1 - x, beta, alpha)) / beta;
}

export function betaQuantile(p: number, alpha: number, beta: number): number {
  if (p <= 0) return 0;
  if (p >= 1) return 1;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 64; i += 1) {
    const mid = 0.5 * (lo + hi);
    if (betaCdf(mid, alpha, beta) < p) lo = mid;
    else hi = mid;
  }
  return 0.5 * (lo + hi);
}

export function poissonPmf(k: number, lambda: number): number {
  if (k < 0 || !Number.isInteger(k) || lambda < 0) return 0;
  if (lambda === 0) return k === 0 ? 1 : 0;
  return Math.exp(k * Math.log(lambda) - lambda - logGamma(k + 1));
}

export function poissonCdf(k: number, lambda: number): number {
  if (k < 0) return 0;
  let sum = 0;
  const upper = Math.floor(k);
  for (let i = 0; i <= upper; i += 1) sum += poissonPmf(i, lambda);
  return Math.min(1, sum);
}

export function studentTPdf(t: number, df: number): number {
  const logC = logGamma(0.5 * (df + 1)) - logGamma(0.5 * df) - 0.5 * Math.log(df * Math.PI);
  return Math.exp(logC - 0.5 * (df + 1) * Math.log(1 + (t * t) / df));
}

export function studentTCdf(t: number, df: number): number {
  const x = df / (df + t * t);
  const ib = betaCdf(x, 0.5 * df, 0.5);
  return t >= 0 ? 1 - 0.5 * ib : 0.5 * ib;
}

export interface WelchTTestResult {
  readonly tStatistic: number;
  readonly degreesOfFreedom: number;
  readonly pValueTwoSided: number;
  readonly meanDiff: number;
  readonly significantAt05: boolean;
}

/**
 * Two-sample Welch's t-test for comparing study plan scores without assuming
 * equal population variances.
 */
export function welchTTest(a: readonly number[], b: readonly number[]): WelchTTestResult {
  if (a.length < 2 || b.length < 2) {
    throw new Error("Welch t-test requires at least 2 observations per group");
  }
  const stats = (arr: readonly number[]): { readonly mean: number; readonly variance: number } => {
    const mean = arr.reduce((s, v) => s + v, 0) / arr.length;
    const variance = arr.reduce((s, v) => s + (v - mean) * (v - mean), 0) / (arr.length - 1);
    return { mean, variance };
  };
  const sa = stats(a);
  const sb = stats(b);
  const se2a = sa.variance / a.length;
  const se2b = sb.variance / b.length;
  const se = Math.sqrt(Math.max(1e-12, se2a + se2b));
  const tStat = (sa.mean - sb.mean) / se;
  const denom =
    (se2a * se2a) / (a.length - 1) + (se2b * se2b) / (b.length - 1);
  const df = denom > 1e-12 ? ((se2a + se2b) * (se2a + se2b)) / denom : a.length + b.length - 2;
  const pTwo = Math.min(1, 2 * (1 - studentTCdf(Math.abs(tStat), df)));

  return {
    tStatistic: Math.round(tStat * 10000) / 10000,
    degreesOfFreedom: Math.round(df * 100) / 100,
    pValueTwoSided: Math.round(pTwo * 100000) / 100000,
    meanDiff: Math.round((sa.mean - sb.mean) * 10000) / 10000,
    significantAt05: pTwo < 0.05,
  };
}
