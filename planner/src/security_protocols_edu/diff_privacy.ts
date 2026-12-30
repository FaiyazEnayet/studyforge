/**
 * Differential privacy mechanisms (Laplace, Gaussian, Exponential)
 * and privacy-budget accountants (basic, advanced composition, Renyi DP).
 */

import { SeededRng } from "../core/prng.js";

export interface PrivacySpend {
  readonly epsilon: number;
  readonly delta: number;
  readonly label?: string;
  readonly mechanism: "laplace" | "gaussian" | "exponential" | "custom";
}

export interface PrivacyReport {
  readonly totalQueries: number;
  readonly basicEpsilon: number;
  readonly basicDelta: number;
  readonly advancedEpsilon: number;
  readonly advancedDelta: number;
  readonly rdpConvertedEpsilon: number;
  readonly withinBudget: boolean;
}

/**
 * Sample from Laplace(0, b) using inverse CDF transform on a uniform draw in (0, 1).
 */
export function sampleLaplace(scale: number, rng: SeededRng): number {
  if (scale <= 0) throw new Error("Laplace scale must be positive");
  const u = Math.max(1e-12, Math.min(1 - 1e-12, rng.nextFloat())) - 0.5;
  return -scale * Math.sign(u) * Math.log(1 - 2 * Math.abs(u));
}

/**
 * Sample from Normal(0, sigma^2) via Box-Muller transform.
 */
