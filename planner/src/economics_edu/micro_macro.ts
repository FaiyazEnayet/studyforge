export interface LinearMarketResult {
  readonly equilibriumPrice: number;
  readonly equilibriumQuantity: number;
  readonly consumerSurplus: number;
  readonly producerSurplus: number;
  readonly totalSurplus: number;
  readonly demandElasticityAtEq: number;
  readonly supplyElasticityAtEq: number;
}

export function solveLinearMarket(params: {
  demandIntercept: number; // Q_d = a - b*P
  demandSlope: number; // b > 0
  supplyIntercept: number; // Q_s = c + d*P
  supplySlope: number; // d > 0
}): LinearMarketResult {
  const { demandIntercept: a, demandSlope: b, supplyIntercept: c, supplySlope: d } = params;
  if (b <= 0 || d <= 0) throw new Error("demandSlope and supplySlope must be positive");
  const pEq = (a - c) / (b + d);
  const qEq = a - b * pEq;
  const chokePriceDemand = a / b;
  const chokePriceSupply = -c / d;
  const cs = 0.5 * qEq * Math.max(0, chokePriceDemand - pEq);
  const ps = 0.5 * qEq * Math.max(0, pEq - chokePriceSupply);
  const ed = qEq === 0 ? 0 : -b * (pEq / qEq);
  const es = qEq === 0 ? 0 : d * (pEq / qEq);

  return {
    equilibriumPrice: round4(pEq),
    equilibriumQuantity: round4(qEq),
    consumerSurplus: round4(cs),
    producerSurplus: round4(ps),
    totalSurplus: round4(cs + ps),
    demandElasticityAtEq: round4(ed),
    supplyElasticityAtEq: round4(es),
  };
}

export function analyzeSpecificTax(params: {
  demandIntercept: number;
  demandSlope: number;
  supplyIntercept: number;
  supplySlope: number;
  unitTax: number;
}): {
  buyerPrice: number;
  sellerPrice: number;
  quantityWithTax: number;
  taxRevenue: number;
  deadweightLoss: number;
  buyerBurdenShare: number;
  sellerBurdenShare: number;
} {
  const { demandIntercept: a, demandSlope: b, supplyIntercept: c, supplySlope: d, unitTax: t } = params;
  const base = solveLinearMarket({
    demandIntercept: a,
    demandSlope: b,
    supplyIntercept: c,
    supplySlope: d,
  });
  const pBuyer = (a - c + d * t) / (b + d);
  const pSeller = pBuyer - t;
  const qTax = Math.max(0, a - b * pBuyer);
  const revenue = qTax * t;
  const dwl = 0.5 * t * Math.max(0, base.equilibriumQuantity - qTax);
  const buyerShare = t === 0 ? 0 : (pBuyer - base.equilibriumPrice) / t;
  const sellerShare = t === 0 ? 0 : (base.equilibriumPrice - pSeller) / t;

  return {
    buyerPrice: round4(pBuyer),
    sellerPrice: round4(pSeller),
    quantityWithTax: round4(qTax),
    taxRevenue: round4(revenue),
    deadweightLoss: round4(dwl),
    buyerBurdenShare: round4(buyerShare),
    sellerBurdenShare: round4(sellerShare),
  };
}

export interface Game2x2Result {
  readonly pureEquilibria: Array<{ row: 0 | 1; col: 0 | 1 }>;
  readonly mixedEquilibrium: {
    readonly pRow0: number;
    readonly qCol0: number;
    readonly rowExpectedPayoff: number;
    readonly colExpectedPayoff: number;
  } | null;
}

export function solveNash2x2(
  rowPayoffs: readonly [readonly [number, number], readonly [number, number]],
  colPayoffs: readonly [readonly [number, number], readonly [number, number]],
): Game2x2Result {
  const pureEquilibria: Array<{ row: 0 | 1; col: 0 | 1 }> = [];
  for (const r of [0, 1] as const) {
    for (const c of [0, 1] as const) {
      const otherR = (1 - r) as 0 | 1;
      const otherC = (1 - c) as 0 | 1;
      const rowBest = rowPayoffs[r][c] >= rowPayoffs[otherR][c];
      const colBest = colPayoffs[r][c] >= colPayoffs[r][otherC];
      if (rowBest && colBest) {
        pureEquilibria.push({ row: r, col: c });
      }
    }
  }

  const a = rowPayoffs[0][0];
  const b = rowPayoffs[0][1];
  const c = rowPayoffs[1][0];
  const d = rowPayoffs[1][1];
  const e = colPayoffs[0][0];
  const f = colPayoffs[0][1];
  const g = colPayoffs[1][0];
  const h = colPayoffs[1][1];

  const denomQ = a - b - c + d;
  const denomP = e - f - g + h;
  let mixedEquilibrium: Game2x2Result["mixedEquilibrium"] = null;
  if (Math.abs(denomQ) > 1e-12 && Math.abs(denomP) > 1e-12) {
    const q = (d - b) / denomQ;
    const p = (h - g) / denomP;
    if (p > 0 && p < 1 && q > 0 && q < 1) {
      const rowExp = q * a + (1 - q) * b;
      const colExp = p * e + (1 - p) * g;
      mixedEquilibrium = {
        pRow0: round4(p),
        qCol0: round4(q),
        rowExpectedPayoff: round4(rowExp),
        colExpectedPayoff: round4(colExp),
      };
    }
  }

  return { pureEquilibria, mixedEquilibrium };
}

export interface SolowStep {
  readonly period: number;
  readonly capitalPerWorker: number;
  readonly outputPerWorker: number;
  readonly investmentPerWorker: number;
  readonly consumptionPerWorker: number;
}

export function simulateSolowGrowth(params: {
  initialK: number;
  savingsRate: number;
  depreciationRate: number;
  populationGrowth: number;
  alpha?: number;
  tfp?: number;
  periods: number;
}): {
  steadyStateK: number;
  steadyStateY: number;
  path: SolowStep[];
} {
  const {
    initialK,
    savingsRate: s,
    depreciationRate: delta,
    populationGrowth: n,
    alpha = 0.33,
    tfp: A = 1,
    periods,
  } = params;
  const steadyStateK = Math.pow((s * A) / (delta + n), 1 / (1 - alpha));
  const steadyStateY = A * Math.pow(steadyStateK, alpha);
  const path: SolowStep[] = [];
  let k = Math.max(0.0001, initialK);

  for (let t = 0; t <= periods; t += 1) {
    const y = A * Math.pow(k, alpha);
    const inv = s * y;
    const cons = y - inv;
    path.push({
      period: t,
      capitalPerWorker: round4(k),
      outputPerWorker: round4(y),
      investmentPerWorker: round4(inv),
      consumptionPerWorker: round4(cons),
    });
    k = (k + inv - (delta + n) * k) / (1 + n);
  }

  return {
    steadyStateK: round4(steadyStateK),
    steadyStateY: round4(steadyStateY),
    path,
  };
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}
