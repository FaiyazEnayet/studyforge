/**
 * Reciprocal tutoring credit ledger and group accountability contracts
 * with milestone tracking, grace windows, and balance reconciliation.
 */

export interface TutoringEntry {
  readonly entryId: string;
  readonly tutorId: string;
  readonly learnerId: string;
  readonly topic: string;
  readonly minutes: number;
  readonly recordedAtMs: number;
  readonly verified: boolean;
}

export interface LedgerBalance {
  readonly memberId: string;
  readonly minutesGiven: number;
  readonly minutesReceived: number;
  readonly netMinutes: number;
  readonly pendingMinutes: number;
}

export interface AccountabilityMilestone {
  readonly id: string;
  readonly title: string;
  readonly targetMinutes: number;
  readonly dueDayIndex: number;
}

export interface MemberProgress {
  readonly memberId: string;
  readonly completedMinutesByMilestone: Readonly<Record<string, number>>;
  readonly checkInDays: readonly number[];
}

export interface AccountabilityContract {
  readonly contractId: string;
  readonly memberIds: readonly string[];
  readonly milestones: readonly AccountabilityMilestone[];
  readonly graceMinutes: number;
  readonly minCheckInsPerMilestone: number;
}

export interface ContractAuditMember {
  readonly memberId: string;
  readonly status: "on_track" | "grace_used" | "at_risk";
  readonly metMilestones: readonly string[];
  readonly missedMilestones: readonly string[];
  readonly totalDeficitMinutes: number;
}

export interface ContractAuditReport {
  readonly contractId: string;
  readonly asOfDayIndex: number;
  readonly members: readonly ContractAuditMember[];
  readonly groupCompletionRate: number;
}

/**
 * Append-only reciprocal tutoring credit ledger.
 */
export class TutoringLedger {
  private readonly entries: TutoringEntry[] = [];
  private readonly seenIds = new Set<string>();

  record(entry: TutoringEntry): void {
    if (entry.tutorId === entry.learnerId) {
      throw new Error("Tutor and learner must be distinct members");
    }
    if (!Number.isFinite(entry.minutes) || entry.minutes <= 0) {
      throw new Error("Tutoring minutes must be positive");
    }
    if (this.seenIds.has(entry.entryId)) {
      throw new Error(`Duplicate ledger entryId: ${entry.entryId}`);
    }
    this.seenIds.add(entry.entryId);
    this.entries.push({ ...entry });
  }

  verify(entryId: string): boolean {
    const idx = this.entries.findIndex((e) => e.entryId === entryId);
    if (idx === -1) return false;
    this.entries[idx] = { ...this.entries[idx]!, verified: true };
    return true;
  }

  getEntries(): readonly TutoringEntry[] {
    return [...this.entries];
  }

  computeBalances(): readonly LedgerBalance[] {
    const map = new Map<
      string,
      { given: number; received: number; pending: number }
    >();
    const ensure = (id: string) => {
      let row = map.get(id);
      if (!row) {
        row = { given: 0, received: 0, pending: 0 };
        map.set(id, row);
      }
      return row;
    };

    for (const e of this.entries) {
      const tutor = ensure(e.tutorId);
      const learner = ensure(e.learnerId);
      if (e.verified) {
        tutor.given += e.minutes;
        learner.received += e.minutes;
      } else {
        tutor.pending += e.minutes;
      }
    }

    return [...map.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([memberId, r]) => ({
        memberId,
        minutesGiven: r.given,
        minutesReceived: r.received,
        netMinutes: r.given - r.received,
        pendingMinutes: r.pending,
      }));
  }

  /**
   * Suggest minimal bilateral settlement transfers so everyone approaches zero net balance.
   */
  suggestReciprocalPairs(): readonly {
    readonly fromTutorId: string;
    readonly toLearnerId: string;
    readonly suggestedMinutes: number;
  }[] {
    const balances = this.computeBalances();
    const debtors = balances
      .filter((b) => b.netMinutes < 0)
      .map((b) => ({ id: b.memberId, owe: -b.netMinutes }))
      .sort((a, b) => b.owe - a.owe);
    const creditors = balances
      .filter((b) => b.netMinutes > 0)
      .map((b) => ({ id: b.memberId, due: b.netMinutes }))
      .sort((a, b) => b.due - a.due);

    const suggestions: {
      fromTutorId: string;
      toLearnerId: string;
      suggestedMinutes: number;
    }[] = [];

    let di = 0;
    let ci = 0;
    while (di < debtors.length && ci < creditors.length) {
      const d = debtors[di]!;
      const c = creditors[ci]!;
      const amount = Math.min(d.owe, c.due);
      if (amount > 0) {
        suggestions.push({
          fromTutorId: d.id,
          toLearnerId: c.id,
          suggestedMinutes: amount,
        });
      }
      d.owe -= amount;
      c.due -= amount;
      if (d.owe <= 0) di++;
      if (c.due <= 0) ci++;
    }
    return suggestions;
  }
}

/**
 * Evaluate a group accountability contract against member check-ins and
 * completed milestone minutes.
 */
export function auditAccountabilityContract(
  contract: AccountabilityContract,
  progressList: readonly MemberProgress[],
  asOfDayIndex: number,
): ContractAuditReport {
  const progressByMember = new Map(progressList.map((p) => [p.memberId, p]));
  const dueMilestones = contract.milestones.filter(
    (m) => m.dueDayIndex <= asOfDayIndex,
  );

  const members: ContractAuditMember[] = [];
  let totalChecks = 0;
  let metChecks = 0;

  for (const memberId of contract.memberIds) {
    const progress = progressByMember.get(memberId);
    const metMilestones: string[] = [];
    const missedMilestones: string[] = [];
    let totalDeficitMinutes = 0;
    let usedGrace = false;

    for (const ms of dueMilestones) {
      totalChecks++;
      const done = progress?.completedMinutesByMilestone[ms.id] ?? 0;
      const deficit = Math.max(0, ms.targetMinutes - done);
      const checkIns = (progress?.checkInDays ?? []).filter(
        (d) => d <= ms.dueDayIndex,
      ).length;
      const checkInOk = checkIns >= contract.minCheckInsPerMilestone;

      if (deficit === 0 && checkInOk) {
        metMilestones.push(ms.id);
        metChecks++;
      } else if (deficit <= contract.graceMinutes && checkInOk) {
        metMilestones.push(ms.id);
        metChecks++;
        usedGrace = true;
        totalDeficitMinutes += deficit;
      } else {
        missedMilestones.push(ms.id);
        totalDeficitMinutes += deficit;
      }
    }

    let status: ContractAuditMember["status"] = "on_track";
    if (missedMilestones.length > 0) status = "at_risk";
    else if (usedGrace) status = "grace_used";

    members.push({
      memberId,
      status,
      metMilestones,
      missedMilestones,
      totalDeficitMinutes,
    });
  }

  return {
    contractId: contract.contractId,
    asOfDayIndex,
    members,
    groupCompletionRate:
      totalChecks === 0 ? 1 : Math.round((metChecks / totalChecks) * 10000) / 10000,
  };
}
