/**
 * Adaptive Bayesian Knowledge Tracing (BKT) core model.
 *
 * Tracks latent mastery probability P(L_t) across observed practice responses
 * with standard learn (pT), slip (pS), guess (pG), and optional forget (pF)
 * transitions.
 */

export interface BktParams {
  /** Initial probability of mastery before the first practice item. */
  readonly pInit: number;
  /** Probability of transitioning from unmastered to mastered on an attempt. */
  readonly pTransit: number;
  /** Probability of answering incorrectly despite mastery (slip). */
  readonly pSlip: number;
  /** Probability of answering correctly without mastery (guess). */
  readonly pGuess: number;
  /** Optional probability of forgetting between practice opportunities. */
  readonly pForget?: number;
}

export interface BktSkillState {
  readonly skillId: string;
  readonly pKnown: number;
  readonly attempts: number;
  readonly correctCount: number;
  readonly streak: number;
  readonly params: BktParams;
}

export interface BktUpdateResult {
  readonly state: BktSkillState;
  readonly pCorrectPrior: number;
  readonly pKnownPosterior: number;
  readonly isMastered: boolean;
}

export const DEFAULT_BKT_PARAMS: BktParams = {
  pInit: 0.2,
  pTransit: 0.18,
  pSlip: 0.1,
  pGuess: 0.2,
  pForget: 0.02,
};

function clampProb(value: number, floor = 1e-4, ceil = 1 - 1e-4): number {
  if (!Number.isFinite(value)) return floor;
  return Math.min(ceil, Math.max(floor, value));
}

/**
 * Validate BKT parameters to avoid degenerate identifiability regions.
 */
export function validateBktParams(params: BktParams): BktParams {
  const pInit = clampProb(params.pInit, 0.001, 0.999);
  const pTransit = clampProb(params.pTransit, 0.001, 0.999);
  const pSlip = clampProb(params.pSlip, 0.001, 0.45);
  const pGuess = clampProb(params.pGuess, 0.001, 0.45);
  const pForget = clampProb(params.pForget ?? 0, 0, 0.3);
  return { pInit, pTransit, pSlip, pGuess, pForget };
}

/**
 * Initialize a new BKT skill tracker.
 */
export function createBktState(
  skillId: string,
  params: BktParams = DEFAULT_BKT_PARAMS,
): BktSkillState {
  const valid = validateBktParams(params);
  return {
    skillId,
    pKnown: valid.pInit,
    attempts: 0,
    correctCount: 0,
    streak: 0,
    params: valid,
  };
}

/**
 * Predict probability that a learner answers the next item correctly.
 */
export function predictBktCorrect(state: BktSkillState): number {
  const { pSlip, pGuess } = state.params;
  return state.pKnown * (1 - pSlip) + (1 - state.pKnown) * pGuess;
}

/**
 * Apply a single observed practice outcome (correct / incorrect) using Bayes'
 * rule followed by the learning/forgetting transition step.
 */
export function updateBktState(
  state: BktSkillState,
  isCorrect: boolean,
  masteryThreshold = 0.95,
): BktUpdateResult {
  const { pTransit, pSlip, pGuess, pForget = 0 } = state.params;
  const pL = state.pKnown;
  const pCorrectPrior = predictBktCorrect(state);

  let posterior: number;
  if (isCorrect) {
    const num = pL * (1 - pSlip);
    const den = Math.max(1e-9, num + (1 - pL) * pGuess);
    posterior = num / den;
  } else {
    const num = pL * pSlip;
    const den = Math.max(1e-9, num + (1 - pL) * (1 - pGuess));
    posterior = num / den;
  }

  const nextKnown = clampProb(
    posterior * (1 - pForget) + (1 - posterior) * pTransit,
    0.001,
    0.9999,
  );

  const nextState: BktSkillState = {
    skillId: state.skillId,
    pKnown: Math.round(nextKnown * 100000) / 100000,
    attempts: state.attempts + 1,
    correctCount: state.correctCount + (isCorrect ? 1 : 0),
    streak: isCorrect ? state.streak + 1 : 0,
    params: state.params,
  };

  return {
    state: nextState,
    pCorrectPrior: Math.round(pCorrectPrior * 100000) / 100000,
    pKnownPosterior: Math.round(posterior * 100000) / 100000,
    isMastered: nextKnown >= masteryThreshold,
  };
}

/**
 * Replay a sequence of boolean response outcomes and return the full trace.
 */
export function replayBktSequence(
  skillId: string,
  outcomes: readonly boolean[],
  params: BktParams = DEFAULT_BKT_PARAMS,
  masteryThreshold = 0.95,
): { readonly finalState: BktSkillState; readonly trace: readonly BktUpdateResult[] } {
  let state = createBktState(skillId, params);
  const trace: BktUpdateResult[] = [];
  for (const outcome of outcomes) {
    const res = updateBktState(state, outcome, masteryThreshold);
    trace.push(res);
    state = res.state;
  }
  return { finalState: state, trace };
}

/**
 * Estimate expected additional correct practice items needed to reach target mastery.
 */
export function estimateAttemptsToMastery(
  state: BktSkillState,
  targetMastery = 0.95,
  maxSteps = 40,
): number {
  let sim = state;
  for (let step = 0; step < maxSteps; step += 1) {
    if (sim.pKnown >= targetMastery) return step;
    sim = updateBktState(sim, true, targetMastery).state;
  }
  return maxSteps;
}
