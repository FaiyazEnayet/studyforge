/**
 * Primal and dual simplex linear program solver with sensitivity analysis,
 * shadow prices (dual variables), and reduced costs.
 *
 * Solves: maximize c^T x  subject to  A x <= b,  x >= 0.
 */

export interface LpProblem {
  readonly c: readonly number[];
  readonly A: readonly (readonly number[])[];
  readonly b: readonly number[];
}

export interface LpSensitivityRange {
  readonly index: number;
  readonly currentValue: number;
  readonly allowDecrease: number;
  readonly allowIncrease: number;
}

export interface DualSimplexSolution {
  readonly status: "optimal" | "infeasible" | "unbounded" | "iteration_limit";
  readonly objective: number;
  readonly primal: readonly number[];
  readonly dualShadowPrices: readonly number[];
  readonly reducedCosts: readonly number[];
  readonly slacks: readonly number[];
  readonly iterations: number;
  readonly basis: readonly number[];
  readonly rhsSensitivity: readonly LpSensitivityRange[];
}

/**
 * Solve a standard-form maximization LP via primal/dual simplex pivoting.
 * Automatically applies dual simplex pivots whenever initial RHS contains negative entries.
 */
export function solveDualSimplex(problem: LpProblem, maxIterations = 500): DualSimplexSolution {
  const m = problem.A.length;
  const n = problem.c.length;
  const totalCols = n + m;
  const eps = 1e-9;

  // Tableau layout: rows 0..m-1 are constraints, row m is objective (z - c^T x = 0).
  // Last column (index totalCols) holds the RHS.
  const tab: number[][] = Array.from({ length: m + 1 }, () =>
    new Array<number>(totalCols + 1).fill(0)
  );
  const basis: number[] = [];

  for (let i = 0; i < m; i++) {
    const row = problem.A[i]!;
    for (let j = 0; j < n; j++) {
      tab[i]![j] = row[j] ?? 0;
    }
    tab[i]![n + i] = 1;
    tab[i]![totalCols] = problem.b[i] ?? 0;
    basis.push(n + i);
  }
  for (let j = 0; j < n; j++) {
    tab[m]![j] = -(problem.c[j] ?? 0);
  }

  const pivot = (row: number, col: number): void => {
    const piv = tab[row]![col]!;
    for (let j = 0; j <= totalCols; j++) {
      tab[row]![j] = (tab[row]![j] ?? 0) / piv;
    }
    for (let i = 0; i <= m; i++) {
      if (i === row) continue;
      const factor = tab[i]![col] ?? 0;
      if (Math.abs(factor) < eps) continue;
      for (let j = 0; j <= totalCols; j++) {
        tab[i]![j] = (tab[i]![j] ?? 0) - factor * (tab[row]![j] ?? 0);
      }
    }
    basis[row] = col;
  };

  let iterations = 0;
  let status: DualSimplexSolution["status"] = "iteration_limit";

  while (iterations < maxIterations) {
    // Check if primal infeasible (any negative RHS) -> dual simplex pivot
    let leaveRow = -1;
    let mostNegRhs = -eps;
    for (let i = 0; i < m; i++) {
      const rhs = tab[i]![totalCols] ?? 0;
      if (rhs < mostNegRhs) {
        mostNegRhs = rhs;
        leaveRow = i;
      }
    }

    if (leaveRow !== -1) {
      let enterCol = -1;
      let bestRatio = Number.POSITIVE_INFINITY;
      for (let j = 0; j < totalCols; j++) {
        const a = tab[leaveRow]![j] ?? 0;
        if (a < -eps) {
          const objCoeff = tab[m]![j] ?? 0;
          const ratio = Math.abs(objCoeff / a);
          if (ratio < bestRatio - eps || (Math.abs(ratio - bestRatio) <= eps && j < enterCol)) {
            bestRatio = ratio;
            enterCol = j;
          }
        }
      }
      if (enterCol === -1) {
        status = "infeasible";
        break;
      }
      pivot(leaveRow, enterCol);
      iterations++;
      continue;
    }

    // Primal feasible: look for negative reduced cost in objective row
    let enterCol = -1;
    let mostNegObj = -eps;
    for (let j = 0; j < totalCols; j++) {
      const coeff = tab[m]![j] ?? 0;
      if (coeff < mostNegObj) {
        mostNegObj = coeff;
        enterCol = j;
      }
    }

    if (enterCol === -1) {
      status = "optimal";
      break;
    }

    let minRatio = Number.POSITIVE_INFINITY;
    let chosenRow = -1;
    for (let i = 0; i < m; i++) {
      const a = tab[i]![enterCol] ?? 0;
      if (a > eps) {
        const ratio = (tab[i]![totalCols] ?? 0) / a;
        if (
          ratio < minRatio - eps ||
          (Math.abs(ratio - minRatio) <= eps && (chosenRow === -1 || (basis[i] ?? 0) < (basis[chosenRow] ?? 0)))
        ) {
          minRatio = ratio;
          chosenRow = i;
        }
      }
    }

    if (chosenRow === -1) {
      status = "unbounded";
      break;
    }
    pivot(chosenRow, enterCol);
    iterations++;
  }

  const primal = new Array<number>(n).fill(0);
  const slacks = new Array<number>(m).fill(0);
  for (let i = 0; i < m; i++) {
    const col = basis[i]!;
    const val = Math.max(0, tab[i]![totalCols] ?? 0);
    if (col < n) primal[col] = val;
    else slacks[col - n] = val;
  }

  const dualShadowPrices = new Array<number>(m).fill(0);
  for (let i = 0; i < m; i++) {
    dualShadowPrices[i] = tab[m]![n + i] ?? 0;
  }

  const reducedCosts = new Array<number>(n).fill(0);
  for (let j = 0; j < n; j++) {
    reducedCosts[j] = -(tab[m]![j] ?? 0);
  }

  // Compute RHS allowable increase/decrease ranges using B^-1 columns in slack slots.
  const rhsSensitivity: LpSensitivityRange[] = [];
  for (let k = 0; k < m; k++) {
    let allowDecrease = Number.POSITIVE_INFINITY;
    let allowIncrease = Number.POSITIVE_INFINITY;
    for (let i = 0; i < m; i++) {
      const bInvIK = tab[i]![n + k] ?? 0;
      const rhsI = tab[i]![totalCols] ?? 0;
      if (bInvIK > eps) {
        allowDecrease = Math.min(allowDecrease, rhsI / bInvIK);
      } else if (bInvIK < -eps) {
        allowIncrease = Math.min(allowIncrease, rhsI / -bInvIK);
      }
    }
    rhsSensitivity.push({
      index: k,
      currentValue: problem.b[k] ?? 0,
      allowDecrease,
      allowIncrease,
    });
  }

  return {
    status,
    objective: tab[m]![totalCols] ?? 0,
    primal,
    dualShadowPrices,
    reducedCosts,
    slacks,
    iterations,
    basis,
    rhsSensitivity,
  };
}

