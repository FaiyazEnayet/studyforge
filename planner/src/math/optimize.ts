/**
 * Numerical optimization routines with zero external dependencies:
 * - Gradient descent with backtracking Armijo line search
 * - BFGS quasi-Newton optimizer
 * - Nelder-Mead derivative-free simplex optimizer
 * - Tableau simplex linear programming solver (maximize c^T x s.t. Ax <= b, x >= 0)
 */

import { dot, identityMatrix, matVecMul, vecAdd, vecNorm2, vecScale, vecSub } from "./linalg.js";

export interface OptimizationResult {
  readonly x: number[];
  readonly value: number;
  readonly iterations: number;
  readonly converged: boolean;
  readonly gradientNorm?: number;
}

export interface GradientOptOptions {
  readonly maxIterations?: number;
  readonly tolerance?: number;
  readonly initialStep?: number;
  readonly armijoC1?: number;
  readonly backtrackFactor?: number;
}

/**
 * Estimate gradient via central finite differences.
 */
export function numericalGradient(
  fn: (x: readonly number[]) => number,
  x: readonly number[],
  h = 1e-6,
): number[] {
  const grad = new Array<number>(x.length).fill(0);
  const work = [...x];
  for (let i = 0; i < x.length; i += 1) {
    const orig = work[i]!;
    work[i] = orig + h;
    const fPlus = fn(work);
    work[i] = orig - h;
    const fMinus = fn(work);
    work[i] = orig;
    grad[i] = (fPlus - fMinus) / (2 * h);
  }
  return grad;
}

/**
 * Minimize smooth objective `fn` using steepest descent with Armijo backtracking.
 */
export function gradientDescent(
  fn: (x: readonly number[]) => number,
  x0: readonly number[],
  gradFn?: (x: readonly number[]) => readonly number[],
  options?: GradientOptOptions,
): OptimizationResult {
  const maxIter = options?.maxIterations ?? 500;
  const tol = options?.tolerance ?? 1e-6;
  const alpha0 = options?.initialStep ?? 1.0;
  const c1 = options?.armijoC1 ?? 1e-4;
  const rho = options?.backtrackFactor ?? 0.5;

  let x = [...x0];
  let fx = fn(x);
  let iter = 0;
  let gNorm = Number.POSITIVE_INFINITY;

  for (iter = 1; iter <= maxIter; iter += 1) {
    const g = gradFn ? [...gradFn(x)] : numericalGradient(fn, x);
    gNorm = vecNorm2(g);
    if (gNorm <= tol) {
      return { x, value: fx, iterations: iter, converged: true, gradientNorm: gNorm };
    }

    const dir = vecScale(g, -1);
    const directionalSlope = dot(g, dir);
    let alpha = alpha0;
    let nextX = vecAdd(x, vecScale(dir, alpha));
    let nextFx = fn(nextX);

    while (alpha > 1e-10 && nextFx > fx + c1 * alpha * directionalSlope) {
      alpha *= rho;
      nextX = vecAdd(x, vecScale(dir, alpha));
      nextFx = fn(nextX);
    }

    x = nextX;
    fx = nextFx;
  }

  return { x, value: fx, iterations: iter - 1, converged: gNorm <= tol, gradientNorm: gNorm };
}

/**
 * Minimize smooth objective `fn` using the BFGS quasi-Newton method with an
 * inverse-Hessian approximation and Armijo backtracking line search.
 */
