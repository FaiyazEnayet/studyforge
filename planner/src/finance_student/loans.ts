export interface AmortizationRow {
  readonly month: number;
  readonly payment: number;
  readonly principalPaid: number;
  readonly interestPaid: number;
  readonly extraPaid: number;
  readonly endingBalance: number;
  readonly cumulativeInterest: number;
}

export interface AmortizationSummary {
  readonly scheduledMonthlyPayment: number;
  readonly monthsToPayoff: number;
  readonly totalInterestPaid: number;
  readonly totalPaid: number;
  readonly schedule: AmortizationRow[];
}

function roundCents(value: number): number {
  return Math.round(value * 100) / 100;
}

export function computeMonthlyLoanPayment(
  principal: number,
  annualRate: number,
  termMonths: number,
): number {
  if (principal <= 0 || termMonths <= 0) {
    throw new Error("Principal and termMonths must be positive");
  }
  const r = annualRate / 12;
  if (Math.abs(r) < 1e-12) {
    return roundCents(principal / termMonths);
  }
  const factor = Math.pow(1 + r, termMonths);
  return roundCents((principal * r * factor) / (factor - 1));
}

export function buildAmortizationSchedule(
  principal: number,
  annualRate: number,
  termMonths: number,
  extraMonthlyPayment = 0,
): AmortizationSummary {
  const scheduledMonthlyPayment = computeMonthlyLoanPayment(principal, annualRate, termMonths);
  const monthlyRate = annualRate / 12;
  let balance = principal;
  let cumulativeInterest = 0;
  let totalPaid = 0;
  const schedule: AmortizationRow[] = [];

  for (let month = 1; month <= termMonths + 12 && balance > 0.005; month += 1) {
    const interest = balance * monthlyRate;
    const basePrincipal = Math.min(balance, Math.max(0, scheduledMonthlyPayment - interest));
    const afterBase = balance - basePrincipal;
    const extra = Math.min(afterBase, Math.max(0, extraMonthlyPayment));
    const payment = interest + basePrincipal + extra;
    balance = Math.max(0, afterBase - extra);
    cumulativeInterest += interest;
    totalPaid += payment;

    schedule.push({
      month,
      payment: roundCents(payment),
      principalPaid: roundCents(basePrincipal),
      interestPaid: roundCents(interest),
      extraPaid: roundCents(extra),
      endingBalance: roundCents(balance),
      cumulativeInterest: roundCents(cumulativeInterest),
    });
  }

  return {
    scheduledMonthlyPayment,
    monthsToPayoff: schedule.length,
    totalInterestPaid: roundCents(cumulativeInterest),
    totalPaid: roundCents(totalPaid),
    schedule,
  };
}

export interface IdrSimulationResult {
  readonly monthsSimulated: number;
  readonly totalPaid: number;
  readonly endingBalance: number;
  readonly forgivenBalance: number;
  readonly paidOffEarly: boolean;
  readonly yearlySnapshots: Array<{
    year: number;
    annualIncome: number;
    monthlyPayment: number;
    endingBalance: number;
  }>;
}

export function simulateIncomeDrivenRepayment(params: {
  principal: number;
  annualRate: number;
  startingIncome: number;
  annualIncomeGrowth: number;
  povertyGuideline: number;
  discretionaryPercent: number;
  forgivenessYears: number;
}): IdrSimulationResult {
  const {
    principal,
    annualRate,
    startingIncome,
    annualIncomeGrowth,
    povertyGuideline,
    discretionaryPercent,
    forgivenessYears,
  } = params;

  const totalMonths = Math.max(1, Math.round(forgivenessYears * 12));
  const monthlyRate = annualRate / 12;
  let balance = principal;
  let totalPaid = 0;
  let paidOffEarly = false;
  let monthsSimulated = 0;
  const yearlySnapshots: IdrSimulationResult["yearlySnapshots"] = [];

  for (let month = 1; month <= totalMonths; month += 1) {
    const year = Math.floor((month - 1) / 12);
    const income = startingIncome * Math.pow(1 + annualIncomeGrowth, year);
    const discretionary = Math.max(0, income - 1.5 * povertyGuideline);
    const monthlyPayment = (discretionary * discretionaryPercent) / 12;

    balance += balance * monthlyRate;
    const actualPayment = Math.min(balance, monthlyPayment);
    balance = Math.max(0, balance - actualPayment);
    totalPaid += actualPayment;
    monthsSimulated = month;

    if (month % 12 === 0 || balance <= 0.005) {
      yearlySnapshots.push({
        year: year + 1,
        annualIncome: roundCents(income),
        monthlyPayment: roundCents(monthlyPayment),
        endingBalance: roundCents(balance),
      });
    }
    if (balance <= 0.005) {
      paidOffEarly = true;
      break;
    }
  }

  return {
    monthsSimulated,
    totalPaid: roundCents(totalPaid),
    endingBalance: paidOffEarly ? 0 : roundCents(balance),
    forgivenBalance: paidOffEarly ? 0 : roundCents(balance),
    paidOffEarly,
    yearlySnapshots,
  };
}
