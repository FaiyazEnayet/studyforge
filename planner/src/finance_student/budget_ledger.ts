export interface ScholarshipAward {
  readonly id: string;
  readonly name: string;
  readonly amount: number;
  readonly renewable: boolean;
  readonly deadlineIso: string;
  readonly status: "researching" | "applied" | "awarded" | "rejected";
  readonly gpaRequirement?: number;
}

export interface TuitionCoverageSummary {
  readonly grossCost: number;
  readonly awardedTotal: number;
  readonly pendingTotal: number;
  readonly netOutOfPocket: number;
  readonly coverageRatio: number;
  readonly upcomingDeadlines: ScholarshipAward[];
}

export function summarizeTuitionFunding(
  grossCost: number,
  awards: ReadonlyArray<ScholarshipAward>,
  currentGpa: number,
  referenceIso: string,
): TuitionCoverageSummary {
  let awardedTotal = 0;
  let pendingTotal = 0;
  const upcomingDeadlines: ScholarshipAward[] = [];

  for (const a of awards) {
    if (a.status === "awarded") {
      awardedTotal += a.amount;
    } else if (a.status === "applied") {
      pendingTotal += a.amount;
    } else if (a.status === "researching") {
      const meetsGpa = a.gpaRequirement === undefined || currentGpa >= a.gpaRequirement;
      if (meetsGpa && a.deadlineIso >= referenceIso) {
        upcomingDeadlines.push(a);
      }
    }
  }

  upcomingDeadlines.sort((a, b) => a.deadlineIso.localeCompare(b.deadlineIso));
  const netOutOfPocket = Math.max(0, grossCost - awardedTotal);
  const coverageRatio = grossCost <= 0 ? 1 : Math.min(1, awardedTotal / grossCost);

  return {
    grossCost: Math.round(grossCost * 100) / 100,
    awardedTotal: Math.round(awardedTotal * 100) / 100,
    pendingTotal: Math.round(pendingTotal * 100) / 100,
    netOutOfPocket: Math.round(netOutOfPocket * 100) / 100,
    coverageRatio: Math.round(coverageRatio * 1000) / 1000,
    upcomingDeadlines,
  };
}

export interface CompoundForecastPoint {
  readonly year: number;
  readonly nominalBalance: number;
  readonly realBalance: number;
  readonly totalContributed: number;
  readonly totalGrowth: number;
}

export function forecastCompoundSavings(params: {
  initialPrincipal: number;
  monthlyContribution: number;
  annualReturnRate: number;
  annualInflationRate?: number;
  years: number;
}): CompoundForecastPoint[] {
  const {
    initialPrincipal,
    monthlyContribution,
    annualReturnRate,
    annualInflationRate = 0.025,
    years,
  } = params;
  const monthlyRate = annualReturnRate / 12;
  const points: CompoundForecastPoint[] = [];
  let balance = initialPrincipal;
  let contributed = initialPrincipal;

  for (let year = 1; year <= years; year += 1) {
    for (let m = 0; m < 12; m += 1) {
      balance = balance * (1 + monthlyRate) + monthlyContribution;
      contributed += monthlyContribution;
    }
    const realBalance = balance / Math.pow(1 + annualInflationRate, year);
    points.push({
      year,
      nominalBalance: Math.round(balance * 100) / 100,
      realBalance: Math.round(realBalance * 100) / 100,
      totalContributed: Math.round(contributed * 100) / 100,
      totalGrowth: Math.round((balance - contributed) * 100) / 100,
    });
  }
  return points;
}

export interface CashflowEntry {
  readonly id: string;
  readonly dateIso: string;
  readonly category: string;
  readonly description: string;
  readonly amount: number;
}

export interface CashflowSummary {
  readonly startingBalance: number;
  readonly totalIncome: number;
  readonly totalExpenses: number;
  readonly netChange: number;
  readonly endingBalance: number;
  readonly byCategory: Record<string, number>;
  readonly monthlyBurnRate: number;
  readonly runwayMonths: number | null;
}

export function summarizeSemesterCashflow(
  startingBalance: number,
  entries: ReadonlyArray<CashflowEntry>,
  semesterMonths = 4,
): CashflowSummary {
  let totalIncome = 0;
  let totalExpenses = 0;
  const byCategory: Record<string, number> = {};

  for (const e of entries) {
    if (e.amount >= 0) {
      totalIncome += e.amount;
    } else {
      totalExpenses += Math.abs(e.amount);
    }
    byCategory[e.category] = Math.round(((byCategory[e.category] ?? 0) + e.amount) * 100) / 100;
  }

  const netChange = totalIncome - totalExpenses;
  const endingBalance = startingBalance + netChange;
  const monthlyBurnRate = semesterMonths > 0 ? totalExpenses / semesterMonths : 0;
  const runwayMonths =
    monthlyBurnRate > 0 ? Math.round((Math.max(0, endingBalance) / monthlyBurnRate) * 10) / 10 : null;

  return {
    startingBalance: Math.round(startingBalance * 100) / 100,
    totalIncome: Math.round(totalIncome * 100) / 100,
    totalExpenses: Math.round(totalExpenses * 100) / 100,
    netChange: Math.round(netChange * 100) / 100,
    endingBalance: Math.round(endingBalance * 100) / 100,
    byCategory,
    monthlyBurnRate: Math.round(monthlyBurnRate * 100) / 100,
    runwayMonths,
  };
}
