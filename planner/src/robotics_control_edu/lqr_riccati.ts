/**
 * Linear Quadratic Regulator (LQR) and Algebraic Riccati Equation solvers
 * for discrete-time (DARE) and continuous-time (CARE) state-space systems.
 */

export type Matrix = number[][];

export interface LqrDiscreteResult {
  readonly solutionP: Matrix;
  readonly gainK: Matrix;
  readonly iterations: number;
  readonly converged: boolean;
  readonly residualNorm: number;
}

export interface LqrContinuousResult {
  readonly solutionP: Matrix;
  readonly gainK: Matrix;
  readonly steps: number;
  readonly converged: boolean;
  readonly residualNorm: number;
}

export interface ClosedLoopTrace {
  readonly times: number[];
  readonly states: number[][];
  readonly controls: number[][];
  readonly cost: number;
}

function zeros(rows: number, cols: number): Matrix {
  return Array.from({ length: rows }, () => Array<number>(cols).fill(0));
}

function eye(n: number): Matrix {
  const m = zeros(n, n);
  for (let i = 0; i < n; i += 1) {
    m[i]![i] = 1;
  }
  return m;
}

export function matRows(a: Matrix): number {
  return a.length;
}

export function matCols(a: Matrix): number {
  return a[0]?.length ?? 0;
}

export function matClone(a: Matrix): Matrix {
  return a.map((row) => row.slice());
}

export function matTranspose(a: Matrix): Matrix {
  const r = matRows(a);
  const c = matCols(a);
  const out = zeros(c, r);
  for (let i = 0; i < r; i += 1) {
    for (let j = 0; j < c; j += 1) {
      out[j]![i] = a[i]?.[j] ?? 0;
    }
  }
  return out;
}

export function matAdd(a: Matrix, b: Matrix): Matrix {
  const r = matRows(a);
  const c = matCols(a);
  if (r !== matRows(b) || c !== matCols(b)) {
    throw new Error(`Matrix addition dimension mismatch: ${r}x${c} vs ${matRows(b)}x${matCols(b)}`);
  }
  const out = zeros(r, c);
  for (let i = 0; i < r; i += 1) {
    for (let j = 0; j < c; j += 1) {
      out[i]![j] = (a[i]?.[j] ?? 0) + (b[i]?.[j] ?? 0);
    }
  }
  return out;
}

export function matSub(a: Matrix, b: Matrix): Matrix {
  const r = matRows(a);
  const c = matCols(a);
  if (r !== matRows(b) || c !== matCols(b)) {
    throw new Error(`Matrix subtraction dimension mismatch: ${r}x${c} vs ${matRows(b)}x${matCols(b)}`);
  }
  const out = zeros(r, c);
  for (let i = 0; i < r; i += 1) {
    for (let j = 0; j < c; j += 1) {
      out[i]![j] = (a[i]?.[j] ?? 0) - (b[i]?.[j] ?? 0);
    }
  }
  return out;
}

export function matScale(a: Matrix, scalar: number): Matrix {
  return a.map((row) => row.map((v) => v * scalar));
}

export function matMul(a: Matrix, b: Matrix): Matrix {
  const r = matRows(a);
  const k = matCols(a);
  const c = matCols(b);
  if (k !== matRows(b)) {
    throw new Error(`Matrix multiplication dimension mismatch: ${r}x${k} vs ${matRows(b)}x${c}`);
  }
  const out = zeros(r, c);
  for (let i = 0; i < r; i += 1) {
    const rowA = a[i]!;
    const rowOut = out[i]!;
    for (let p = 0; p < k; p += 1) {
      const aip = rowA[p] ?? 0;
      if (aip === 0) continue;
      const rowB = b[p]!;
      for (let j = 0; j < c; j += 1) {
        rowOut[j] = (rowOut[j] ?? 0) + aip * (rowB[j] ?? 0);
      }
    }
  }
  return out;
}

export function matVecMul(a: Matrix, x: readonly number[]): number[] {
  const r = matRows(a);
  const c = matCols(a);
  if (c !== x.length) {
    throw new Error(`Matrix-vector dimension mismatch: ${r}x${c} vs ${x.length}`);
  }
  const out = new Array<number>(r).fill(0);
  for (let i = 0; i < r; i += 1) {
    let sum = 0;
    const row = a[i]!;
    for (let j = 0; j < c; j += 1) {
      sum += (row[j] ?? 0) * (x[j] ?? 0);
    }
    out[i] = sum;
  }
  return out;
}

