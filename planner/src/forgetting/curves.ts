/**
 * Forgetting-curve retention probability models.
 *
 * Implements exponential, power-law, Ebbinghaus logarithmic, and
 * double-exponential retention curves mapping elapsed days since last review
 * to predicted recall probability in [0, 1].
 */

import { clamp } from "../core/stats.js";
import type { CurveModelId, CurveParams } from "../core/types.js";

/**
 * Evaluate retention probability R(t) in [0, 1] for elapsed time t >= 0 days.
 */
export function evaluateRetention(elapsedDays: number, params: CurveParams): number {
  const t = Math.max(0, elapsedDays);
  const s = Math.max(0.05, params.stabilityDays);
  const floor = clamp(params.floor ?? 0, 0, 0.5);

  let raw: number;
  switch (params.model) {
    case "exponential": {
      raw = Math.exp(-t / s);
      break;
    }
    case "power": {
      const beta = clamp(params.shape ?? 0.5, 0.1, 3.0);
      raw = Math.pow(1 + t / s, -beta);
      break;
    }
    case "ebbinghaus": {
      const c = clamp(params.shape ?? 1.25, 0.25, 4.0);
      const lnT = Math.log(t * 24 * 60 + 1); // minutes-scale logarithmic decay
      const denom = Math.pow(lnT, c) + s * 10;
      raw = t === 0 ? 1 : (s * 10) / denom;
      break;
    }
    case "double_exponential": {
      const wFast = clamp(params.fastWeight ?? 0.45, 0, 1);
      const fastFactor = clamp(params.shape ?? 4.0, 1.2, 20.0);
      const fast = Math.exp(-(t * fastFactor) / s);
      const slow = Math.exp(-t / (s * 2.2));
      raw = wFast * fast + (1 - wFast) * slow;
      break;
    }
  }

  return clamp(floor + (1 - floor) * raw, 0, 1);
}

/**
 * Solve for the elapsed days at which retention drops to `targetRecall`.
 */
export function timeToRecallThreshold(
  targetRecall: number,
  params: CurveParams,
  maxDays = 365,
): number {
  const target = clamp(targetRecall, 0.01, 0.999);
  if (evaluateRetention(0, params) <= target) return 0;
  if (evaluateRetention(maxDays, params) >= target) return maxDays;

  let lo = 0;
  let hi = maxDays;
  for (let i = 0; i < 40; i += 1) {
    const mid = 0.5 * (lo + hi);
    if (evaluateRetention(mid, params) > target) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return 0.5 * (lo + hi);
}

/**
 * Sample a forgetting curve across evenly spaced day points for plotting.
 */
export function sampleRetentionCurve(
  params: CurveParams,
  startDay: number,
  endDay: number,
  steps = 40,
): { day: number; recall: number }[] {
  const points: { day: number; recall: number }[] = [];
  const count = Math.max(2, steps);
  const span = Math.max(0.01, endDay - startDay);
  for (let i = 0; i < count; i += 1) {
    const day = startDay + (span * i) / (count - 1);
    points.push({
      day,
      recall: evaluateRetention(day - startDay, params),
    });
  }
  return points;
}

/**
 * Default baseline curve parameters for a given model and difficulty [1..5].
 */
export function defaultCurveParams(model: CurveModelId, difficulty = 2.5): CurveParams {
  const d = clamp(difficulty, 0.5, 5);
  const baseStability = clamp(4.8 - 0.65 * d, 1.0, 6.0);
  switch (model) {
    case "exponential":
      return { model, stabilityDays: baseStability, floor: 0 };
    case "power":
      return { model, stabilityDays: baseStability * 0.85, shape: 0.65, floor: 0 };
    case "ebbinghaus":
      return { model, stabilityDays: baseStability * 0.9, shape: 1.25, floor: 0 };
    case "double_exponential":
      return {
        model,
        stabilityDays: baseStability,
        shape: 3.5,
        fastWeight: 0.4,
        floor: 0,
      };
  }
}

/**
 * Compare half-life (days until recall hits 0.5) across curve models.
 */
export function halfLifeDays(params: CurveParams): number {
  return timeToRecallThreshold(0.5, params, 730);
}
