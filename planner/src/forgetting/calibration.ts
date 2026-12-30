/**
 * Pure TypeScript forgetting-curve stability calibration.
 *
 * Fits stability and optional shape parameters to logged recall observations
 * using deterministic log-spaced grid search followed by coordinate refinement.
 */

import { brierScore, clamp, logLoss, rmse, roundTo } from "../core/stats.js";
import type { CalibrationResult, CurveModelId, RecallObservation } from "../core/types.js";
import { evaluateRetention } from "./curves.js";

/**
 * Calibrate stability (and shape when applicable) from recall observations.
 */
export function calibrateCurveParams(
  observations: readonly RecallObservation[],
  model: CurveModelId = "exponential",
): CalibrationResult {
  if (observations.length === 0) {
    return {
      model,
      stabilityDays: 3.0,
      shape: model === "power" ? 0.65 : model === "ebbinghaus" ? 1.25 : 3.5,
      brierScore: 0,
      logLoss: 0,
      rmse: 0,
      observationCount: 0,
      converged: false,
      iterations: 0,
    };
  }

  const targets = observations.map((o) => clamp(o.recalled, 0, 1));
  const weights = observations.map((o) => Math.max(0.01, o.weight ?? 1));
  const totalWeight = weights.reduce((a, b) => a + b, 0);

  const evaluateLoss = (stabilityDays: number, shape: number): number => {
    let weightedSum = 0;
    for (let i = 0; i < observations.length; i += 1) {
      const obs = observations[i]!;
      const pred = evaluateRetention(obs.elapsedDays, { model, stabilityDays, shape });
      const err = pred - (targets[i] ?? 0);
      weightedSum += (weights[i] ?? 1) * err * err;
    }
    return weightedSum / totalWeight;
  };

  let bestS = 3.0;
  let bestShape = model === "power" ? 0.65 : model === "ebbinghaus" ? 1.25 : 3.5;
  let bestLoss = Number.POSITIVE_INFINITY;
  let iterations = 0;

  // Coarse log-grid over stability in [0.25, 90] days.
  const sMinLog = Math.log(0.25);
  const sMaxLog = Math.log(90);
  const shapeCandidates =
    model === "exponential"
      ? [1.0]
      : model === "power"
        ? [0.3, 0.5, 0.75, 1.0, 1.4]
        : model === "ebbinghaus"
          ? [0.8, 1.1, 1.25, 1.6, 2.2]
          : [2.0, 3.5, 5.0, 8.0];

  for (const shape of shapeCandidates) {
    for (let i = 0; i <= 40; i += 1) {
      const s = Math.exp(sMinLog + ((sMaxLog - sMinLog) * i) / 40);
      const loss = evaluateLoss(s, shape);
      iterations += 1;
      if (loss < bestLoss) {
        bestLoss = loss;
        bestS = s;
        bestShape = shape;
      }
    }
  }

  // Local golden-step coordinate refinement.
  let stepLogS = 0.2;
  let stepShape = model === "exponential" ? 0 : 0.2;

  for (let round = 0; round < 24; round += 1) {
    let improved = false;
    for (const dir of [-1, 1]) {
      const candS = clamp(bestS * Math.exp(dir * stepLogS), 0.1, 180);
      const loss = evaluateLoss(candS, bestShape);
      iterations += 1;
      if (loss + 1e-12 < bestLoss) {
        bestLoss = loss;
        bestS = candS;
        improved = true;
      }
    }
    if (model !== "exponential") {
      for (const dir of [-1, 1]) {
        const candShape = clamp(bestShape + dir * stepShape, 0.15, 12.0);
        const loss = evaluateLoss(bestS, candShape);
        iterations += 1;
        if (loss + 1e-12 < bestLoss) {
          bestLoss = loss;
          bestShape = candShape;
          improved = true;
        }
      }
    }
    if (!improved) {
      stepLogS *= 0.55;
      stepShape *= 0.55;
      if (stepLogS < 1e-4) break;
    }
  }

  const preds = observations.map((obs) =>
    evaluateRetention(obs.elapsedDays, { model, stabilityDays: bestS, shape: bestShape }),
  );

  return {
    model,
    stabilityDays: roundTo(bestS, 4),
    shape: roundTo(bestShape, 4),
    brierScore: roundTo(brierScore(preds, targets), 6),
    logLoss: roundTo(logLoss(preds, targets), 6),
    rmse: roundTo(rmse(preds, targets), 6),
    observationCount: observations.length,
    converged: stepLogS < 0.02,
    iterations,
  };
}
