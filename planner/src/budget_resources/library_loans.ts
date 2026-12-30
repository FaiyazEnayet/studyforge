/**
 * Library hold and loan due-date reminder tracker with late-fee projection.
 */

export interface LibraryLoan {
  readonly id: string;
  readonly title: string;
  readonly dueDayIndex: number;
  readonly renewalsLeft: number;
  readonly dailyLateFee: number;
  readonly returned: boolean;
}

export interface LoanAlert {
  readonly loanId: string;
  readonly title: string;
  readonly daysUntilDue: number;
  readonly status: "ok" | "due_soon" | "overdue";
  readonly projectedLateFee: number;
  readonly canRenew: boolean;
}

export function auditLibraryLoans(
  loans: readonly LibraryLoan[],
  currentDayIndex: number,
  warningDays = 3,
): readonly LoanAlert[] {
  return loans
    .filter((l) => !l.returned)
    .map((l) => {
      const daysUntilDue = l.dueDayIndex - currentDayIndex;
      let status: LoanAlert["status"] = "ok";
      let projectedLateFee = 0;
      if (daysUntilDue < 0) {
        status = "overdue";
        projectedLateFee = Math.round(Math.abs(daysUntilDue) * l.dailyLateFee * 100) / 100;
      } else if (daysUntilDue <= warningDays) {
        status = "due_soon";
      }
      return {
        loanId: l.id,
        title: l.title,
        daysUntilDue,
        status,
        projectedLateFee,
        canRenew: l.renewalsLeft > 0,
      };
    })
    .sort((a, b) => a.daysUntilDue - b.daysUntilDue);
}
