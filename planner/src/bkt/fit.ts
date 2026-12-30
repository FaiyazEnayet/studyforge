/**
 * Parameter fitting and log-loss evaluation for Bayesian Knowledge Tracing
 * using deterministic coordinate grid search over observed learner sequences.
 */

import { DEFAULT_BKT_PARAMS, predictBktCorrect, replayBktSequence, validateBktParams, type BktParams } from "./model.js";

export interface BktFitResult {
  readonly params: BktParams;
  readonly logLoss: number;
  readonly brierScore: number;
  readonly accuracy: number;
  readonly sampleCount: number;
}

/**
 * Evaluate predictive log-loss, Brier score, and binary accuracy of BKT
 * parameters across multiple learner response sequences.
 */
export function evaluateBktSequences(
  sequences: readonly (readonly boolean[])[],
  params: BktParams,
): BktFitResult {
  const valid = validateBktParams(params);
  let logLossSum = 0;
  let brierSum = 0;
  let correctPreds = 0;
  let total = 0;

  for (const seq of sequences) {
    if (seq.length === 0) continue;
    const replayed = replayBktSequence("eval", seq, valid);
    for (let i = 0; i < seq.length; i += 1) {
      const target = seq[i]! ? 1 : 0;
      const p = Math.min(1 - 1e-6, Math.max(1e-6, replayed.trace[i]?.pCorrectPrior ?? predictBktCorrect({
        skillId: "eval",
        pKnown: valid.pInit,
        attempts: 0,
        correctCount: 0,
        streak: 0,
        params: valid,
      })));
      logLossSum += -(target * Math.log(p) + (1 - target) * Math.log(1 - p));
      brierSum += (p - target) * (p - target);
      if ((p >= 0.5 ? 1 : 0) === target) correctPreds += 1;
      total += 1;
    }
  }

  if (total === 0) {
    return { params: valid, logLoss: 0, brierScore: 0, accuracy: 0, sampleCount: 0 };
  }

  return {
    params: valid,
    logLoss: Math.round((logLossSum / total) * 100000) / 100000,
    brierScore: Math.round((brierSum / total) * 100000) / 100000,
    accuracy: Math.round((correctPreds / total) * 100000) / 100000,
    sampleCount: total,
  };
}

/**
 * Fit BKT parameters minimizing cross-entropy log-loss via multi-round
 * coordinate refinement (deterministic, zero external dependencies).
 */
export function fitBktParams(
  sequences: readonly (readonly boolean[])[],
  initial: BktParams = DEFAULT_BKT_PARAMS,
  rounds = 3,
): BktFitResult {
  let best = evaluateBktSequences(sequences, initial);
  const candidates = [0.05, 0.1, 0.15, 0.2, 0.28, 0.35, 0.42];

  let cur: BktParams = { ...best.params };
  for (let r = 0; r < rounds; r += 1) {
    for (const key of ["pInit", "pTransit", "pSlip", "pGuess"] as const) {
      for (const val of candidates) {
        const trialParams = validateBktParams({ ...cur, [key]: val });
        const evalRes = evaluateBktSequences(sequences, trialParams);
        if (evalRes.logLoss < best.logLoss) {
          best = evalRes;
          cur = trialParams;
        }
      }
    }
  }

  return best;
}
