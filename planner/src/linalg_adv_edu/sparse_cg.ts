/**
 * Sparse matrix representations and iterative solvers:
 * - Compressed Sparse Row (CSR) matrix builder, transpose to CSC, SpMV, SpMM
 * - Conjugate Gradient (CG) solver for symmetric positive-definite (SPD) systems
 * - Jacobi-preconditioned Conjugate Gradient (PCG) solver
 */

export interface CsrMatrix {
  readonly rows: number;
  readonly cols: number;
  readonly values: readonly number[];
  readonly colIndices: readonly number[];
  readonly rowPtr: readonly number[];
}

export interface CscMatrix {
  readonly rows: number;
  readonly cols: number;
  readonly values: readonly number[];
  readonly rowIndices: readonly number[];
  readonly colPtr: readonly number[];
}

export interface CgSolveResult {
  readonly x: readonly number[];
  readonly iterations: number;
  readonly residualNorm: number;
  readonly converged: boolean;
}

/**
 * Converts a dense matrix into Compressed Sparse Row (CSR) format.
 */
export function denseToCsr(dense: readonly (readonly number[])[], eps = 1e-15): CsrMatrix {
  const rows = dense.length;
  const cols = dense[0]?.length ?? 0;
  const values: number[] = [];
  const colIndices: number[] = [];
  const rowPtr: number[] = [0];

  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) {
      const v = dense[i]![j]!;
      if (Math.abs(v) > eps) {
        values.push(v);
        colIndices.push(j);
      }
    }
    rowPtr.push(values.length);
  }
  return { rows, cols, values, colIndices, rowPtr };
}

/**
 * Converts a CSR matrix into Compressed Sparse Column (CSC) format.
 */
export function csrToCsc(csr: CsrMatrix): CscMatrix {
  const { rows, cols, values, colIndices, rowPtr } = csr;
  const colCounts = new Int32Array(cols);
  for (const c of colIndices) colCounts[c] = colCounts[c]! + 1;

  const colPtr = new Array<number>(cols + 1).fill(0);
  for (let j = 0; j < cols; j++) colPtr[j + 1] = colPtr[j]! + colCounts[j]!;

  const cscValues = new Array<number>(values.length).fill(0);
  const rowIndices = new Array<number>(values.length).fill(0);
  const nextPos = colPtr.slice(0, cols);

  for (let i = 0; i < rows; i++) {
    const start = rowPtr[i]!;
    const end = rowPtr[i + 1]!;
    for (let k = start; k < end; k++) {
      const c = colIndices[k]!;
      const pos = nextPos[c]!;
      cscValues[pos] = values[k]!;
      rowIndices[pos] = i;
      nextPos[c] = pos + 1;
    }
  }

  return { rows, cols, values: cscValues, rowIndices, colPtr };
}

/**
 * Computes sparse matrix-vector product y = A * x.
 */
export function csrMatVec(csr: CsrMatrix, x: readonly number[]): number[] {
  if (x.length !== csr.cols) {
    throw new RangeError(`Vector length ${x.length} does not match matrix cols ${csr.cols}`);
  }
  const y = new Array<number>(csr.rows).fill(0);
  for (let i = 0; i < csr.rows; i++) {
    let sum = 0;
    const start = csr.rowPtr[i]!;
    const end = csr.rowPtr[i + 1]!;
    for (let k = start; k < end; k++) {
      sum += csr.values[k]! * x[csr.colIndices[k]!]!;
    }
    y[i] = sum;
  }
  return y;
}

/**
 * Extracts diagonal entries of a CSR matrix.
 */
export function csrDiagonal(csr: CsrMatrix): number[] {
  const diag = new Array<number>(Math.min(csr.rows, csr.cols)).fill(0);
  for (let i = 0; i < diag.length; i++) {
    for (let k = csr.rowPtr[i]!; k < csr.rowPtr[i + 1]!; k++) {
      if (csr.colIndices[k] === i) {
        diag[i] = csr.values[k]!;
        break;
      }
    }
  }
  return diag;
}

