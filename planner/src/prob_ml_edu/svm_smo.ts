/**
 * Support Vector Machine (SVM) dual solver using simplified Sequential Minimal
 * Optimization (SMO) with linear and RBF kernels plus k-fold cross-validation.
 */

import { SeededRng } from "../core/prng.js";

export type SvmKernel =
  | { readonly kind: "linear" }
  | { readonly kind: "rbf"; readonly gamma: number };

export interface SvmModel {
  readonly kernel: SvmKernel;
  readonly alphas: readonly number[];
  readonly bias: number;
  readonly supportVectors: readonly (readonly number[])[];
  readonly supportLabels: readonly number[];
  readonly supportAlphas: readonly number[];
  readonly passes: number;
}

export function evalSvmKernel(a: readonly number[], b: readonly number[], kernel: SvmKernel): number {
  if (kernel.kind === "linear") {
    let dot = 0;
    for (let i = 0; i < a.length; i++) dot += (a[i] ?? 0) * (b[i] ?? 0);
    return dot;
  }
  let sq = 0;
  for (let i = 0; i < a.length; i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    sq += d * d;
  }
  return Math.exp(-kernel.gamma * sq);
}

/**
 * Train a binary SVM classifier (labels in {-1, +1}) via simplified SMO.
 */
export function trainSvmSmo(
  X: readonly (readonly number[])[],
  y: readonly number[],
  options: { C?: number; tol?: number; maxPasses?: number; kernel?: SvmKernel; seed?: number } = {}
): SvmModel {
  const n = X.length;
  const C = options.C ?? 1.0;
  const tol = options.tol ?? 1e-3;
  const maxPasses = options.maxPasses ?? 25;
  const kernel: SvmKernel = options.kernel ?? { kind: "linear" };
  const rng = new SeededRng(options.seed ?? 17);

  const alphas = new Array<number>(n).fill(0);
  let b = 0;

  const K: number[][] = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (_, j) => evalSvmKernel(X[i]!, X[j]!, kernel))
  );

  const decision = (idx: number): number => {
    let sum = b;
    for (let j = 0; j < n; j++) {
      if (alphas[j]! > 0) sum += alphas[j]! * y[j]! * K[j]![idx]!;
    }
    return sum;
  };

  let passes = 0;
  while (passes < maxPasses) {
    let changed = 0;
    for (let i = 0; i < n; i++) {
      const ei = decision(i) - y[i]!;
      const yi = y[i]!;
      if ((yi * ei < -tol && alphas[i]! < C) || (yi * ei > tol && alphas[i]! > 0)) {
        let j = rng.nextInt(0, n - 1);
        if (j === i && n > 1) j = (j + 1) % n;
        const yj = y[j]!;
        const ej = decision(j) - yj;

        const aiOld = alphas[i]!;
        const ajOld = alphas[j]!;

        let L: number;
        let H: number;
        if (yi !== yj) {
          L = Math.max(0, ajOld - aiOld);
          H = Math.min(C, C + ajOld - aiOld);
        } else {
          L = Math.max(0, aiOld + ajOld - C);
          H = Math.min(C, aiOld + ajOld);
        }
        if (Math.abs(L - H) < 1e-12) continue;

        const eta = 2 * K[i]![j]! - K[i]![i]! - K[j]![j]!;
        if (eta >= 0) continue;

        let aj = ajOld - (yj * (ei - ej)) / eta;
        aj = Math.max(L, Math.min(H, aj));
        if (Math.abs(aj - ajOld) < 1e-5) continue;

        const ai = aiOld + yi * yj * (ajOld - aj);
        alphas[i] = ai;
        alphas[j] = aj;

        const b1 = b - ei - yi * (ai - aiOld) * K[i]![i]! - yj * (aj - ajOld) * K[i]![j]!;
        const b2 = b - ej - yi * (ai - aiOld) * K[i]![j]! - yj * (aj - ajOld) * K[j]![j]!;
        if (ai > 0 && ai < C) b = b1;
        else if (aj > 0 && aj < C) b = b2;
        else b = 0.5 * (b1 + b2);

        changed++;
      }
    }
    passes = changed === 0 ? passes + 1 : passes + 1;
    if (changed === 0 && passes >= 5) break;
  }

  const supportVectors: number[][] = [];
  const supportLabels: number[] = [];
  const supportAlphas: number[] = [];
  for (let i = 0; i < n; i++) {
    if (alphas[i]! > 1e-6) {
      supportVectors.push(X[i]!.slice());
      supportLabels.push(y[i]!);
      supportAlphas.push(alphas[i]!);
    }
  }

  return {
    kernel,
    alphas,
    bias: b,
    supportVectors,
    supportLabels,
    supportAlphas,
    passes,
  };
}

export function predictSvmScore(model: SvmModel, x: readonly number[]): number {
  let sum = model.bias;
  for (let i = 0; i < model.supportVectors.length; i++) {
    sum +=
      model.supportAlphas[i]! *
      model.supportLabels[i]! *
      evalSvmKernel(model.supportVectors[i]!, x, model.kernel);
  }
  return sum;
}

export function predictSvmLabel(model: SvmModel, x: readonly number[]): 1 | -1 {
  return predictSvmScore(model, x) >= 0 ? 1 : -1;
}

/**
 * Compute k-fold cross-validation accuracy for an SVM configuration.
 */
export function crossValidateSvm(
  X: readonly (readonly number[])[],
  y: readonly number[],
  folds = 4,
  options: { C?: number; kernel?: SvmKernel } = {}
): { meanAccuracy: number; foldAccuracies: number[] } {
  const n = X.length;
  const foldAccuracies: number[] = [];

  for (let f = 0; f < folds; f++) {
    const trainX: (readonly number[])[] = [];
    const trainY: number[] = [];
    const valX: (readonly number[])[] = [];
    const valY: number[] = [];
    for (let i = 0; i < n; i++) {
      if (i % folds === f) {
        valX.push(X[i]!);
        valY.push(y[i]!);
      } else {
        trainX.push(X[i]!);
        trainY.push(y[i]!);
      }
    }
    const model = trainSvmSmo(trainX, trainY, { C: options.C, kernel: options.kernel });
    let correct = 0;
    for (let i = 0; i < valX.length; i++) {
      if (predictSvmLabel(model, valX[i]!) === valY[i]) correct++;
    }
    foldAccuracies.push(valX.length > 0 ? correct / valX.length : 1);
  }

  const meanAccuracy = foldAccuracies.reduce((s, a) => s + a, 0) / foldAccuracies.length;
  return { meanAccuracy, foldAccuracies };
}