/**
 * Verify strong duality between a primal LP solution and its dual shadow prices:
 * c^T x == b^T y, A x <= b, and A^T y >= c.
 */
export function verifyStrongDuality(
  problem: LpProblem,
  solution: DualSimplexSolution,
  tol = 1e-6
): { valid: boolean; dualityGap: number; maxPrimalViolation: number; maxDualViolation: number } {
  const primalObj = problem.c.reduce((s, ci, j) => s + ci * (solution.primal[j] ?? 0), 0);
  const dualObj = problem.b.reduce((s, bi, i) => s + bi * (solution.dualShadowPrices[i] ?? 0), 0);
  const dualityGap = Math.abs(primalObj - dualObj);

  let maxPrimalViolation = 0;
  for (let i = 0; i < problem.A.length; i++) {
    const lhs = problem.A[i]!.reduce((s, aij, j) => s + aij * (solution.primal[j] ?? 0), 0);
    maxPrimalViolation = Math.max(maxPrimalViolation, lhs - (problem.b[i] ?? 0));
  }

  let maxDualViolation = 0;
  for (let j = 0; j < problem.c.length; j++) {
    let lhs = 0;
    for (let i = 0; i < problem.A.length; i++) {
      lhs += (problem.A[i]![j] ?? 0) * (solution.dualShadowPrices[i] ?? 0);
    }
    maxDualViolation = Math.max(maxDualViolation, (problem.c[j] ?? 0) - lhs);
  }

  return {
    valid: dualityGap <= tol && maxPrimalViolation <= tol && maxDualViolation <= tol,
    dualityGap,
    maxPrimalViolation,
    maxDualViolation,
  };
}
