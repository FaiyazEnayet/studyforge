/**
 * Item Response Theory (1PL/2PL/3PL) probability, Fisher information, and
 * learner ability (theta) estimation via EAP numerical quadrature and MLE
 * Newton-Raphson updates.
 */

export interface IrtItem {
  readonly id: string;
  readonly topicId: string;
  /** Discrimination parameter `a` (> 0). Defaults to 1.0 in 1PL. */
  readonly discrimination: number;
  /** Difficulty parameter `b` (typically -3 to +3). */
  readonly difficulty: number;
  /** Pseudo-guessing parameter `c` (0 in 1PL/2PL, 0..0.35 in 3PL). */
  readonly guessing: number;
}

export interface IrtResponse {
  readonly item: IrtItem;
  readonly correct: boolean;
}

export interface ThetaEstimate {
  readonly theta: number;
  readonly standardError: number;
  readonly method: "eap" | "mle";
  readonly logLikelihood: number;
  readonly reliability: number;
}

/**
 * Compute 3PL probability P(correct | theta).
 */
export function irtProbability(theta: number, item: IrtItem): number {
  const a = Math.max(0.05, item.discrimination);
  const c = Math.min(0.45, Math.max(0, item.guessing));
  const z = Math.min(30, Math.max(-30, a * (theta - item.difficulty)));
  const logistic = 1 / (1 + Math.exp(-z));
  return c + (1 - c) * logistic;
}

/**
 * Compute Fisher information I(theta) for an IRT item under the 3PL model.
 */
export function irtFisherInformation(theta: number, item: IrtItem): number {
  const a = Math.max(0.05, item.discrimination);
  const c = Math.min(0.45, Math.max(0, item.guessing));
  const p = irtProbability(theta, item);
  const q = Math.max(1e-9, 1 - p);
  const numer = a * a * Math.pow(p - c, 2) * q;
  const denom = Math.max(1e-9, Math.pow(1 - c, 2) * p);
  return numer / denom;
}

/**
 * Total test Fisher information across a list of items at ability `theta`.
 */
export function testFisherInformation(theta: number, items: readonly IrtItem[]): number {
  let sum = 0;
  for (const item of items) {
    sum += irtFisherInformation(theta, item);
  }
  return sum;
}

/**
 * Log-likelihood of observed responses at ability `theta`.
 */
export function irtLogLikelihood(theta: number, responses: readonly IrtResponse[]): number {
  let ll = 0;
  for (const resp of responses) {
    const p = Math.min(1 - 1e-7, Math.max(1e-7, irtProbability(theta, resp.item)));
    ll += resp.correct ? Math.log(p) : Math.log(1 - p);
  }
  return ll;
}

function normalPriorDensity(theta: number, mean = 0, std = 1): number {
  const z = (theta - mean) / std;
  return Math.exp(-0.5 * z * z) / (std * Math.sqrt(2 * Math.PI));
}

/**
 * Expected A Posteriori (EAP) ability estimate using Gauss-like uniform grid
 * quadrature over [-4, +4] with a standard normal prior.
 */
export function estimateThetaEap(
  responses: readonly IrtResponse[],
  gridPoints = 81,
  priorMean = 0,
  priorStd = 1,
): ThetaEstimate {
  const minT = -4;
  const maxT = 4;
  const n = Math.max(21, gridPoints);
  const step = (maxT - minT) / (n - 1);

  const weights: number[] = [];
  const thetas: number[] = [];
  let maxLogPost = Number.NEGATIVE_INFINITY;
  const logPosts: number[] = [];

  for (let i = 0; i < n; i += 1) {
    const t = minT + i * step;
    thetas.push(t);
    const lp = irtLogLikelihood(t, responses) + Math.log(Math.max(1e-12, normalPriorDensity(t, priorMean, priorStd)));
    logPosts.push(lp);
    if (lp > maxLogPost) maxLogPost = lp;
  }

  let totalW = 0;
  for (let i = 0; i < n; i += 1) {
    const w = Math.exp(logPosts[i]! - maxLogPost) * step;
    weights.push(w);
    totalW += w;
  }

  let mean = 0;
  for (let i = 0; i < n; i += 1) {
    mean += (weights[i]! / totalW) * thetas[i]!;
  }

  let variance = 0;
  for (let i = 0; i < n; i += 1) {
    const diff = thetas[i]! - mean;
    variance += (weights[i]! / totalW) * diff * diff;
  }

  const se = Math.sqrt(Math.max(1e-6, variance));
  const rel = Math.max(0, Math.min(1, 1 - variance / Math.max(1e-6, priorStd * priorStd)));

  return {
    theta: Math.round(mean * 10000) / 10000,
    standardError: Math.round(se * 10000) / 10000,
    method: "eap",
    logLikelihood: Math.round(irtLogLikelihood(mean, responses) * 10000) / 10000,
    reliability: Math.round(rel * 10000) / 10000,
  };
}

/**
 * Maximum Likelihood (MLE) ability estimate using damped Newton-Raphson updates.
 */
export function estimateThetaMle(
  responses: readonly IrtResponse[],
  initialTheta = 0,
  maxIterations = 25,
): ThetaEstimate {
  if (responses.length === 0) {
    return { theta: initialTheta, standardError: 1, method: "mle", logLikelihood: 0, reliability: 0 };
  }

  let theta = Math.min(4, Math.max(-4, initialTheta));
  for (let iter = 0; iter < maxIterations; iter += 1) {
    let grad = 0;
    let info = 0;
    for (const resp of responses) {
      const a = Math.max(0.05, resp.item.discrimination);
      const c = Math.min(0.45, Math.max(0, resp.item.guessing));
      const p = Math.min(1 - 1e-7, Math.max(1e-7, irtProbability(theta, resp.item)));
      const y = resp.correct ? 1 : 0;
      const factor = a * ((p - c) / Math.max(1e-9, (1 - c) * p));
      grad += factor * (y - p);
      info += irtFisherInformation(theta, resp.item);
    }
    if (info < 1e-6) break;
    const step = Math.max(-1.0, Math.min(1.0, grad / info));
    theta = Math.min(4, Math.max(-4, theta + step));
    if (Math.abs(step) < 1e-4) break;
  }

  const totalInfo = testFisherInformation(theta, responses.map((r) => r.item));
  const se = totalInfo > 1e-6 ? 1 / Math.sqrt(totalInfo) : 4;
  return {
    theta: Math.round(theta * 10000) / 10000,
    standardError: Math.round(se * 10000) / 10000,
    method: "mle",
    logLikelihood: Math.round(irtLogLikelihood(theta, responses) * 10000) / 10000,
    reliability: Math.round(Math.max(0, Math.min(1, 1 - Math.min(1, se * se))) * 10000) / 10000,
  };
}
