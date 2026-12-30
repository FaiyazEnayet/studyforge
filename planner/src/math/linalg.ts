/**
 * Pure TypeScript dense linear algebra library supporting vector arithmetic,
 * matrix algebra, LU decomposition with partial pivoting, Cholesky
 * factorization, Householder QR, least-squares regression, and dominant
 * eigenpair estimation via power iteration.
 */

export type Vector = readonly number[];
export type Matrix = readonly (readonly number[])[];

export interface LuDecomposition {
  readonly lu: number[][];
  readonly pivot: readonly number[];
  readonly pivotSign: 1 | -1;
}

export interface QrDecomposition {
  readonly q: number[][];
  readonly r: number[][];
}

export interface EigenPair {
  readonly eigenvalue: number;
  readonly eigenvector: number[];
  readonly iterations: number;
  readonly residual: number;
}

function assertNonEmptyMatrix(a: Matrix): { readonly rows: number; readonly cols: number } {
  const rows = a.length;
  if (rows === 0) throw new Error("Matrix must have at least one row");
  const cols = a[0]!.length;
  if (cols === 0) throw new Error("Matrix must have at least one column");
  for (let i = 1; i < rows; i += 1) {
    if (a[i]!.length !== cols) {
      throw new Error(`Ragged matrix: row ${i} has length ${a[i]!.length}, expected ${cols}`);
    }
  }
  return { rows, cols };
}

export function cloneMatrix(a: Matrix): number[][] {
  return a.map((row) => [...row]);
}

export function zerosMatrix(rows: number, cols: number): number[][] {
  return Array.from({ length: rows }, () => new Array<number>(cols).fill(0));
}

export function identityMatrix(n: number): number[][] {
  const out = zerosMatrix(n, n);
  for (let i = 0; i < n; i += 1) out[i]![i] = 1;
  return out;
}

export function dot(a: Vector, b: Vector): number {
  if (a.length !== b.length) {
    throw new Error(`Vector length mismatch: ${a.length} vs ${b.length}`);
  }
  let sum = 0;
  for (let i = 0; i < a.length; i += 1) sum += a[i]! * b[i]!;
  return sum;
}

export function vecNorm2(a: Vector): number {
  return Math.sqrt(dot(a, a));
}

export function vecAdd(a: Vector, b: Vector): number[] {
  if (a.length !== b.length) throw new Error("Vector length mismatch");
  return a.map((v, i) => v + b[i]!);
}

export function vecSub(a: Vector, b: Vector): number[] {
  if (a.length !== b.length) throw new Error("Vector length mismatch");
  return a.map((v, i) => v - b[i]!);
}

export function vecScale(a: Vector, s: number): number[] {
  return a.map((v) => v * s);
}

export function transpose(a: Matrix): number[][] {
  const { rows, cols } = assertNonEmptyMatrix(a);
  const out = zerosMatrix(cols, rows);
  for (let i = 0; i < rows; i += 1) {
    for (let j = 0; j < cols; j += 1) {
      out[j]![i] = a[i]![j]!;
    }
  }
  return out;
}

export function matMul(a: Matrix, b: Matrix): number[][] {
  const da = assertNonEmptyMatrix(a);
  const db = assertNonEmptyMatrix(b);
  if (da.cols !== db.rows) {
    throw new Error(`Matrix multiplication mismatch: (${da.rows}x${da.cols}) * (${db.rows}x${db.cols})`);
  }
  const out = zerosMatrix(da.rows, db.cols);
  for (let i = 0; i < da.rows; i += 1) {
    const rowA = a[i]!;
    const rowO = out[i]!;
    for (let k = 0; k < da.cols; k += 1) {
      const aik = rowA[k]!;
      const rowB = b[k]!;
      for (let j = 0; j < db.cols; j += 1) {
        rowO[j] = rowO[j]! + aik * rowB[j]!;
      }
    }
  }
  return out;
}

export function matVecMul(a: Matrix, x: Vector): number[] {
  const { rows, cols } = assertNonEmptyMatrix(a);
  if (cols !== x.length) {
    throw new Error(`matVecMul mismatch: cols=${cols}, vec=${x.length}`);
  }
  const out = new Array<number>(rows).fill(0);
  for (let i = 0; i < rows; i += 1) {
    out[i] = dot(a[i]!, x);
  }
  return out;
}

export function matAdd(a: Matrix, b: Matrix): number[][] {
  const da = assertNonEmptyMatrix(a);
  const db = assertNonEmptyMatrix(b);
  if (da.rows !== db.rows || da.cols !== db.cols) {
    throw new Error("Matrix dimension mismatch in matAdd");
  }
  return a.map((row, i) => row.map((v, j) => v + b[i]![j]!));
}

