/**
 * Discrete Hidden Markov Model (HMM) algorithms:
 * - Scaled Forward-Backward algorithm (alpha, beta, gamma, log-likelihood)
 * - Viterbi most-likely state sequence decoding (log space)
 * - Baum-Welch (EM) parameter estimation
 */

export interface DiscreteHmm {
  readonly numStates: number;
  readonly numSymbols: number;
  readonly initial: readonly number[]; // length N
  readonly transition: readonly (readonly number[])[]; // N x N
  readonly emission: readonly (readonly number[])[]; // N x M
}

export interface ForwardBackwardResult {
  readonly alpha: readonly (readonly number[])[];
  readonly beta: readonly (readonly number[])[];
  readonly gamma: readonly (readonly number[])[];
  readonly scales: readonly number[];
  readonly logLikelihood: number;
}

/**
 * Scaled Forward-Backward algorithm avoiding floating-point underflow on long sequences.
 */
export function hmmForwardBackward(
  hmm: DiscreteHmm,
  observations: readonly number[],
): ForwardBackwardResult {
  const N = hmm.numStates;
  const T = observations.length;
  const alpha: number[][] = Array.from({ length: T }, () => new Array<number>(N).fill(0));
  const beta: number[][] = Array.from({ length: T }, () => new Array<number>(N).fill(0));
  const scales = new Array<number>(T).fill(1);

  if (T === 0) {
    return { alpha, beta, gamma: [], scales, logLikelihood: 0 };
  }

  // Forward pass
  let c0 = 0;
  for (let i = 0; i < N; i++) {
    const val = hmm.initial[i]! * hmm.emission[i]![observations[0]!]!;
    alpha[0]![i] = val;
    c0 += val;
  }
  const s0 = c0 > 1e-30 ? c0 : 1e-30;
  scales[0] = s0;
  for (let i = 0; i < N; i++) alpha[0]![i] = alpha[0]![i]! / s0;

  for (let t = 1; t < T; t++) {
    const obs = observations[t]!;
    let ct = 0;
    for (let j = 0; j < N; j++) {
      let sum = 0;
      for (let i = 0; i < N; i++) {
        sum += alpha[t - 1]![i]! * hmm.transition[i]![j]!;
      }
      const val = sum * hmm.emission[j]![obs]!;
      alpha[t]![j] = val;
      ct += val;
    }
    const st = ct > 1e-30 ? ct : 1e-30;
    scales[t] = st;
    for (let j = 0; j < N; j++) alpha[t]![j] = alpha[t]![j]! / st;
  }

  // Backward pass
  for (let i = 0; i < N; i++) beta[T - 1]![i] = 1;
  for (let t = T - 2; t >= 0; t--) {
    const nextObs = observations[t + 1]!;
    const st = scales[t + 1]!;
    for (let i = 0; i < N; i++) {
      let sum = 0;
      for (let j = 0; j < N; j++) {
        sum += hmm.transition[i]![j]! * hmm.emission[j]![nextObs]! * beta[t + 1]![j]!;
      }
      beta[t]![i] = sum / st;
    }
  }

  // State posteriors gamma[t][i] = P(q_t = i | O)
  const gamma: number[][] = Array.from({ length: T }, () => new Array<number>(N).fill(0));
  for (let t = 0; t < T; t++) {
    let norm = 0;
    for (let i = 0; i < N; i++) {
      const v = alpha[t]![i]! * beta[t]![i]!;
      gamma[t]![i] = v;
      norm += v;
    }
    if (norm > 0) {
      for (let i = 0; i < N; i++) gamma[t]![i] = gamma[t]![i]! / norm;
    }
  }

  const logLikelihood = scales.reduce((s, c) => s + Math.log(c), 0);
  return { alpha, beta, gamma, scales, logLikelihood };
}

/**
 * Log-space Viterbi decoder returning the most likely hidden state sequence.
 */