export function minimizeBfgs(
  fn: (x: readonly number[]) => number,
  x0: readonly number[],
  gradFn?: (x: readonly number[]) => readonly number[],
  options?: GradientOptOptions,
): OptimizationResult {
  const n = x0.length;
  const maxIter = options?.maxIterations ?? 300;
  const tol = options?.tolerance ?? 1e-6;
  const c1 = options?.armijoC1 ?? 1e-4;
  const rho = options?.backtrackFactor ?? 0.5;

  let x = [...x0];
  let fx = fn(x);
  let g = gradFn ? [...gradFn(x)] : numericalGradient(fn, x);
  let hInv = identityMatrix(n);
  let iter = 0;

  for (iter = 1; iter <= maxIter; iter += 1) {
    const gNorm = vecNorm2(g);
    if (gNorm <= tol) {
      return { x, value: fx, iterations: iter, converged: true, gradientNorm: gNorm };
    }

    let p = vecScale(matVecMul(hInv, g), -1);
    let slope = dot(g, p);
    if (slope >= 0) {
      hInv = identityMatrix(n);
      p = vecScale(g, -1);
      slope = dot(g, p);
    }

    let alpha = 1.0;
    let nextX = vecAdd(x, vecScale(p, alpha));
    let nextFx = fn(nextX);
    while (alpha > 1e-10 && nextFx > fx + c1 * alpha * slope) {
      alpha *= rho;
      nextX = vecAdd(x, vecScale(p, alpha));
      nextFx = fn(nextX);
    }

    const nextG = gradFn ? [...gradFn(nextX)] : numericalGradient(fn, nextX);
    const s = vecSub(nextX, x);
    const y = vecSub(nextG, g);
    const ys = dot(y, s);

    if (ys > 1e-10) {
      const invYs = 1 / ys;
      const hy = matVecMul(hInv, y);
      const yhy = dot(y, hy);
      const nextH = identityMatrix(n);
      for (let i = 0; i < n; i += 1) {
        for (let j = 0; j < n; j += 1) {
          nextH[i]![j] =
            hInv[i]![j]! +
            (ys + yhy) * invYs * invYs * s[i]! * s[j]! -
            invYs * (hy[i]! * s[j]! + s[i]! * hy[j]!);
        }
      }
      hInv = nextH;
    }

    x = nextX;
    fx = nextFx;
    g = nextG;
  }

  const finalNorm = vecNorm2(g);
  return { x, value: fx, iterations: maxIter, converged: finalNorm <= tol, gradientNorm: finalNorm };
}

/**
 * Derivative-free Nelder-Mead simplex minimizer.
 */
export function nelderMead(
  fn: (x: readonly number[]) => number,
  x0: readonly number[],
  options?: { readonly maxIterations?: number; readonly tolerance?: number; readonly stepSize?: number },
): OptimizationResult {
  const n = x0.length;
  const maxIter = options?.maxIterations ?? 400;
  const tol = options?.tolerance ?? 1e-6;
  const step = options?.stepSize ?? 0.25;

  const simplex: Array<{ x: number[]; fx: number }> = [
    { x: [...x0], fx: fn(x0) },
  ];
  for (let i = 0; i < n; i += 1) {
    const v = [...x0];
    v[i] = v[i]! + (Math.abs(v[i]!) > 1e-6 ? Math.abs(v[i]!) * step : step);
    simplex.push({ x: v, fx: fn(v) });
  }

  const alpha = 1.0;
  const gamma = 2.0;
  const rho = 0.5;
  const sigma = 0.5;

  let iter = 0;
  for (iter = 1; iter <= maxIter; iter += 1) {
    simplex.sort((a, b) => a.fx - b.fx);
    const best = simplex[0]!;
    const worst = simplex[n]!;
    const secondWorst = simplex[n - 1]!;

    if (Math.abs(worst.fx - best.fx) <= tol) {
      return { x: best.x, value: best.fx, iterations: iter, converged: true };
    }

    const centroid = new Array<number>(n).fill(0);
    for (let i = 0; i < n; i += 1) {
      for (let j = 0; j < n; j += 1) centroid[j] = centroid[j]! + simplex[i]!.x[j]!;
    }
    for (let j = 0; j < n; j += 1) centroid[j] = centroid[j]! / n;

    const xr = vecAdd(centroid, vecScale(vecSub(centroid, worst.x), alpha));
    const fr = fn(xr);

    if (fr >= best.fx && fr < secondWorst.fx) {
      simplex[n] = { x: xr, fx: fr };
      continue;
    }

    if (fr < best.fx) {
      const xe = vecAdd(centroid, vecScale(vecSub(xr, centroid), gamma));
      const fe = fn(xe);
      simplex[n] = fe < fr ? { x: xe, fx: fe } : { x: xr, fx: fr };
      continue;
    }

    const xc = vecAdd(centroid, vecScale(vecSub(worst.x, centroid), rho));
    const fc = fn(xc);
    if (fc < worst.fx) {
      simplex[n] = { x: xc, fx: fc };
      continue;
    }

    for (let i = 1; i <= n; i += 1) {
      const shrunk = vecAdd(best.x, vecScale(vecSub(simplex[i]!.x, best.x), sigma));
      simplex[i] = { x: shrunk, fx: fn(shrunk) };
    }
  }

  simplex.sort((a, b) => a.fx - b.fx);
  return { x: simplex[0]!.x, value: simplex[0]!.fx, iterations: maxIter, converged: false };
}

