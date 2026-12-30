/**
 * Advanced diagnostic anomaly detectors (IQR, MAD robust Z-score, CUSUM drift
 * monitor), burnout early-warning score, and exam readiness confidence intervals.
 */

import { normalQuantile } from "../math/distributions.js";

export interface AnomalyPoint {
  readonly index: number;
  readonly value: number;
  readonly score: number;
  readonly method: "iqr" | "mad" | "cusum";
  readonly direction: "high" | "low";
}

function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 === 1 ? s[mid]! : 0.5 * (s[mid - 1]! + s[mid]!);
}

/**
 * Detect outliers using Tukey's interquartile range (IQR) fence.
 */
export function detectIqrOutliers(values: readonly number[], k = 1.5): AnomalyPoint[] {
  if (values.length < 4) return [];
  const s = [...values].sort((a, b) => a - b);
  const q1 = s[Math.floor((s.length - 1) * 0.25)]!;
  const q3 = s[Math.floor((s.length - 1) * 0.75)]!;
  const iqr = Math.max(1e-6, q3 - q1);
  const lo = q1 - k * iqr;
  const hi = q3 + k * iqr;

  const out: AnomalyPoint[] = [];
  for (let i = 0; i < values.length; i += 1) {
    const v = values[i]!;
    if (v > hi) out.push({ index: i, value: v, score: round3((v - hi) / iqr), method: "iqr", direction: "high" });
    else if (v < lo) out.push({ index: i, value: v, score: round3((lo - v) / iqr), method: "iqr", direction: "low" });
  }
  return out;
}

/**
 * Detect outliers using Median Absolute Deviation (robust modified Z-score).
 */
export function detectMadOutliers(values: readonly number[], threshold = 3.5): AnomalyPoint[] {
  if (values.length < 3) return [];
  const med = median(values);
  const absDevs = values.map((v) => Math.abs(v - med));
  const mad = median(absDevs);
  if (mad < 1e-6) return [];

  const out: AnomalyPoint[] = [];
  for (let i = 0; i < values.length; i += 1) {
    const v = values[i]!;
    const modZ = (0.6745 * (v - med)) / mad;
    if (Math.abs(modZ) >= threshold) {
      out.push({
        index: i,
        value: v,
        score: round3(Math.abs(modZ)),
        method: "mad",
        direction: modZ > 0 ? "high" : "low",
      });
    }
  }
  return out;
}

/**
 * Detect sustained mean shifts using two-sided tabular CUSUM control limits.
 */
export function detectCusumShifts(
  values: readonly number[],
  targetMean: number,
  slack = 0.5,
  decisionInterval = 4.0,
): AnomalyPoint[] {
  if (values.length < 3) return [];
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const std = Math.sqrt(values.reduce((acc, v) => acc + (v - mean) * (v - mean), 0) / values.length) || 1;
  let pos = 0;
  let neg = 0;
  const out: AnomalyPoint[] = [];

  for (let i = 0; i < values.length; i += 1) {
    const z = (values[i]! - targetMean) / std;
    pos = Math.max(0, pos + z - slack);
    neg = Math.max(0, neg - z - slack);
    if (pos >= decisionInterval) {
      out.push({ index: i, value: values[i]!, score: round3(pos), method: "cusum", direction: "high" });
      pos = 0;
    } else if (neg >= decisionInterval) {
      out.push({ index: i, value: values[i]!, score: round3(neg), method: "cusum", direction: "low" });
      neg = 0;
    }
  }
  return out;
}

/**
 * Compute Wilson-like normal confidence interval for exam readiness proportion.
 */
export function computeReadinessConfidenceInterval(
  correctCount: number,
  totalCount: number,
  confidence = 0.95,
): { readonly estimate: number; readonly lower: number; readonly upper: number } {
  const n = Math.max(1, totalCount);
  const p = Math.min(1, Math.max(0, correctCount / n));
  const z = normalQuantile(0.5 + confidence * 0.5);
  const denom = 1 + (z * z) / n;
  const center = (p + (z * z) / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denom;
  return {
    estimate: round3(p),
    lower: round3(Math.max(0, center - half)),
    upper: round3(Math.min(1, center + half)),
  };
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}