export function matSymmetrize(a: Matrix): Matrix {
  const n = matRows(a);
  const out = zeros(n, n);
  for (let i = 0; i < n; i += 1) {
    for (let j = 0; j < n; j += 1) {
      const val = 0.5 * ((a[i]?.[j] ?? 0) + (a[j]?.[i] ?? 0));
      out[i]![j] = val;
    }
  }
  return out;
}

export function matFrobNorm(a: Matrix): number {
  let sum = 0;
  for (let i = 0; i < a.length; i += 1) {
    const row = a[i]!;
    for (let j = 0; j < row.length; j += 1) {
      const v = row[j] ?? 0;
      sum += v * v;
    }
  }
  return Math.sqrt(sum);
}

/**
 * Invert a square matrix via Gauss-Jordan elimination with partial pivoting.
 */
export function matInverse(a: Matrix): Matrix {
  const n = matRows(a);
  if (n !== matCols(a) || n === 0) {
    throw new Error("Matrix inversion requires a non-empty square matrix");
  }
  const aug = a.map((row, i) => [...row, ...eye(n)[i]!]);

  for (let col = 0; col < n; col += 1) {
    let pivotRow = col;
    let pivotAbs = Math.abs(aug[col]?.[col] ?? 0);
    for (let r = col + 1; r < n; r += 1) {
      const cand = Math.abs(aug[r]?.[col] ?? 0);
      if (cand > pivotAbs) {
        pivotAbs = cand;
        pivotRow = r;
      }
    }
    if (pivotAbs < 1e-12) {
      throw new Error(`Matrix is singular or nearly singular at column ${col}`);
    }
    if (pivotRow !== col) {
      const tmp = aug[col]!;
      aug[col] = aug[pivotRow]!;
      aug[pivotRow] = tmp;
    }
    const diag = aug[col]![col]!;
    for (let j = 0; j < 2 * n; j += 1) {
      aug[col]![j] = (aug[col]![j] ?? 0) / diag;
    }
    for (let r = 0; r < n; r += 1) {
      if (r === col) continue;
      const factor = aug[r]![col] ?? 0;
      if (factor === 0) continue;
      for (let j = 0; j < 2 * n; j += 1) {
        aug[r]![j] = (aug[r]![j] ?? 0) - factor * (aug[col]![j] ?? 0);
      }
    }
  }

  return aug.map((row) => row.slice(n));
}

function quadForm(x: readonly number[], m: Matrix): number {
  const mx = matVecMul(m, x);
  let sum = 0;
  for (let i = 0; i < x.length; i += 1) {
    sum += (x[i] ?? 0) * (mx[i] ?? 0);
  }
  return sum;
}

/**
 * Compute numerical matrix rank via Gaussian elimination with partial pivoting.
 */
export function matrixRank(a: Matrix, tol = 1e-9): number {
  const rows = matRows(a);
  const cols = matCols(a);
  const work = matClone(a);
  let rank = 0;
  let pivotCol = 0;
  for (let r = 0; r < rows && pivotCol < cols; pivotCol += 1) {
    let best = r;
    let bestAbs = Math.abs(work[r]?.[pivotCol] ?? 0);
    for (let i = r + 1; i < rows; i += 1) {
      const cand = Math.abs(work[i]?.[pivotCol] ?? 0);
      if (cand > bestAbs) {
        bestAbs = cand;
        best = i;
      }
    }
    if (bestAbs <= tol) continue;
    const tmp = work[r]!;
    work[r] = work[best]!;
    work[best] = tmp;
    const diag = work[r]![pivotCol]!;
    for (let i = r + 1; i < rows; i += 1) {
      const factor = (work[i]![pivotCol] ?? 0) / diag;
      for (let j = pivotCol; j < cols; j += 1) {
        work[i]![j] = (work[i]![j] ?? 0) - factor * (work[r]![j] ?? 0);
      }
    }
    r += 1;
    rank += 1;
  }
  return rank;
}

/**
 * Build the Kalman controllability matrix [B, A*B, ..., A^(n-1)*B] and test full row rank.
 */
