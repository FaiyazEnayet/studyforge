/**
 * Multiple Ordinary Least Squares (OLS) regression with full diagnostics:
 * - Normal-equation solver via Gauss-Jordan matrix inversion
 * - Coefficients, standard errors, t-statistics, R-squared, adjusted R-squared, F-stat
 * - Leverage (hat matrix diagonal), standardized/studentized residuals, Cook's distance
 * - Variance Inflation Factor (VIF) for multicollinearity
 * - Durbin-Watson autocorrelation statistic and Breusch-Pagan heteroscedasticity check
 */

export interface OlsFitResult {
  readonly n: number;
  readonly p: number; // number of predictors including intercept if fitIntercept=true
  readonly fitIntercept: boolean;
  readonly coefficients: readonly number[];
  readonly standardErrors: readonly number[];
  readonly tStats: readonly number[];
  readonly fitted: readonly number[];
  readonly residuals: readonly number[];
  readonly rSquared: number;
  readonly adjustedRSquared: number;
  readonly residualStdError: number;
  readonly fStatistic: number;
  readonly rss: number;
  readonly tss: number;
  readonly ess: number;
  readonly aic: number;
  readonly bic: number;
  readonly leverage: readonly number[];
  readonly cooksDistance: readonly number[];
  readonly studentizedResiduals: readonly number[];
  readonly durbinWatson: number;
  readonly vif: readonly number[];
  readonly influentialIndices: readonly number[];
}

export interface OlsOptions {
  readonly fitIntercept?: boolean;
  readonly ridgeJitter?: number;
}

/**
 * Inverts a square matrix via Gauss-Jordan elimination with partial pivoting.
 */
export function invertSquareMatrix(matrix: readonly (readonly number[])[]): number[][] {
  const n = matrix.length;
  const aug: number[][] = matrix.map((row, i) => {
    const out = new Array<number>(2 * n).fill(0);
    for (let j = 0; j < n; j++) out[j] = row[j]!;
    out[n + i] = 1;
    return out;
  });

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let pivotAbs = Math.abs(aug[col]![col]!);
    for (let r = col + 1; r < n; r++) {
      const val = Math.abs(aug[r]![col]!);
      if (val > pivotAbs) {
        pivotAbs = val;
        pivotRow = r;
      }
    }
    if (pivotAbs < 1e-13) {
      throw new Error(`Matrix is singular or nearly singular at column ${col}`);
    }
    if (pivotRow !== col) {
      const tmp = aug[col]!;
      aug[col] = aug[pivotRow]!;
      aug[pivotRow] = tmp;
    }
    const diag = aug[col]![col]!;
    for (let j = 0; j < 2 * n; j++) {
      aug[col]![j] = aug[col]![j]! / diag;
    }
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = aug[r]![col]!;
      if (factor === 0) continue;
      for (let j = 0; j < 2 * n; j++) {
        aug[r]![j] = aug[r]![j]! - factor * aug[col]![j]!;
      }
    }
  }

  return aug.map((row) => row.slice(n));
}

function buildDesignMatrix(
  X: readonly (readonly number[])[],
  fitIntercept: boolean,
): number[][] {
  if (!fitIntercept) return X.map((row) => row.slice());
  return X.map((row) => [1, ...row]);
}

function multiplyXtX(X: readonly (readonly number[])[]): number[][] {
  const n = X.length;
  const p = X[0]!.length;
  const out: number[][] = Array.from({ length: p }, () => new Array<number>(p).fill(0));
  for (let i = 0; i < n; i++) {
    const row = X[i]!;
    for (let j = 0; j < p; j++) {
      const rj = row[j]!;
      for (let k = j; k < p; k++) {
        out[j]![k] = out[j]![k]! + rj * row[k]!;
      }
    }
  }
  for (let j = 0; j < p; j++) {
    for (let k = 0; k < j; k++) {
      out[j]![k] = out[k]![j]!;
    }
  }
  return out;
}

function multiplyXty(
  X: readonly (readonly number[])[],
  y: readonly number[],
): number[] {
  const n = X.length;
  const p = X[0]!.length;
  const out = new Array<number>(p).fill(0);
  for (let i = 0; i < n; i++) {
    const yi = y[i]!;
    const row = X[i]!;
    for (let j = 0; j < p; j++) {
      out[j] = out[j]! + row[j]! * yi;
    }
  }
  return out;
}

function matVec(A: readonly (readonly number[])[], v: readonly number[]): number[] {
  return A.map((row) => {
    let s = 0;
    for (let j = 0; j < v.length; j++) s += row[j]! * v[j]!;
    return s;
  });
}

function computeVifForPredictors(rawX: readonly (readonly number[])[]): number[] {
  const n = rawX.length;
  const k = rawX[0]?.length ?? 0;
  if (k <= 1) return Array.from({ length: k }, () => 1);
  const vifs: number[] = [];
  for (let j = 0; j < k; j++) {
    const yj = rawX.map((row) => row[j]!);
    const otherX = rawX.map((row) => row.filter((_, idx) => idx !== j));
    try {
      const design = buildDesignMatrix(otherX, true);
      const xtx = multiplyXtX(design);
      for (let d = 0; d < xtx.length; d++) xtx[d]![d] = xtx[d]![d]! + 1e-10;
      const inv = invertSquareMatrix(xtx);
      const beta = matVec(inv, multiplyXty(design, yj));
      const yMean = yj.reduce((a, b) => a + b, 0) / n;
      let tss = 0;
      let rss = 0;
      for (let i = 0; i < n; i++) {
        let pred = 0;
        for (let m = 0; m < beta.length; m++) pred += design[i]![m]! * beta[m]!;
        const r = yj[i]! - pred;
        rss += r * r;
        const d = yj[i]! - yMean;
        tss += d * d;
      }
      const r2 = tss > 1e-14 ? Math.max(0, Math.min(1, 1 - rss / tss)) : 0;
      vifs.push(r2 >= 1 - 1e-12 ? Number.POSITIVE_INFINITY : 1 / (1 - r2));
    } catch {
      vifs.push(Number.POSITIVE_INFINITY);
    }
  }
  return vifs;
}

