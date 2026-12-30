import { approxNormalCdf } from "../research_methods/power_design.js";

function stdNormPdf(x: number): number {
  return Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);
}

export function priceBond(params: {
  faceValue: number;
  couponRate: number;
  yieldToMaturity: number;
  yearsToMaturity: number;
  paymentsPerYear?: number;
}): {
  price: number;
  macaulayDuration: number;
  modifiedDuration: number;
  convexity: number;
} {
  const m = params.paymentsPerYear ?? 2;
  const n = Math.round(params.yearsToMaturity * m);
  const coupon = (params.faceValue * params.couponRate) / m;
  const y = params.yieldToMaturity / m;

  let price = 0;
  let durNum = 0;
  let convNum = 0;
  for (let t = 1; t <= n; t += 1) {
    const cf = t === n ? coupon + params.faceValue : coupon;
    const df = Math.pow(1 + y, t);
    const pv = cf / df;
    price += pv;
    durNum += (t / m) * pv;
    convNum += (t * (t + 1) * pv) / (m * m * Math.pow(1 + y, 2));
  }
  const macDur = price === 0 ? 0 : durNum / price;
  const modDur = macDur / (1 + y);
  const convexity = price === 0 ? 0 : convNum / price;
  const r4 = (v: number) => Math.round(v * 10000) / 10000;
  return { price: r4(price), macaulayDuration: r4(macDur), modifiedDuration: r4(modDur), convexity: r4(convexity) };
}

export interface BsmResult {
  readonly price: number;
  readonly delta: number;
  readonly gamma: number;
  readonly vega: number;
  readonly theta: number;
  readonly rho: number;
}

export function blackScholesMerton(params: {
  spot: number;
  strike: number;
  timeYears: number;
  riskFreeRate: number;
  volatility: number;
  optionType: "call" | "put";
}): BsmResult {
  const { spot: S, strike: K, timeYears: T, riskFreeRate: r, volatility: sigma, optionType } = params;
  if (S <= 0 || K <= 0 || T <= 0 || sigma <= 0) {
    throw new Error("Spot, strike, timeYears, and volatility must be positive");
  }
  const sqrtT = Math.sqrt(T);
  const d1 = (Math.log(S / K) + (r + 0.5 * sigma * sigma) * T) / (sigma * sqrtT);
  const d2 = d1 - sigma * sqrtT;
  const nd1 = approxNormalCdf(d1);
  const nd2 = approxNormalCdf(d2);
  const pdfD1 = stdNormPdf(d1);
  const discK = K * Math.exp(-r * T);

  const gamma = pdfD1 / (S * sigma * sqrtT);
  const vega = (S * pdfD1 * sqrtT) / 100;

  let price: number;
  let delta: number;
  let theta: number;
  let rho: number;
  if (optionType === "call") {
    price = S * nd1 - discK * nd2;
    delta = nd1;
    theta = (-(S * pdfD1 * sigma) / (2 * sqrtT) - r * discK * nd2) / 365;
    rho = (K * T * Math.exp(-r * T) * nd2) / 100;
  } else {
    const nmd1 = approxNormalCdf(-d1);
    const nmd2 = approxNormalCdf(-d2);
    price = discK * nmd2 - S * nmd1;
    delta = nd1 - 1;
    theta = (-(S * pdfD1 * sigma) / (2 * sqrtT) + r * discK * nmd2) / 365;
    rho = (-K * T * Math.exp(-r * T) * nmd2) / 100;
  }

  const r4 = (v: number) => Math.round(v * 10000) / 10000;
  return { price: r4(price), delta: r4(delta), gamma: r4(gamma), vega: r4(vega), theta: r4(theta), rho: r4(rho) };
}

export function binomialOptionPrice(params: {
  spot: number;
  strike: number;
  timeYears: number;
  riskFreeRate: number;
  volatility: number;
  steps: number;
  optionType: "call" | "put";
  american?: boolean;
}): number {
  const { spot: S, strike: K, timeYears: T, riskFreeRate: r, volatility: sigma, steps, optionType, american = false } = params;
  const dt = T / steps;
  const u = Math.exp(sigma * Math.sqrt(dt));
  const d = 1 / u;
  const p = (Math.exp(r * dt) - d) / (u - d);
  const disc = Math.exp(-r * dt);

  const values = Array.from({ length: steps + 1 }, (_, j) => {
    const st = S * Math.pow(u, j) * Math.pow(d, steps - j);
    return optionType === "call" ? Math.max(0, st - K) : Math.max(0, K - st);
  });

  for (let i = steps - 1; i >= 0; i -= 1) {
    for (let j = 0; j <= i; j += 1) {
      const hold = disc * (p * (values[j + 1] ?? 0) + (1 - p) * (values[j] ?? 0));
      if (american) {
        const st = S * Math.pow(u, j) * Math.pow(d, i - j);
        const intrinsic = optionType === "call" ? Math.max(0, st - K) : Math.max(0, K - st);
        values[j] = Math.max(hold, intrinsic);
      } else {
        values[j] = hold;
      }
    }
  }
  return Math.round((values[0] ?? 0) * 10000) / 10000;
}

export function historicalVarCvar(
  returns: ReadonlyArray<number>,
  confidence = 0.95,
): { varLoss: number; cvarLoss: number } {
  if (returns.length === 0) return { varLoss: 0, cvarLoss: 0 };
  const sorted = [...returns].sort((a, b) => a - b);
  const tailIdx = Math.max(0, Math.floor((1 - confidence) * sorted.length));
  const varVal = sorted[tailIdx] ?? 0;
  const tail = sorted.slice(0, tailIdx + 1);
  const cvarVal = tail.reduce((a, b) => a + b, 0) / tail.length;
  return {
    varLoss: Math.round(-varVal * 10000) / 10000,
    cvarLoss: Math.round(-cvarVal * 10000) / 10000,
  };
}
