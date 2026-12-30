/**
 * Retry/backoff escalation rules and immutable escalation audit log.
 */

export interface EscalationStep {
  readonly attempt: number;
  readonly delayMs: number;
  readonly channel: "in_app" | "push" | "email" | "sms";
}

export interface EscalationAuditEntry {
  readonly notificationId: string;
  readonly attempt: number;
  readonly channel: EscalationStep["channel"];
  readonly status: "sent" | "acknowledged" | "failed";
  readonly timestampMs: number;
  readonly note?: string;
}

const DEFAULT_CHANNELS: readonly EscalationStep["channel"][] = [
  "in_app",
  "push",
  "email",
  "sms",
];

/**
 * Compute an exponential-backoff escalation ladder capped at `maxAttempts`.
 */
export function buildEscalationLadder(
  baseDelayMs = 60_000,
  maxAttempts = 4,
  channels: readonly EscalationStep["channel"][] = DEFAULT_CHANNELS,
): readonly EscalationStep[] {
  const steps: EscalationStep[] = [];
  for (let i = 0; i < Math.max(1, maxAttempts); i++) {
    steps.push({
      attempt: i + 1,
      delayMs: i === 0 ? 0 : Math.round(baseDelayMs * Math.pow(2, i - 1)),
      channel: channels[Math.min(i, channels.length - 1)]!,
    });
  }
  return steps;
}

/**
 * Append-only audit log for delivery and escalation events.
 */
export class EscalationAuditLog {
  private readonly entries: EscalationAuditEntry[] = [];

  record(entry: EscalationAuditEntry): void {
    this.entries.push({ ...entry });
  }

  getByNotification(notificationId: string): readonly EscalationAuditEntry[] {
    return this.entries.filter((e) => e.notificationId === notificationId);
  }

  wasAcknowledged(notificationId: string): boolean {
    return this.entries.some(
      (e) => e.notificationId === notificationId && e.status === "acknowledged",
    );
  }

  getAll(): readonly EscalationAuditEntry[] {
    return [...this.entries];
  }
}