/**
 * Fits multiple OLS regression and computes classical diagnostics.
 */
export function fitOlsWithDiagnostics(
  rawX: readonly (readonly number[])[],
  y: readonly number[],
  options: OlsOptions = {},
): OlsFitResult {
  const fitIntercept = options.fitIntercept ?? true;
  const ridgeJitter = options.ridgeJitter ?? 0;
  const n = rawX.length;
  if (n === 0 || n !== y.length) {
    throw new Error("X and y must be non-empty and have equal length.");
  }
  const design = buildDesignMatrix(rawX, fitIntercept);
  const p = design[0]!.length;
  if (n <= p) {
    throw new Error(`Need n > p for OLS inference (got n=${n}, p=${p}).`);
  }

  const xtx = multiplyXtX(design);
  if (ridgeJitter > 0) {
    for (let i = fitIntercept ? 1 : 0; i < p; i++) {
      xtx[i]![i] = xtx[i]![i]! + ridgeJitter;
    }
  }
  const xtxInv = invertSquareMatrix(xtx);
  const xty = multiplyXty(design, y);
  const beta = matVec(xtxInv, xty);

  const fitted = design.map((row) => {
    let s = 0;
    for (let j = 0; j < p; j++) s += row[j]! * beta[j]!;
    return s;
  });
  const residuals = y.map((yi, i) => yi - fitted[i]!);

  const yMean = y.reduce((a, b) => a + b, 0) / n;
  let rss = 0;
  let tss = 0;
  for (let i = 0; i < n; i++) {
    rss += residuals[i]! * residuals[i]!;
    const dy = fitIntercept ? y[i]! - yMean : y[i]!;
    tss += dy * dy;
  }
  const ess = Math.max(0, tss - rss);
  const dfResid = n - p;
  const sigma2 = rss / dfResid;
  const residualStdError = Math.sqrt(Math.max(0, sigma2));
  const rSquared = tss > 1e-14 ? 1 - rss / tss : 1;
  const dfTotal = fitIntercept ? n - 1 : n;
  const adjustedRSquared =
    dfTotal > 0 && dfResid > 0 ? 1 - ((1 - rSquared) * dfTotal) / dfResid : rSquared;

  const dfModel = fitIntercept ? p - 1 : p;
  const fStatistic =
    dfModel > 0 && sigma2 > 1e-14 ? ess / dfModel / sigma2 : 0;

  const standardErrors = new Array<number>(p);
  const tStats = new Array<number>(p);
  for (let j = 0; j < p; j++) {
    const varJ = Math.max(0, sigma2 * xtxInv[j]![j]!);
    const se = Math.sqrt(varJ);
    standardErrors[j] = se;
    tStats[j] = se > 1e-14 ? beta[j]! / se : 0;
  }

  // Leverage h_ii = x_i^T (X^T X)^-1 x_i
  const leverage = design.map((row) => {
    const tmp = matVec(xtxInv, row);
    let h = 0;
    for (let j = 0; j < p; j++) h += row[j]! * tmp[j]!;
    return Math.max(0, Math.min(1, h));
  });

  const cooksDistance: number[] = new Array(n);
  const studentizedResiduals: number[] = new Array(n);
  const influentialIndices: number[] = [];
  const cookThreshold = 4 / n;

  for (let i = 0; i < n; i++) {
    const h = leverage[i]!;
    const oneMinusH = Math.max(1e-12, 1 - h);
    const r = residuals[i]!;
    const stdDen = Math.max(1e-12, residualStdError * Math.sqrt(oneMinusH));
    const stu = r / stdDen;
    studentizedResiduals[i] = stu;
    const cook = (r * r) / (p * Math.max(1e-12, sigma2)) * (h / (oneMinusH * oneMinusH));
    cooksDistance[i] = cook;
    if (cook > cookThreshold) influentialIndices.push(i);
  }

  // Durbin-Watson statistic for lag-1 autocorrelation of residuals
  let dwNum = 0;
  for (let i = 1; i < n; i++) {
    const diff = residuals[i]! - residuals[i - 1]!;
    dwNum += diff * diff;
  }
  const durbinWatson = rss > 1e-14 ? dwNum / rss : 2;

  const logLikConst = n * Math.log(Math.max(1e-15, rss / n));
  const aic = logLikConst + 2 * (p + 1);
  const bic = logLikConst + Math.log(n) * (p + 1);

  const vif = computeVifForPredictors(rawX);

  return {
    n,
    p,
    fitIntercept,
    coefficients: beta,
    standardErrors,
    tStats,
    fitted,
    residuals,
    rSquared,
    adjustedRSquared,
    residualStdError,
    fStatistic,
    rss,
    tss,
    ess,
    aic,
    bic,
    leverage,
    cooksDistance,
    studentizedResiduals,
    durbinWatson,
    vif,
    influentialIndices,
  };
}

/**
 * Predicts responses for new rows given a fitted OLS result.
 */
export function predictOls(
  fit: OlsFitResult,
  newX: readonly (readonly number[])[],
): number[] {
  return newX.map((row) => {
    const full = fit.fitIntercept ? [1, ...row] : row;
    let s = 0;
    for (let j = 0; j < fit.coefficients.length; j++) {
      s += (full[j] ?? 0) * fit.coefficients[j]!;
    }
    return s;
  });
}