export function isControllable(a: Matrix, b: Matrix, tol = 1e-8): boolean {
  const n = matRows(a);
  const m = matCols(b);
  const ctrl = zeros(n, n * m);
  let block = matClone(b);
  for (let k = 0; k < n; k += 1) {
    for (let i = 0; i < n; i += 1) {
      for (let j = 0; j < m; j += 1) {
        ctrl[i]![k * m + j] = block[i]?.[j] ?? 0;
      }
    }
    if (k < n - 1) {
      block = matMul(a, block);
    }
  }
  return matrixRank(ctrl, tol) === n;
}

/**
 * Build the observability matrix [C; C*A; ...; C*A^(n-1)] and test full column rank.
 */
export function isObservable(a: Matrix, c: Matrix, tol = 1e-8): boolean {
  const n = matRows(a);
  const p = matRows(c);
  const obs = zeros(n * p, n);
  let block = matClone(c);
  for (let k = 0; k < n; k += 1) {
    for (let i = 0; i < p; i += 1) {
      for (let j = 0; j < n; j += 1) {
        obs[k * p + i]![j] = block[i]?.[j] ?? 0;
      }
    }
    if (k < n - 1) {
      block = matMul(block, a);
    }
  }
  return matrixRank(obs, tol) === n;
}

/**
 * Solve the Discrete Algebraic Riccati Equation (DARE) via fixed-point iteration:
 * P = A^T P A - A^T P B (R + B^T P B)^-1 B^T P A + Q
 * and return the optimal feedback gain K = (R + B^T P B)^-1 B^T P A.
 */
export function solveDare(
  a: Matrix,
  b: Matrix,
  q: Matrix,
  r: Matrix,
  options: { maxIter?: number; tol?: number } = {},
): LqrDiscreteResult {
  const maxIter = options.maxIter ?? 1000;
  const tol = options.tol ?? 1e-9;
  const at = matTranspose(a);
  const bt = matTranspose(b);

  let p = matSymmetrize(q);
  let converged = false;
  let residualNorm = Infinity;
  let iterations = 0;

  for (let iter = 1; iter <= maxIter; iter += 1) {
    iterations = iter;
    const btP = matMul(bt, p);
    const s = matAdd(r, matMul(btP, b));
    const sInv = matInverse(s);
    const btPA = matMul(btP, a);
    const atPB = matMul(matMul(at, p), b);
    const correction = matMul(matMul(atPB, sInv), btPA);
    const pNext = matSymmetrize(matAdd(matSub(matMul(matMul(at, p), a), correction), q));
    residualNorm = matFrobNorm(matSub(pNext, p));
    p = pNext;
    if (residualNorm < tol) {
      converged = true;
      break;
    }
  }

  const btP = matMul(bt, p);
  const sInv = matInverse(matAdd(r, matMul(btP, b)));
  const gainK = matMul(matMul(sInv, btP), a);

  return { solutionP: p, gainK, iterations, converged, residualNorm };
}

/**
 * Compute continuous-time Riccati derivative:
 * dP/dt = A^T P + P A - P B R^-1 B^T P + Q
 */
function careDerivative(p: Matrix, at: Matrix, a: Matrix, bRinvBt: Matrix, q: Matrix): Matrix {
  const linear = matAdd(matMul(at, p), matMul(p, a));
  const quad = matMul(matMul(p, bRinvBt), p);
  return matSymmetrize(matAdd(matSub(linear, quad), q));
}

/**
 * Solve the Continuous Algebraic Riccati Equation (CARE) by integrating the
 * forward Riccati differential equation with RK4 until steady state:
 * A^T P + P A - P B R^-1 B^T P + Q = 0
 */
export function solveCare(
  a: Matrix,
  b: Matrix,
  q: Matrix,
  r: Matrix,
  options: { dt?: number; maxSteps?: number; tol?: number } = {},
): LqrContinuousResult {
  const dt = options.dt ?? 0.01;
  const maxSteps = options.maxSteps ?? 10000;
  const tol = options.tol ?? 1e-8;
  const at = matTranspose(a);
  const bt = matTranspose(b);
  const rInv = matInverse(r);
  const bRinvBt = matSymmetrize(matMul(matMul(b, rInv), bt));

  let p = matSymmetrize(q);
  let converged = false;
  let residualNorm = Infinity;
  let steps = 0;

  for (let step = 1; step <= maxSteps; step += 1) {
    steps = step;
    const k1 = careDerivative(p, at, a, bRinvBt, q);
    const k2 = careDerivative(matAdd(p, matScale(k1, 0.5 * dt)), at, a, bRinvBt, q);
    const k3 = careDerivative(matAdd(p, matScale(k2, 0.5 * dt)), at, a, bRinvBt, q);
    const k4 = careDerivative(matAdd(p, matScale(k3, dt)), at, a, bRinvBt, q);
    const delta = matScale(matAdd(matAdd(k1, matScale(k2, 2)), matAdd(matScale(k3, 2), k4)), dt / 6);
    p = matSymmetrize(matAdd(p, delta));
    residualNorm = matFrobNorm(k1);
    if (residualNorm < tol) {
      converged = true;
      break;
    }
  }

  const gainK = matMul(matMul(rInv, bt), p);
  return { solutionP: p, gainK, steps, converged, residualNorm };
}