export function matSub(a: Matrix, b: Matrix): number[][] {
  const da = assertNonEmptyMatrix(a);
  const db = assertNonEmptyMatrix(b);
  if (da.rows !== db.rows || da.cols !== db.cols) {
    throw new Error("Matrix dimension mismatch in matSub");
  }
  return a.map((row, i) => row.map((v, j) => v - b[i]![j]!));
}

export function frobeniusNorm(a: Matrix): number {
  let sum = 0;
  for (const row of a) {
    for (const v of row) sum += v * v;
  }
  return Math.sqrt(sum);
}

/**
 * Compute LU decomposition with partial pivoting (PA = LU).
 */
export function luDecompose(a: Matrix): LuDecomposition {
  const { rows, cols } = assertNonEmptyMatrix(a);
  if (rows !== cols) throw new Error("LU decomposition requires a square matrix");
  const n = rows;
  const lu = cloneMatrix(a);
  const pivot = Array.from({ length: n }, (_, i) => i);
  let pivotSign: 1 | -1 = 1;

  for (let k = 0; k < n; k += 1) {
    let maxRow = k;
    let maxVal = Math.abs(lu[k]![k]!);
    for (let i = k + 1; i < n; i += 1) {
      const val = Math.abs(lu[i]![k]!);
      if (val > maxVal) {
        maxVal = val;
        maxRow = i;
      }
    }
    if (maxVal < 1e-12) {
      throw new Error(`Matrix is singular or nearly singular at pivot ${k}`);
    }
    if (maxRow !== k) {
      const tmpRow = lu[k]!;
      lu[k] = lu[maxRow]!;
      lu[maxRow] = tmpRow;
      const tmpPiv = pivot[k]!;
      pivot[k] = pivot[maxRow]!;
      pivot[maxRow] = tmpPiv;
      pivotSign = pivotSign === 1 ? -1 : 1;
    }

    const diag = lu[k]![k]!;
    for (let i = k + 1; i < n; i += 1) {
      const factor = lu[i]![k]! / diag;
      lu[i]![k] = factor;
      for (let j = k + 1; j < n; j += 1) {
        lu[i]![j] = lu[i]![j]! - factor * lu[k]![j]!;
      }
    }
  }

  return { lu, pivot, pivotSign };
}

/**
 * Solve linear system Ax = b using a precomputed LU decomposition.
 */
export function luSolve(decomp: LuDecomposition, b: Vector): number[] {
  const n = decomp.lu.length;
  if (b.length !== n) throw new Error("RHS length mismatch in luSolve");

  const y = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i += 1) {
    let sum = b[decomp.pivot[i]!]!;
    for (let j = 0; j < i; j += 1) {
      sum -= decomp.lu[i]![j]! * y[j]!;
    }
    y[i] = sum;
  }

  const x = new Array<number>(n).fill(0);
  for (let i = n - 1; i >= 0; i -= 1) {
    let sum = y[i]!;
    for (let j = i + 1; j < n; j += 1) {
      sum -= decomp.lu[i]![j]! * x[j]!;
    }
    x[i] = sum / decomp.lu[i]![i]!;
  }
  return x;
}

export function solveLinearSystem(a: Matrix, b: Vector): number[] {
  return luSolve(luDecompose(a), b);
}

export function determinant(a: Matrix): number {
  const decomp = luDecompose(a);
  let det: number = decomp.pivotSign;
  for (let i = 0; i < decomp.lu.length; i += 1) {
    det *= decomp.lu[i]![i]!;
  }
  return det;
}

export function invertMatrix(a: Matrix): number[][] {
  const { rows, cols } = assertNonEmptyMatrix(a);
  if (rows !== cols) throw new Error("invertMatrix requires a square matrix");
  const n = rows;
  const decomp = luDecompose(a);
  const inv = zerosMatrix(n, n);
  for (let j = 0; j < n; j += 1) {
    const e = new Array<number>(n).fill(0);
    e[j] = 1;
    const col = luSolve(decomp, e);
    for (let i = 0; i < n; i += 1) inv[i]![j] = col[i]!;
  }
  return inv;
}

/**
 * Compute Cholesky factorization A = L * L^T for symmetric positive-definite matrices.
 */