export function sampleGaussian(sigma: number, rng: SeededRng): number {
  if (sigma <= 0) throw new Error("Gaussian sigma must be positive");
  const u1 = Math.max(1e-12, rng.nextFloat());
  const u2 = rng.nextFloat();
  return sigma * Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

/**
 * Compute required Laplace noise scale b = sensitivity / epsilon.
 */
export function laplaceScale(sensitivity: number, epsilon: number): number {
  if (sensitivity < 0) throw new Error("Sensitivity must be non-negative");
  if (epsilon <= 0) throw new Error("Epsilon must be positive");
  return sensitivity / epsilon;
}

/**
 * Compute classical Gaussian mechanism noise standard deviation:
 * sigma = (sensitivity / epsilon) * sqrt(2 * ln(1.25 / delta)).
 */
export function gaussianSigma(sensitivity: number, epsilon: number, delta: number): number {
  if (sensitivity < 0) throw new Error("Sensitivity must be non-negative");
  if (epsilon <= 0) throw new Error("Epsilon must be positive");
  if (delta <= 0 || delta >= 1) throw new Error("Delta must be in (0, 1)");
  return (sensitivity / epsilon) * Math.sqrt(2 * Math.log(1.25 / delta));
}

/**
 * Apply the Laplace mechanism to a scalar query value.
 */
export function laplaceMechanism(
  trueValue: number,
  sensitivity: number,
  epsilon: number,
  rng: SeededRng,
): { noisyValue: number; noise: number; scale: number } {
  const scale = laplaceScale(sensitivity, epsilon);
  const noise = sampleLaplace(scale, rng);
  return { noisyValue: trueValue + noise, noise, scale };
}

/**
 * Apply the Gaussian mechanism to a scalar query value.
 */
export function gaussianMechanism(
  trueValue: number,
  sensitivity: number,
  epsilon: number,
  delta: number,
  rng: SeededRng,
): { noisyValue: number; noise: number; sigma: number } {
  const sigma = gaussianSigma(sensitivity, epsilon, delta);
  const noise = sampleGaussian(sigma, rng);
  return { noisyValue: trueValue + noise, noise, sigma };
}

/**
 * Apply the Exponential mechanism to select among discrete candidates with utility scores.
 */
export function exponentialMechanism<T>(
  candidates: readonly T[],
  utilities: readonly number[],
  sensitivity: number,
  epsilon: number,
  rng: SeededRng,
): { selected: T; selectedIndex: number; probabilities: number[] } {
  if (candidates.length === 0 || candidates.length !== utilities.length) {
    throw new Error("Exponential mechanism requires non-empty matching candidates and utilities");
  }
  if (sensitivity <= 0 || epsilon <= 0) {
    throw new Error("Sensitivity and epsilon must be positive");
  }

  const coeff = epsilon / (2 * sensitivity);
  let maxScaled = -Infinity;
  const scaled = utilities.map((u) => {
    const s = coeff * u;
    if (s > maxScaled) maxScaled = s;
    return s;
  });

  const weights = scaled.map((s) => Math.exp(s - maxScaled));
  const sumWeights = weights.reduce((acc, w) => acc + w, 0);
  const probabilities = weights.map((w) => w / sumWeights);

  const draw = rng.nextFloat();
  let accum = 0;
  let selectedIndex = candidates.length - 1;
  for (let i = 0; i < probabilities.length; i += 1) {
    accum += probabilities[i] ?? 0;
    if (draw <= accum) {
      selectedIndex = i;
      break;
    }
  }
  return {
    selected: candidates[selectedIndex]!,
    selectedIndex,
    probabilities,
  };
}

/**
 * Compute a differentially private histogram (L1 sensitivity = 1 for single-record add/remove).
 */
export function noisyHistogram(
  counts: readonly number[],
  epsilon: number,
  rng: SeededRng,
  clampNonNegative = true,
): number[] {
  const scale = laplaceScale(1, epsilon);
  return counts.map((c) => {
    const val = c + sampleLaplace(scale, rng);
    return clampNonNegative ? Math.max(0, val) : val;
  });
}

/**
 * Privacy budget accountant tracking basic sequential composition,
 * Dwork-Roth-Vadhan advanced composition, and Renyi DP (RDP) conversion.
 */
export class PrivacyAccountant {
  readonly budgetEpsilon: number;
  readonly budgetDelta: number;
  private readonly history: PrivacySpend[] = [];
  private readonly rdpOrders: readonly number[];
  private readonly rdpValues: number[];

  constructor(
    budgetEpsilon: number,
    budgetDelta: number,
    rdpOrders: readonly number[] = [1.5, 2, 4, 8, 16, 32, 64],
  ) {
    if (budgetEpsilon <= 0) throw new Error("Budget epsilon must be positive");
    if (budgetDelta <= 0 || budgetDelta >= 1) throw new Error("Budget delta must be in (0, 1)");
    this.budgetEpsilon = budgetEpsilon;
    this.budgetDelta = budgetDelta;
    this.rdpOrders = rdpOrders.slice();
    this.rdpValues = new Array<number>(this.rdpOrders.length).fill(0);
  }

  recordLaplace(epsilon: number, label?: string): void {
    if (epsilon <= 0) throw new Error("Epsilon must be positive");
    this.history.push({ epsilon, delta: 0, label, mechanism: "laplace" });
    for (let i = 0; i < this.rdpOrders.length; i += 1) {
      const alpha = this.rdpOrders[i]!;
      // Exact RDP of Laplace mechanism with scale 1/eps
      const term =
        (alpha / (2 * alpha - 1)) * Math.exp((alpha - 1) * epsilon) +
        ((alpha - 1) / (2 * alpha - 1)) * Math.exp(-alpha * epsilon);
      this.rdpValues[i] = (this.rdpValues[i] ?? 0) + Math.log(term) / (alpha - 1);
    }
  }

  recordGaussian(sigmaNormalized: number, epsilonApprox: number, deltaApprox: number, label?: string): void {
    if (sigmaNormalized <= 0) throw new Error("sigmaNormalized (sigma / sensitivity) must be positive");
    this.history.push({ epsilon: epsilonApprox, delta: deltaApprox, label, mechanism: "gaussian" });
    for (let i = 0; i < this.rdpOrders.length; i += 1) {
      const alpha = this.rdpOrders[i]!;
      this.rdpValues[i] = (this.rdpValues[i] ?? 0) + alpha / (2 * sigmaNormalized * sigmaNormalized);
    }
  }

  recordCustom(spend: PrivacySpend): void {
    this.history.push(spend);
  }

  getHistory(): readonly PrivacySpend[] {
    return this.history.slice();
  }

  getRdpEpsilon(targetDelta: number = this.budgetDelta): number {
    if (this.history.length === 0) return 0;
    let best = Infinity;
    for (let i = 0; i < this.rdpOrders.length; i += 1) {
      const alpha = this.rdpOrders[i]!;
      const rdp = this.rdpValues[i] ?? 0;
      const eps = rdp + Math.log(1 / targetDelta) / (alpha - 1);
      if (eps < best) best = eps;
    }
    return best;
  }

  summarize(deltaPrime = this.budgetDelta / 2): PrivacyReport {
    let basicEpsilon = 0;
    let basicDelta = 0;
    let sumSqEps = 0;
    let sumLinearTerm = 0;
    for (const s of this.history) {
      basicEpsilon += s.epsilon;
      basicDelta += s.delta;
      sumSqEps += s.epsilon * s.epsilon;
      sumLinearTerm += s.epsilon * (Math.exp(s.epsilon) - 1);
    }

    const safeDeltaPrime = Math.max(1e-15, Math.min(0.5, deltaPrime));
    const advEps = Math.sqrt(2 * Math.log(1 / safeDeltaPrime) * sumSqEps) + sumLinearTerm;
    const advDelta = basicDelta + safeDeltaPrime;
    const rdpConvertedEpsilon = this.getRdpEpsilon(this.budgetDelta);

    const effectiveEps = Math.min(basicEpsilon, Number.isFinite(advEps) ? advEps : basicEpsilon, rdpConvertedEpsilon);
    return {
      totalQueries: this.history.length,
      basicEpsilon,
      basicDelta,
      advancedEpsilon: advEps,
      advancedDelta: advDelta,
      rdpConvertedEpsilon,
      withinBudget: effectiveEps <= this.budgetEpsilon && basicDelta <= this.budgetDelta,
    };
  }
}
