/**
 * Multi-armed and linear contextual bandits:
 * Disjoint LinUCB, Beta-Bernoulli Thompson Sampling, and off-policy
 * evaluation via Inverse Propensity Scoring (IPS) and Doubly Robust (DR).
 */

import { SeededRng } from "../core/prng.js";

/**
 * Invert a small square matrix via Gauss-Jordan elimination.
 */
function invertMatrix(mat: readonly (readonly number[])[]): number[][] {
  const n = mat.length;
  const aug: number[][] = mat.map((row, i) => [
    ...row,
    ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)),
  ]);

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxVal = Math.abs(aug[col]![col] ?? 0);
    for (let r = col + 1; r < n; r++) {
      const val = Math.abs(aug[r]![col] ?? 0);
      if (val > maxVal) {
        maxVal = val;
        pivotRow = r;
      }
    }
    if (pivotRow !== col) {
      const tmp = aug[col]!;
      aug[col] = aug[pivotRow]!;
      aug[pivotRow] = tmp;
    }
    const piv = aug[col]![col] || 1e-12;
    for (let j = 0; j < 2 * n; j++) aug[col]![j] = (aug[col]![j] ?? 0) / piv;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = aug[r]![col] ?? 0;
      for (let j = 0; j < 2 * n; j++) {
        aug[r]![j] = (aug[r]![j] ?? 0) - factor * (aug[col]![j] ?? 0);
      }
    }
  }
  return aug.map((row) => row.slice(n));
}

function matVec(mat: readonly (readonly number[])[], vec: readonly number[]): number[] {
  return mat.map((row) => row.reduce((s, v, j) => s + v * (vec[j] ?? 0), 0));
}

function dot(a: readonly number[], b: readonly number[]): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += (a[i] ?? 0) * (b[i] ?? 0);
  return s;
}

/**
 * Disjoint Linear Upper Confidence Bound (LinUCB) contextual bandit.
 */
export class LinUcbBandit {
  public readonly numArms: number;
  public readonly dim: number;
  public readonly alpha: number;
  private readonly A: number[][][];
  private readonly b: number[][];

  constructor(numArms: number, dim: number, alpha = 0.5) {
    this.numArms = numArms;
    this.dim = dim;
    this.alpha = alpha;
    this.A = Array.from({ length: numArms }, () =>
      Array.from({ length: dim }, (_, i) =>
        Array.from({ length: dim }, (_, j) => (i === j ? 1 : 0))
      )
    );
    this.b = Array.from({ length: numArms }, () => new Array<number>(dim).fill(0));
  }

  public selectArm(context: readonly number[]): { arm: number; ucbScores: number[] } {
    const ucbScores: number[] = [];
    let bestArm = 0;
    let bestScore = Number.NEGATIVE_INFINITY;

    for (let a = 0; a < this.numArms; a++) {
      const aInv = invertMatrix(this.A[a]!);
      const theta = matVec(aInv, this.b[a]!);
      const mean = dot(theta, context);
      const varTerm = Math.max(0, dot(context, matVec(aInv, context)));
      const score = mean + this.alpha * Math.sqrt(varTerm);
      ucbScores.push(score);
      if (score > bestScore) {
        bestScore = score;
        bestArm = a;
      }
    }
    return { arm: bestArm, ucbScores };
  }

  public update(arm: number, context: readonly number[], reward: number): void {
    const mat = this.A[arm]!;
    const vec = this.b[arm]!;
    for (let i = 0; i < this.dim; i++) {
      vec[i]! += reward * (context[i] ?? 0);
      for (let j = 0; j < this.dim; j++) {
        mat[i]![j]! += (context[i] ?? 0) * (context[j] ?? 0);
      }
    }
  }
}

/**
 * Beta-Bernoulli Thompson Sampling bandit using deterministic Gamma/Beta draws.
 */
export class ThompsonBernoulliBandit {
  private readonly alphas: Float64Array;
  private readonly betas: Float64Array;
  private readonly rng: SeededRng;

  constructor(numArms: number, seed = 77) {
    this.alphas = new Float64Array(numArms).fill(1);
    this.betas = new Float64Array(numArms).fill(1);
    this.rng = new SeededRng(seed);
  }

  private sampleNormal(): number {
    const u1 = Math.max(1e-12, this.rng.nextFloat());
    const u2 = this.rng.nextFloat();
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  }

  private sampleGamma(shape: number): number {
    if (shape < 1) {
      return this.sampleGamma(shape + 1) * Math.pow(Math.max(1e-12, this.rng.nextFloat()), 1 / shape);
    }
    const d = shape - 1 / 3;
    const c = 1 / Math.sqrt(9 * d);
    while (true) {
      let x = this.sampleNormal();
      let v = 1 + c * x;
      if (v <= 0) continue;
      v = v * v * v;
      const u = this.rng.nextFloat();
      if (u < 1 - 0.0331 * x * x * x * x) return d * v;
      if (Math.log(Math.max(1e-12, u)) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
    }
  }

  public selectArm(): number {
    let bestArm = 0;
    let bestSample = -1;
    for (let a = 0; a < this.alphas.length; a++) {
      const x = this.sampleGamma(this.alphas[a]!);
      const y = this.sampleGamma(this.betas[a]!);
      const sample = x + y > 0 ? x / (x + y) : 0.5;
      if (sample > bestSample) {
        bestSample = sample;
        bestArm = a;
      }
    }
    return bestArm;
  }

  public update(arm: number, reward: 0 | 1): void {
    if (reward === 1) this.alphas[arm]! += 1;
    else this.betas[arm]! += 1;
  }

  public getPosteriorMeans(): number[] {
    return Array.from(this.alphas, (a, i) => a / (a + this.betas[i]!));
  }
}

export interface LoggedBanditSample {
  readonly action: number;
  readonly reward: number;
  readonly loggingProb: number;
  readonly targetProb: number;
  readonly estimatedRewardTarget: number;
  readonly estimatedRewardAction: number;
}

/**
 * Off-policy policy value estimators: IPS and Doubly Robust (DR).
 */
export function evaluateOffPolicyBandit(samples: readonly LoggedBanditSample[]): {
  ipsEstimate: number;
  snipsEstimate: number;
  drEstimate: number;
} {
  if (samples.length === 0) {
    return { ipsEstimate: 0, snipsEstimate: 0, drEstimate: 0 };
  }
  let ipsSum = 0;
  let weightSum = 0;
  let drSum = 0;

  for (const s of samples) {
    const w = s.targetProb / Math.max(1e-9, s.loggingProb);
    ipsSum += w * s.reward;
    weightSum += w;
    drSum += s.estimatedRewardTarget + w * (s.reward - s.estimatedRewardAction);
  }

  return {
    ipsEstimate: ipsSum / samples.length,
    snipsEstimate: weightSum > 0 ? ipsSum / weightSum : 0,
    drEstimate: drSum / samples.length,
  };
}
