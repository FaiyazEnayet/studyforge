/**
 * Advanced dense linear algebra decompositions:
 * - Classical Jacobi eigendecomposition for real symmetric matrices
 * - Thin Singular Value Decomposition (SVD) via Gram eigendecomposition
 * - Pseudoinverse (Moore-Penrose) and condition number estimation
 */

export interface EigenDecompResult {
  readonly eigenvalues: readonly number[];
  readonly eigenvectors: readonly (readonly number[])[]; // columns correspond to eigenvalues
  readonly iterations: number;
  readonly converged: boolean;
}

export interface SvdResult {
  readonly U: readonly (readonly number[])[];
  readonly S: readonly number[];
  readonly V: readonly (readonly number[])[];
  readonly rank: number;
  readonly conditionNumber: number;
}

function matTranspose(A: readonly (readonly number[])[]): number[][] {
  const m = A.length;
  const n = A[0]?.length ?? 0;
  const out: number[][] = Array.from({ length: n }, () => new Array<number>(m).fill(0));
  for (let i = 0; i < m; i++) {
    for (let j = 0; j < n; j++) out[j]![i] = A[i]![j]!;
  }
  return out;
}

function matMul(
  A: readonly (readonly number[])[],
  B: readonly (readonly number[])[],
): number[][] {
  const m = A.length;
  const k = A[0]?.length ?? 0;
  const n = B[0]?.length ?? 0;
  const out: number[][] = Array.from({ length: m }, () => new Array<number>(n).fill(0));
  for (let i = 0; i < m; i++) {
    for (let p = 0; p < k; p++) {
      const aip = A[i]![p]!;
      if (aip === 0) continue;
      for (let j = 0; j < n; j++) {
        out[i]![j] = out[i]![j]! + aip * B[p]![j]!;
      }
    }
  }
  return out;
}

/**
 * Jacobi eigenvalue algorithm for a real symmetric n x n matrix A.
 * Returns eigenvalues sorted descending and orthonormal eigenvector columns.
 */
export function jacobiSymmetricEigen(
  matrix: readonly (readonly number[])[],
  options: { maxIter?: number; tol?: number } = {},
): EigenDecompResult {
  const n = matrix.length;
  if (n === 0) return { eigenvalues: [], eigenvectors: [], iterations: 0, converged: true };
  const maxIter = options.maxIter ?? Math.max(100, 10 * n * n);
  const tol = options.tol ?? 1e-11;

  const A = matrix.map((row) => row.slice());
  const V: number[][] = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)),
  );

  let converged = false;
  let iter = 0;

  for (; iter < maxIter; iter++) {
    // Find largest off-diagonal element
    let p = 0;
    let q = 1;
    let maxOff = 0;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const val = Math.abs(A[i]![j]!);
        if (val > maxOff) {
          maxOff = val;
          p = i;
          q = j;
        }
      }
    }
    if (maxOff < tol) {
      converged = true;
      break;
    }

    const app = A[p]![p]!;
    const aqq = A[q]![q]!;
    const apq = A[p]![q]!;
    const theta = 0.5 * Math.atan2(2 * apq, aqq - app);
    const c = Math.cos(theta);
    const s = Math.sin(theta);

    for (let k = 0; k < n; k++) {
      if (k !== p && k !== q) {
        const akp = A[k]![p]!;
        const akq = A[k]![q]!;
        A[k]![p] = c * akp - s * akq;
        A[p]![k] = A[k]![p]!;
        A[k]![q] = s * akp + c * akq;
        A[q]![k] = A[k]![q]!;
      }
    }
    A[p]![p] = c * c * app - 2 * s * c * apq + s * s * aqq;
    A[q]![q] = s * s * app + 2 * s * c * apq + c * c * aqq;
    A[p]![q] = 0;
    A[q]![p] = 0;

    for (let k = 0; k < n; k++) {
      const vkp = V[k]![p]!;
      const vkq = V[k]![q]!;
      V[k]![p] = c * vkp - s * vkq;
      V[k]![q] = s * vkp + c * vkq;
    }
  }

  // Sort eigenpairs descending
  const pairs = Array.from({ length: n }, (_, i) => ({
    val: A[i]![i]!,
    vec: V.map((row) => row[i]!),
  }));
  pairs.sort((a, b) => b.val - a.val);

  const eigenvalues = pairs.map((pr) => pr.val);
  const eigenvectors: number[][] = Array.from({ length: n }, (_, r) =>
    pairs.map((pr) => pr.vec[r]!),
  );

  return { eigenvalues, eigenvectors, iterations: iter, converged };
}

