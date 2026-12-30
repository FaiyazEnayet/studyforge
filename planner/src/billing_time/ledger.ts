/**
 * Billable and focused-time ledger with project/category tagging, hourly
 * rate calculation, and daily rollup summaries.
 */

export interface TimeLedgerEntry {
  readonly id: string;
  readonly dateIso: string; // YYYY-MM-DD
  readonly project: string;
  readonly category: string;
  readonly minutes: number;
  readonly billable: boolean;
  readonly hourlyRate?: number;
  readonly note?: string;
}

export interface ProjectTimeSummary {
  readonly project: string;
  readonly totalMinutes: number;
  readonly billableMinutes: number;
  readonly totalAmount: number;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export class FocusedTimeLedger {
  private readonly entries: TimeLedgerEntry[] = [];

  record(entry: TimeLedgerEntry): void {
    if (!Number.isFinite(entry.minutes) || entry.minutes <= 0) {
      throw new Error("Time entry minutes must be positive");
    }
    this.entries.push({ ...entry });
  }

  getEntries(): readonly TimeLedgerEntry[] {
    return [...this.entries];
  }

  summarizeByProject(): readonly ProjectTimeSummary[] {
    const map = new Map<string, { total: number; billable: number; amount: number }>();
    for (const e of this.entries) {
      const row = map.get(e.project) ?? { total: 0, billable: 0, amount: 0 };
      row.total += e.minutes;
      if (e.billable) {
        row.billable += e.minutes;
        row.amount += (e.minutes / 60) * (e.hourlyRate ?? 0);
      }
      map.set(e.project, row);
    }
    return [...map.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([project, r]) => ({
        project,
        totalMinutes: round2(r.total),
        billableMinutes: round2(r.billable),
        totalAmount: round2(r.amount),
      }));
  }

  dailyTotals(): ReadonlyMap<string, number> {
    const map = new Map<string, number>();
    for (const e of this.entries) {
      map.set(e.dateIso, round2((map.get(e.dateIso) ?? 0) + e.minutes));
    }
    return map;
  }
}