export function hmmViterbi(
  hmm: DiscreteHmm,
  observations: readonly number[],
): { path: number[]; logProbability: number } {
  const N = hmm.numStates;
  const T = observations.length;
  if (T === 0) return { path: [], logProbability: 0 };
  const eps = 1e-18;

  const dp: number[][] = Array.from({ length: T }, () =>
    new Array<number>(N).fill(Number.NEGATIVE_INFINITY),
  );
  const backptr: number[][] = Array.from({ length: T }, () => new Array<number>(N).fill(0));

  for (let i = 0; i < N; i++) {
    dp[0]![i] =
      Math.log(Math.max(eps, hmm.initial[i]!)) +
      Math.log(Math.max(eps, hmm.emission[i]![observations[0]!]!));
  }

  for (let t = 1; t < T; t++) {
    const obs = observations[t]!;
    for (let j = 0; j < N; j++) {
      let bestScore = Number.NEGATIVE_INFINITY;
      let bestPrev = 0;
      for (let i = 0; i < N; i++) {
        const cand = dp[t - 1]![i]! + Math.log(Math.max(eps, hmm.transition[i]![j]!));
        if (cand > bestScore) {
          bestScore = cand;
          bestPrev = i;
        }
      }
      dp[t]![j] = bestScore + Math.log(Math.max(eps, hmm.emission[j]![obs]!));
      backptr[t]![j] = bestPrev;
    }
  }

  let bestLast = 0;
  let bestProb = dp[T - 1]![0]!;
  for (let i = 1; i < N; i++) {
    if (dp[T - 1]![i]! > bestProb) {
      bestProb = dp[T - 1]![i]!;
      bestLast = i;
    }
  }

  const path = new Array<number>(T);
  path[T - 1] = bestLast;
  for (let t = T - 2; t >= 0; t--) {
    path[t] = backptr[t + 1]![path[t + 1]!]!;
  }
  return { path, logProbability: bestProb };
}

/**
 * Baum-Welch EM training for a discrete HMM over a single observation sequence.
 */
export function hmmBaumWelchTrain(
  initialHmm: DiscreteHmm,
  observations: readonly number[],
  maxIter = 20,
  tol = 1e-5,
): { model: DiscreteHmm; logLikelihoodHistory: number[] } {
  const N = initialHmm.numStates;
  const M = initialHmm.numSymbols;
  const T = observations.length;

  let pi = initialHmm.initial.slice();
  let A = initialHmm.transition.map((r) => r.slice());
  let B = initialHmm.emission.map((r) => r.slice());
  const history: number[] = [];

  for (let iter = 0; iter < maxIter; iter++) {
    const model: DiscreteHmm = { numStates: N, numSymbols: M, initial: pi, transition: A, emission: B };
    const fb = hmmForwardBackward(model, observations);
    history.push(fb.logLikelihood);
    if (iter > 0 && Math.abs(fb.logLikelihood - history[iter - 1]!) < tol) break;

    const newPi = fb.gamma[0]!.slice();
    const newA: number[][] = Array.from({ length: N }, () => new Array<number>(N).fill(0));
    const newB: number[][] = Array.from({ length: N }, () => new Array<number>(M).fill(0));

    // Accumulate expected transitions xi
    for (let t = 0; t < T - 1; t++) {
      const nextObs = observations[t + 1]!;
      let denom = 0;
      const xiRow: number[][] = Array.from({ length: N }, () => new Array<number>(N).fill(0));
      for (let i = 0; i < N; i++) {
        for (let j = 0; j < N; j++) {
          const val = fb.alpha[t]![i]! * A[i]![j]! * B[j]![nextObs]! * fb.beta[t + 1]![j]!;
          xiRow[i]![j] = val;
          denom += val;
        }
      }
      if (denom > 0) {
        for (let i = 0; i < N; i++) {
          for (let j = 0; j < N; j++) {
            newA[i]![j] = newA[i]![j]! + xiRow[i]![j]! / denom;
          }
        }
      }
    }

    // Normalize transitions
    for (let i = 0; i < N; i++) {
      let rowSum = 0;
      for (let j = 0; j < N; j++) rowSum += newA[i]![j]!;
      if (rowSum > 0) {
        for (let j = 0; j < N; j++) newA[i]![j] = newA[i]![j]! / rowSum;
      } else {
        newA[i] = A[i]!.slice();
      }
    }

    // Accumulate and normalize emissions
    for (let t = 0; t < T; t++) {
      const obs = observations[t]!;
      for (let i = 0; i < N; i++) {
        newB[i]![obs] = newB[i]![obs]! + fb.gamma[t]![i]!;
      }
    }
    for (let i = 0; i < N; i++) {
      let rowSum = 0;
      for (let m = 0; m < M; m++) rowSum += newB[i]![m]!;
      if (rowSum > 0) {
        for (let m = 0; m < M; m++) newB[i]![m] = newB[i]![m]! / rowSum;
      } else {
        newB[i] = B[i]!.slice();
      }
    }

    pi = newPi;
    A = newA;
    B = newB;
  }

  return {
    model: { numStates: N, numSymbols: M, initial: pi, transition: A, emission: B },
    logLikelihoodHistory: history,
  };
}
