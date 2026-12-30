/**
 * Time-series smoothing, seasonal decomposition, autocorrelation, and
 * exponential forecasting for study-load analytics.
 */

export interface HoltWintersForecast {
  readonly fitted: readonly number[];
  readonly forecasts: readonly number[];
  readonly level: number;
  readonly trend: number;
  readonly seasonal: readonly number[];
  readonly mse: number;
}

export interface DecompositionResult {
  readonly trend: readonly number[];
  readonly seasonal: readonly number[];
  readonly residual: readonly number[];
}

export function ewma(values: readonly number[], alpha = 0.3): number[] {
  if (values.length === 0) return [];
  const a = Math.min(1, Math.max(0.01, alpha));
  const out: number[] = [values[0]!];
  for (let i = 1; i < values.length; i += 1) {
    out.push(a * values[i]! + (1 - a) * out[i - 1]!);
  }
  return out;
}

/**
 * Holt's double exponential smoothing with trend forecasting.
 */
export function holtLinearForecast(
  values: readonly number[],
  horizon: number,
  alpha = 0.35,
  beta = 0.15,
): { readonly fitted: readonly number[]; readonly forecasts: readonly number[] } {
  if (values.length === 0) return { fitted: [], forecasts: new Array<number>(horizon).fill(0) };
  if (values.length === 1) {
    return { fitted: [values[0]!], forecasts: new Array<number>(horizon).fill(values[0]!) };
  }
  let level = values[0]!;
  let trend = values[1]! - values[0]!;
  const fitted: number[] = [level];

  for (let t = 1; t < values.length; t += 1) {
    const prevLevel = level;
    fitted.push(prevLevel + trend);
    level = alpha * values[t]! + (1 - alpha) * (prevLevel + trend);
    trend = beta * (level - prevLevel) + (1 - beta) * trend;
  }

  const forecasts: number[] = [];
  for (let h = 1; h <= horizon; h += 1) {
    forecasts.push(Math.round((level + h * trend) * 1000) / 1000);
  }
  return { fitted, forecasts };
}

/**
 * Additive Holt-Winters triple exponential smoothing for weekly/seasonal data.
 */
export function holtWintersAdditive(
  values: readonly number[],
  period: number,
  horizon: number,
  alpha = 0.3,
  beta = 0.1,
  gamma = 0.25,
): HoltWintersForecast {
  const m = Math.max(2, Math.floor(period));
  if (values.length < m * 2) {
    const fallback = holtLinearForecast(values, horizon, alpha, beta);
    return {
      fitted: fallback.fitted,
      forecasts: fallback.forecasts,
      level: values[values.length - 1] ?? 0,
      trend: 0,
      seasonal: new Array<number>(m).fill(0),
      mse: 0,
    };
  }

  let level = 0;
  for (let i = 0; i < m; i += 1) level += values[i]!;
  level /= m;

  let trend = 0;
  for (let i = 0; i < m; i += 1) trend += (values[i + m]! - values[i]!) / m;
  trend /= m;

  const seasonal = new Array<number>(m).fill(0);
  for (let i = 0; i < m; i += 1) seasonal[i] = values[i]! - level;

  const fitted: number[] = [];
  let sqErr = 0;

  for (let t = 0; t < values.length; t += 1) {
    const sIdx = t % m;
    const prevSeasonal = seasonal[sIdx]!;
    const pred = level + trend + prevSeasonal;
    fitted.push(pred);
    const err = values[t]! - pred;
    sqErr += err * err;

    const prevLevel = level;
    level = alpha * (values[t]! - prevSeasonal) + (1 - alpha) * (prevLevel + trend);
    trend = beta * (level - prevLevel) + (1 - beta) * trend;
    seasonal[sIdx] = gamma * (values[t]! - level) + (1 - gamma) * prevSeasonal;
  }

  const forecasts: number[] = [];
  for (let h = 1; h <= horizon; h += 1) {
    const sIdx = (values.length + h - 1) % m;
    forecasts.push(Math.round((level + h * trend + seasonal[sIdx]!) * 1000) / 1000);
  }

  return {
    fitted,
    forecasts,
    level,
    trend,
    seasonal,
    mse: Math.round((sqErr / values.length) * 10000) / 10000,
  };
}

/**
 * Additive STL-like decomposition into centered moving-average trend,
 * periodic seasonal component, and residual series.
 */
export function decomposeTimeSeries(
  values: readonly number[],
  period: number,
): DecompositionResult {
  const n = values.length;
  const m = Math.max(2, Math.floor(period));
  const half = Math.floor(m / 2);

  const trend = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i += 1) {
    const lo = Math.max(0, i - half);
    const hi = Math.min(n - 1, i + half);
    let sum = 0;
    for (let j = lo; j <= hi; j += 1) sum += values[j]!;
    trend[i] = sum / (hi - lo + 1);
  }

  const seasonalSum = new Array<number>(m).fill(0);
  const seasonalCnt = new Array<number>(m).fill(0);
  for (let i = 0; i < n; i += 1) {
    const idx = i % m;
    seasonalSum[idx] = seasonalSum[idx]! + (values[i]! - trend[i]!);
    seasonalCnt[idx] = seasonalCnt[idx]! + 1;
  }
  const seasonalPattern = seasonalSum.map((s, i) => (seasonalCnt[i]! > 0 ? s / seasonalCnt[i]! : 0));
  const patternMean = seasonalPattern.reduce((a, b) => a + b, 0) / m;
  const centeredSeasonal = seasonalPattern.map((v) => v - patternMean);

  const seasonal = values.map((_, i) => centeredSeasonal[i % m]!);
  const residual = values.map((v, i) => v - trend[i]! - seasonal[i]!);

  return { trend, seasonal, residual };
}

/**
 * Compute sample autocorrelation coefficients up to `maxLag`.
 */
export function autocorrelation(values: readonly number[], maxLag: number): number[] {
  const n = values.length;
  if (n === 0) return [];
  const mean = values.reduce((a, b) => a + b, 0) / n;
  const denom = values.reduce((acc, v) => acc + (v - mean) * (v - mean), 0);
  const out: number[] = [];

  for (let lag = 0; lag <= Math.min(maxLag, n - 1); lag += 1) {
    if (denom <= 1e-12) {
      out.push(lag === 0 ? 1 : 0);
      continue;
    }
    let num = 0;
    for (let i = lag; i < n; i += 1) {
      num += (values[i]! - mean) * (values[i - lag]! - mean);
    }
    out.push(Math.round((num / denom) * 10000) / 10000);
  }
  return out;
}