function dot(a: readonly number[], b: readonly number[]): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i]! * b[i]!;
  return s;
}

function norm2(a: readonly number[]): number {
  return Math.sqrt(dot(a, a));
}

/**
 * Solves SPD sparse linear system A x = b using the Conjugate Gradient method.
 */
export function conjugateGradientSolve(
  csr: CsrMatrix,
  b: readonly number[],
  options: { maxIter?: number; tol?: number; x0?: readonly number[] } = {},
): CgSolveResult {
  const n = csr.rows;
  const maxIter = options.maxIter ?? Math.max(100, n * 4);
  const tol = options.tol ?? 1e-10;

  const x = options.x0 ? options.x0.slice() : new Array<number>(n).fill(0);
  const ax = csrMatVec(csr, x);
  const r = b.map((bi, i) => bi - ax[i]!);
  const p = r.slice();
  let rsOld = dot(r, r);
  let rNorm = Math.sqrt(rsOld);
  if (rNorm < tol) {
    return { x, iterations: 0, residualNorm: rNorm, converged: true };
  }

  let iter = 0;
  let converged = false;
  for (; iter < maxIter; iter++) {
    const Ap = csrMatVec(csr, p);
    const denom = dot(p, Ap);
    if (Math.abs(denom) < 1e-18) break;
    const alpha = rsOld / denom;
    for (let i = 0; i < n; i++) {
      x[i] = x[i]! + alpha * p[i]!;
      r[i] = r[i]! - alpha * Ap[i]!;
    }
    const rsNew = dot(r, r);
    rNorm = Math.sqrt(rsNew);
    if (rNorm < tol) {
      converged = true;
      iter++;
      break;
    }
    const beta = rsNew / rsOld;
    for (let i = 0; i < n; i++) {
      p[i] = r[i]! + beta * p[i]!;
    }
    rsOld = rsNew;
  }

  return { x, iterations: iter, residualNorm: rNorm, converged };
}

/**
 * Jacobi-preconditioned Conjugate Gradient solver for SPD systems.
 */
export function preconditionedCgSolve(
  csr: CsrMatrix,
  b: readonly number[],
  options: { maxIter?: number; tol?: number } = {},
): CgSolveResult {
  const n = csr.rows;
  const maxIter = options.maxIter ?? Math.max(100, n * 4);
  const tol = options.tol ?? 1e-10;
  const diag = csrDiagonal(csr);
  const invDiag = diag.map((d) => (Math.abs(d) > 1e-12 ? 1 / d : 1));

  const x = new Array<number>(n).fill(0);
  const r = b.slice();
  const z = r.map((ri, i) => ri * invDiag[i]!);
  const p = z.slice();
  let rzOld = dot(r, z);
  let rNorm = norm2(r);
  if (rNorm < tol) return { x, iterations: 0, residualNorm: rNorm, converged: true };

  let iter = 0;
  let converged = false;
  for (; iter < maxIter; iter++) {
    const Ap = csrMatVec(csr, p);
    const denom = dot(p, Ap);
    if (Math.abs(denom) < 1e-18) break;
    const alpha = rzOld / denom;
    for (let i = 0; i < n; i++) {
      x[i] = x[i]! + alpha * p[i]!;
      r[i] = r[i]! - alpha * Ap[i]!;
    }
    rNorm = norm2(r);
    if (rNorm < tol) {
      converged = true;
      iter++;
      break;
    }
    for (let i = 0; i < n; i++) z[i] = r[i]! * invDiag[i]!;
    const rzNew = dot(r, z);
    const beta = rzNew / rzOld;
    for (let i = 0; i < n; i++) p[i] = z[i]! + beta * p[i]!;
    rzOld = rzNew;
  }

  return { x, iterations: iter, residualNorm: rNorm, converged };
}
