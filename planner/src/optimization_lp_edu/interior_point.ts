/**
 * Log-barrier interior-point method for convex quadratic and linear programs:
 *   minimize  0.5 x^T Q x + c^T x
 *   subject to  A x <= b
 */

export interface BarrierQpProblem {
  readonly Q?: readonly (readonly number[])[];
  readonly c: readonly number[];
  readonly A: readonly (readonly number[])[];
  readonly b: readonly number[];
}

export interface BarrierIteration {
  readonly outerIter: number;
  readonly mu: number;
  readonly objective: number;
  readonly barrierValue: number;
  readonly minSlack: number;
  readonly newtonSteps: number;
}

export interface BarrierQpResult {
  readonly x: readonly number[];
  readonly objective: number;
  readonly slacks: readonly number[];
  readonly converged: boolean;
  readonly history: readonly BarrierIteration[];
}

function solveLinearDense(mat: number[][], rhs: number[]): number[] | null {
  const n = rhs.length;
  const aug = mat.map((row, i) => [...row, rhs[i]!]);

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
    if (maxVal < 1e-12) return null;
    if (pivotRow !== col) {
      const tmp = aug[col]!;
      aug[col] = aug[pivotRow]!;
      aug[pivotRow] = tmp;
    }

    const piv = aug[col]![col]!;
    for (let j = col; j <= n; j++) {
      aug[col]![j] = (aug[col]![j] ?? 0) / piv;
    }
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = aug[r]![col] ?? 0;
      for (let j = col; j <= n; j++) {
        aug[r]![j] = (aug[r]![j] ?? 0) - factor * (aug[col]![j] ?? 0);
      }
    }
  }

  return aug.map((row) => row[n] ?? 0);
}

function computeSlacks(
  A: readonly (readonly number[])[],
  b: readonly number[],
  x: readonly number[]
): number[] {
  return A.map((row, i) => {
    const ax = row.reduce((s, aij, j) => s + aij * (x[j] ?? 0), 0);
    return (b[i] ?? 0) - ax;
  });
}

function computeQpObj(
  Q: readonly (readonly number[])[] | undefined,
  c: readonly number[],
  x: readonly number[]
): number {
  let lin = 0;
  for (let i = 0; i < c.length; i++) lin += (c[i] ?? 0) * (x[i] ?? 0);
  if (!Q) return lin;
  let quad = 0;
  for (let i = 0; i < Q.length; i++) {
    for (let j = 0; j < Q[i]!.length; j++) {
      quad += (x[i] ?? 0) * (Q[i]![j] ?? 0) * (x[j] ?? 0);
    }
  }
  return 0.5 * quad + lin;
}

/**
 * Solve a strictly feasible convex QP/LP using the primal log-barrier method
 * with damped Newton centering steps and Armijo backtracking line search.
 */
export function solveInteriorPointBarrier(
  problem: BarrierQpProblem,
  initialX: readonly number[],
  options: {
    initialMu?: number;
    muDecay?: number;
    outerSteps?: number;
    maxNewtonSteps?: number;
    tol?: number;
  } = {}
): BarrierQpResult {
  const n = problem.c.length;
  const m = problem.A.length;
  const initialMu = options.initialMu ?? 10;
  const muDecay = options.muDecay ?? 0.2;
  const outerSteps = options.outerSteps ?? 15;
  const maxNewtonSteps = options.maxNewtonSteps ?? 30;
  const tol = options.tol ?? 1e-6;

  const x = initialX.slice();
  const initSlacks = computeSlacks(problem.A, problem.b, x);
  if (initSlacks.some((s) => s <= 0)) {
    throw new Error("Initial point must be strictly interior (A x < b)");
  }

  const barrierObjective = (vec: readonly number[], mu: number): number => {
    const s = computeSlacks(problem.A, problem.b, vec);
    if (s.some((val) => val <= 0)) return Number.POSITIVE_INFINITY;
    const base = computeQpObj(problem.Q, problem.c, vec);
    const logSum = s.reduce((acc, val) => acc + Math.log(val), 0);
    return base - mu * logSum;
  };

  let mu = initialMu;
  const history: BarrierIteration[] = [];
  let converged = false;

  for (let outer = 0; outer < outerSteps; outer++) {
    let newtonSteps = 0;
    for (let it = 0; it < maxNewtonSteps; it++) {
      const slacks = computeSlacks(problem.A, problem.b, x);
      const grad = new Array<number>(n).fill(0);
      const hess: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));

      for (let i = 0; i < n; i++) {
        grad[i] = problem.c[i] ?? 0;
        if (problem.Q) {
          for (let j = 0; j < n; j++) {
            const qij = problem.Q[i]?.[j] ?? 0;
            grad[i]! += qij * (x[j] ?? 0);
            hess[i]![j]! += qij;
          }
        }
        // Tiny Tikhonov regularization for pure LPs so the Hessian stays SPD.
        hess[i]![i]! += 1e-8;
      }

      for (let k = 0; k < m; k++) {
        const s = slacks[k]!;
        const invS = 1 / s;
        const invS2 = invS * invS;
        const row = problem.A[k]!;
        for (let i = 0; i < n; i++) {
          grad[i]! += mu * (row[i] ?? 0) * invS;
          for (let j = 0; j < n; j++) {
            hess[i]![j]! += mu * (row[i] ?? 0) * (row[j] ?? 0) * invS2;
          }
        }
      }

      const step = solveLinearDense(hess, grad.map((g) => -g));
      if (!step) break;

      const decSq = -grad.reduce((s, gi, i) => s + gi * (step[i] ?? 0), 0);
      if (decSq <= tol * tol) break;

      // Fraction-to-the-boundary step cap + Armijo backtracking
      let alpha = 1;
      for (let k = 0; k < m; k++) {
        const row = problem.A[k]!;
        const ad = row.reduce((s, aij, j) => s + aij * (step[j] ?? 0), 0);
        if (ad > 0) {
          alpha = Math.min(alpha, 0.99 * (slacks[k]! / ad));
        }
      }

      const f0 = barrierObjective(x, mu);
      const directional = grad.reduce((s, gi, i) => s + gi * (step[i] ?? 0), 0);
      while (alpha > 1e-10) {
        const candidate = x.map((xi, i) => xi + alpha * (step[i] ?? 0));
        const fc = barrierObjective(candidate, mu);
        if (fc <= f0 + 1e-4 * alpha * directional) {
          for (let i = 0; i < n; i++) x[i] = candidate[i]!;
          break;
        }
        alpha *= 0.5;
      }
      newtonSteps++;
    }

    const slacks = computeSlacks(problem.A, problem.b, x);
    history.push({
      outerIter: outer,
      mu,
      objective: computeQpObj(problem.Q, problem.c, x),
      barrierValue: barrierObjective(x, mu),
      minSlack: Math.min(...slacks),
      newtonSteps,
    });

    if (m * mu <= tol) {
      converged = true;
      break;
    }
    mu *= muDecay;
  }

  const finalSlacks = computeSlacks(problem.A, problem.b, x);
  return {
    x,
    objective: computeQpObj(problem.Q, problem.c, x),
    slacks: finalSlacks,
    converged,
    history,
  };
}