export function choleskyDecompose(a: Matrix): number[][] {
  const { rows, cols } = assertNonEmptyMatrix(a);
  if (rows !== cols) throw new Error("Cholesky requires a square matrix");
  const n = rows;
  const l = zerosMatrix(n, n);

  for (let i = 0; i < n; i += 1) {
    for (let j = 0; j <= i; j += 1) {
      let sum = a[i]![j]!;
      for (let k = 0; k < j; k += 1) {
        sum -= l[i]![k]! * l[j]![k]!;
      }
      if (i === j) {
        if (sum <= 1e-12) {
          throw new Error(`Matrix is not positive definite at index ${i}`);
        }
        l[i]![j] = Math.sqrt(sum);
      } else {
        l[i]![j] = sum / l[j]![j]!;
      }
    }
  }
  return l;
}

/**
 * Compute thin/full QR decomposition using modified Gram-Schmidt orthogonalization.
 */
export function qrDecompose(a: Matrix): QrDecomposition {
  const { rows, cols } = assertNonEmptyMatrix(a);
  if (rows < cols) throw new Error("QR decomposition requires rows >= cols");

  const qCols: number[][] = [];
  const r = zerosMatrix(cols, cols);

  for (let j = 0; j < cols; j += 1) {
    const v = new Array<number>(rows);
    for (let i = 0; i < rows; i += 1) v[i] = a[i]![j]!;

    for (let k = 0; k < j; k += 1) {
      const qk = qCols[k]!;
      const rkj = dot(qk, v);
      r[k]![j] = rkj;
      for (let i = 0; i < rows; i += 1) v[i] = v[i]! - rkj * qk[i]!;
    }

    const norm = vecNorm2(v);
    r[j]![j] = norm;
    if (norm < 1e-12) {
      qCols.push(new Array<number>(rows).fill(0));
    } else {
      qCols.push(v.map((val) => val / norm));
    }
  }

  const q = zerosMatrix(rows, cols);
  for (let j = 0; j < cols; j += 1) {
    for (let i = 0; i < rows; i += 1) q[i]![j] = qCols[j]![i]!;
  }
  return { q, r };
}

/**
 * Solve ordinary least squares min_x ||Ax - b||_2 via QR decomposition.
 */
export function solveLeastSquares(a: Matrix, b: Vector): number[] {
  const { rows, cols } = assertNonEmptyMatrix(a);
  if (b.length !== rows) throw new Error("RHS length mismatch in solveLeastSquares");
  const { q, r } = qrDecompose(a);
  const qtb = matVecMul(transpose(q), b);

  const x = new Array<number>(cols).fill(0);
  for (let i = cols - 1; i >= 0; i -= 1) {
    let sum = qtb[i]!;
    for (let j = i + 1; j < cols; j += 1) {
      sum -= r[i]![j]! * x[j]!;
    }
    const diag = r[i]![i]!;
    if (Math.abs(diag) < 1e-12) {
      throw new Error(`Rank-deficient design matrix at column ${i}`);
    }
    x[i] = sum / diag;
  }
  return x;
}

/**
 * Estimate dominant eigenvalue and unit eigenvector via normalized power iteration.
 */
export function dominantEigenPair(
  a: Matrix,
  maxIterations = 200,
  tolerance = 1e-8,
): EigenPair {
  const { rows, cols } = assertNonEmptyMatrix(a);
  if (rows !== cols) throw new Error("Eigenvalue estimation requires a square matrix");
  const n = rows;

  let v = Array.from({ length: n }, (_, i) => (i === 0 ? 1 : 0.35 / (i + 1)));
  const norm0 = vecNorm2(v);
  v = vecScale(v, 1 / norm0);

  let eigenvalue = 0;
  let residual = 1;
  let iter = 0;

  for (iter = 1; iter <= maxIterations; iter += 1) {
    const w = matVecMul(a, v);
    const nextLambda = dot(v, w);
    const wNorm = vecNorm2(w);
    if (wNorm < 1e-12) {
      return { eigenvalue: 0, eigenvector: v, iterations: iter, residual: 0 };
    }
    const nextV = vecScale(w, 1 / wNorm);
    const resVec = vecSub(w, vecScale(nextV, nextLambda));
    residual = vecNorm2(resVec);
    eigenvalue = nextLambda;
    v = nextV;
    if (residual <= tolerance) break;
  }

  return {
    eigenvalue,
    eigenvector: v,
    iterations: iter,
    residual,
  };
}

/**
 * Estimate matrix condition number kappa_F = ||A||_F * ||A^-1||_F.
 */
export function frobeniusConditionNumber(a: Matrix): number {
  return frobeniusNorm(a) * frobeniusNorm(invertMatrix(a));
}