/**
 * Computes thin Singular Value Decomposition A = U * diag(S) * V^T via
 * symmetric Jacobi eigendecomposition of A^T A.
 */
export function computeThinSvd(matrix: readonly (readonly number[])[], tol = 1e-10): SvdResult {
  const m = matrix.length;
  const n = matrix[0]?.length ?? 0;
  const r = Math.min(m, n);
  const At = matTranspose(matrix);
  const AtA = matMul(At, matrix);
  const eig = jacobiSymmetricEigen(AtA);

  const S = new Array<number>(r).fill(0);
  const V: number[][] = Array.from({ length: n }, () => new Array<number>(r).fill(0));
  const U: number[][] = Array.from({ length: m }, () => new Array<number>(r).fill(0));

  for (let j = 0; j < r; j++) {
    const ev = Math.max(0, eig.eigenvalues[j]!);
    S[j] = Math.sqrt(ev);
    for (let i = 0; i < n; i++) V[i]![j] = eig.eigenvectors[i]![j]!;
  }

  for (let j = 0; j < r; j++) {
    const sigma = S[j]!;
    if (sigma > tol) {
      for (let i = 0; i < m; i++) {
        let sum = 0;
        for (let k = 0; k < n; k++) sum += matrix[i]![k]! * V[k]![j]!;
        U[i]![j] = sum / sigma;
      }
    }
  }

  const rank = S.filter((s) => s > tol).length;
  const sMax = S[0] ?? 0;
  const sMin = rank > 0 ? S[rank - 1]! : 0;
  const conditionNumber = sMin > tol ? sMax / sMin : Number.POSITIVE_INFINITY;

  return { U, S, V, rank, conditionNumber };
}

/**
 * Reconstructs matrix U * diag(S) * V^T from a thin SVD result.
 */
export function reconstructFromSvd(svd: SvdResult): number[][] {
  const m = svd.U.length;
  const n = svd.V.length;
  const r = svd.S.length;
  const out: number[][] = Array.from({ length: m }, () => new Array<number>(n).fill(0));
  for (let i = 0; i < m; i++) {
    for (let j = 0; j < n; j++) {
      let sum = 0;
      for (let k = 0; k < r; k++) {
        sum += svd.U[i]![k]! * svd.S[k]! * svd.V[j]![k]!;
      }
      out[i]![j] = sum;
    }
  }
  return out;
}

/**
 * Computes Moore-Penrose pseudoinverse A^+ = V * diag(1/s_i) * U^T.
 */
export function moorePenrosePseudoinverse(
  matrix: readonly (readonly number[])[],
  tol = 1e-10,
): number[][] {
  const svd = computeThinSvd(matrix, tol);
  const n = svd.V.length;
  const m = svd.U.length;
  const r = svd.S.length;
  const out: number[][] = Array.from({ length: n }, () => new Array<number>(m).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < m; j++) {
      let sum = 0;
      for (let k = 0; k < r; k++) {
        const s = svd.S[k]!;
        if (s > tol) {
          sum += (svd.V[i]![k]! * svd.U[j]![k]!) / s;
        }
      }
      out[i]![j] = sum;
    }
  }
  return out;
}