export interface LinearProgramResult {
  readonly status: "optimal" | "unbounded" | "infeasible";
  readonly x: number[];
  readonly objectiveValue: number;
  readonly iterations: number;
}

/**
 * Solve standard-form linear program:
 *   maximize c^T x
 *   subject to A x <= b, b >= 0, x >= 0
 */
export function solveSimplexLp(
  c: readonly number[],
  a: readonly (readonly number[])[],
  b: readonly number[],
  maxIterations = 200,
): LinearProgramResult {
  const m = a.length;
  const n = c.length;
  if (m === 0 || n === 0 || b.length !== m) {
    throw new Error("Invalid LP dimensions");
  }
  for (let i = 0; i < m; i += 1) {
    if (b[i]! < -1e-9) {
      return { status: "infeasible", x: new Array<number>(n).fill(0), objectiveValue: 0, iterations: 0 };
    }
  }

  const cols = n + m + 1;
  const tableau: number[][] = [];
  for (let i = 0; i < m; i += 1) {
    const row = new Array<number>(cols).fill(0);
    for (let j = 0; j < n; j += 1) row[j] = a[i]![j]!;
    row[n + i] = 1;
    row[cols - 1] = b[i]!;
    tableau.push(row);
  }
  const objRow = new Array<number>(cols).fill(0);
  for (let j = 0; j < n; j += 1) objRow[j] = -c[j]!;
  tableau.push(objRow);

  const basis = Array.from({ length: m }, (_, i) => n + i);
  let iter = 0;

  for (iter = 1; iter <= maxIterations; iter += 1) {
    const last = tableau[m]!;
    let enterCol = -1;
    let mostNeg = -1e-9;
    for (let j = 0; j < cols - 1; j += 1) {
      if (last[j]! < mostNeg) {
        mostNeg = last[j]!;
        enterCol = j;
      }
    }
    if (enterCol === -1) break;

    let leaveRow = -1;
    let minRatio = Number.POSITIVE_INFINITY;
    for (let i = 0; i < m; i += 1) {
      const aij = tableau[i]![enterCol]!;
      if (aij > 1e-9) {
        const ratio = tableau[i]![cols - 1]! / aij;
        if (ratio < minRatio - 1e-12) {
          minRatio = ratio;
          leaveRow = i;
        }
      }
    }
    if (leaveRow === -1) {
      return { status: "unbounded", x: new Array<number>(n).fill(0), objectiveValue: Number.POSITIVE_INFINITY, iterations: iter };
    }

    const pivot = tableau[leaveRow]![enterCol]!;
    for (let j = 0; j < cols; j += 1) tableau[leaveRow]![j] = tableau[leaveRow]![j]! / pivot;
    for (let i = 0; i <= m; i += 1) {
      if (i === leaveRow) continue;
      const factor = tableau[i]![enterCol]!;
      for (let j = 0; j < cols; j += 1) {
        tableau[i]![j] = tableau[i]![j]! - factor * tableau[leaveRow]![j]!;
      }
    }
    basis[leaveRow] = enterCol;
  }

  const x = new Array<number>(n).fill(0);
  for (let i = 0; i < m; i += 1) {
    const varIdx = basis[i]!;
    if (varIdx < n) x[varIdx] = Math.max(0, tableau[i]![cols - 1]!);
  }
  return {
    status: "optimal",
    x,
    objectiveValue: tableau[m]![cols - 1]!,
    iterations: iter,
  };
}