/**
 * Simulate discrete-time closed-loop state-feedback control u[k] = -K * x[k].
 */
export function simulateDiscreteLqr(
  a: Matrix,
  b: Matrix,
  q: Matrix,
  r: Matrix,
  gainK: Matrix,
  x0: readonly number[],
  steps: number,
): ClosedLoopTrace {
  const times: number[] = [];
  const states: number[][] = [];
  const controls: number[][] = [];
  let x = x0.slice();
  let cost = 0;

  for (let k = 0; k < steps; k += 1) {
    const u = matVecMul(gainK, x).map((v) => -v);
    times.push(k);
    states.push(x.slice());
    controls.push(u.slice());
    cost += quadForm(x, q) + quadForm(u, r);

    const ax = matVecMul(a, x);
    const bu = matVecMul(b, u);
    x = ax.map((val, i) => val + (bu[i] ?? 0));
  }

  times.push(steps);
  states.push(x.slice());
  cost += quadForm(x, q);

  return { times, states, controls, cost };
}

/**
 * Simulate continuous-time closed-loop state-feedback control via RK4:
 * dx/dt = (A - B*K) x
 */
export function simulateContinuousLqr(
  a: Matrix,
  b: Matrix,
  q: Matrix,
  r: Matrix,
  gainK: Matrix,
  x0: readonly number[],
  dt: number,
  steps: number,
): ClosedLoopTrace {
  const aCl = matSub(a, matMul(b, gainK));
  const times: number[] = [];
  const states: number[][] = [];
  const controls: number[][] = [];
  let x = x0.slice();
  let cost = 0;

  for (let k = 0; k < steps; k += 1) {
    const u = matVecMul(gainK, x).map((v) => -v);
    times.push(k * dt);
    states.push(x.slice());
    controls.push(u.slice());
    cost += (quadForm(x, q) + quadForm(u, r)) * dt;

    const k1 = matVecMul(aCl, x);
    const k2 = matVecMul(aCl, x.map((v, i) => v + 0.5 * dt * (k1[i] ?? 0)));
    const k3 = matVecMul(aCl, x.map((v, i) => v + 0.5 * dt * (k2[i] ?? 0)));
    const k4 = matVecMul(aCl, x.map((v, i) => v + dt * (k3[i] ?? 0)));
    x = x.map((v, i) => v + (dt / 6) * ((k1[i] ?? 0) + 2 * (k2[i] ?? 0) + 2 * (k3[i] ?? 0) + (k4[i] ?? 0)));
  }

  times.push(steps * dt);
  states.push(x.slice());
  return { times, states, controls, cost };
}

/**
 * Discretize a continuous-time pair (A, B) with step dt via truncated matrix exponential
 * (fourth-order Taylor series).
 */
export function discretizeForwardEuler(a: Matrix, b: Matrix, dt: number): { ad: Matrix; bd: Matrix } {
  const n = matRows(a);
  const aDt = matScale(a, dt);
  const aDt2 = matMul(aDt, aDt);
  const aDt3 = matMul(aDt2, aDt);
  const aDt4 = matMul(aDt3, aDt);

  const ad = matAdd(
    matAdd(eye(n), aDt),
    matAdd(matScale(aDt2, 0.5), matAdd(matScale(aDt3, 1 / 6), matScale(aDt4, 1 / 24))),
  );

  const bSeries = matAdd(
    matAdd(eye(n), matScale(aDt, 0.5)),
    matAdd(matScale(aDt2, 1 / 6), matScale(aDt3, 1 / 24)),
  );
  const bd = matScale(matMul(bSeries, b), dt);
  return { ad, bd };
}
