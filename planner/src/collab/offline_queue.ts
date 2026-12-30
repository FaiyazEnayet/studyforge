/**
 * Persistent offline mutation queue with exponential backoff, deduplication,
 * and dead-letter handling for client-server schedule synchronization.
 */

export type QueueStatus = "pending" | "in_flight" | "failed" | "dead_letter";

export interface QueuedMutation<TPayload = unknown> {
  readonly id: string;
  readonly entityType: "block" | "deck" | "card" | "review";
  readonly entityId: string;
  readonly operation: "upsert" | "delete";
  readonly payload: TPayload;
  readonly createdAtMs: number;
  readonly attempts: number;
  readonly nextAttemptMs: number;
  readonly status: QueueStatus;
  readonly lastError?: string;
}

export interface OfflineQueueOptions {
  readonly maxAttempts?: number;
  readonly baseBackoffMs?: number;
  readonly maxBackoffMs?: number;
}

/**
 * Deterministic immutable offline mutation queue manager.
 */
export class OfflineMutationQueue<TPayload = unknown> {
  private readonly maxAttempts: number;
  private readonly baseBackoffMs: number;
  private readonly maxBackoffMs: number;
  private items: QueuedMutation<TPayload>[] = [];

  constructor(options?: OfflineQueueOptions) {
    this.maxAttempts = Math.max(1, options?.maxAttempts ?? 5);
    this.baseBackoffMs = Math.max(100, options?.baseBackoffMs ?? 1000);
    this.maxBackoffMs = Math.max(this.baseBackoffMs, options?.maxBackoffMs ?? 60000);
  }

  /**
   * Enqueue a mutation, coalescing with any existing pending mutation for the
   * same entity so only the latest state is transmitted.
   */
  enqueue(
    id: string,
    entityType: QueuedMutation<TPayload>["entityType"],
    entityId: string,
    operation: QueuedMutation<TPayload>["operation"],
    payload: TPayload,
    nowMs: number,
  ): QueuedMutation<TPayload> {
    this.items = this.items.filter(
      (item) =>
        !(
          item.status === "pending" &&
          item.entityType === entityType &&
          item.entityId === entityId
        ),
    );
    const entry: QueuedMutation<TPayload> = {
      id,
      entityType,
      entityId,
      operation,
      payload,
      createdAtMs: nowMs,
      attempts: 0,
      nextAttemptMs: nowMs,
      status: "pending",
    };
    this.items.push(entry);
    return entry;
  }

  /**
   * Return all mutations eligible for dispatch at `nowMs`.
   */
  drainReady(nowMs: number, limit = 25): QueuedMutation<TPayload>[] {
    const ready: QueuedMutation<TPayload>[] = [];
    for (let i = 0; i < this.items.length && ready.length < limit; i += 1) {
      const item = this.items[i]!;
      if (
        (item.status === "pending" || item.status === "failed") &&
        item.nextAttemptMs <= nowMs
      ) {
        const updated: QueuedMutation<TPayload> = {
          ...item,
          status: "in_flight",
          attempts: item.attempts + 1,
        };
        this.items[i] = updated;
        ready.push(updated);
      }
    }
    return ready;
  }

  /**
   * Mark a dispatched mutation as successfully synced and remove it.
   */
  acknowledge(id: string): boolean {
    const before = this.items.length;
    this.items = this.items.filter((i) => i.id !== id);
    return this.items.length < before;
  }

  /**
   * Record a failed dispatch attempt, scheduling exponential backoff or moving
   * the item to dead-letter after `maxAttempts`.
   */
  recordFailure(id: string, errorMessage: string, nowMs: number): QueuedMutation<TPayload> | null {
    const idx = this.items.findIndex((i) => i.id === id);
    if (idx === -1) return null;
    const item = this.items[idx]!;
    if (item.attempts >= this.maxAttempts) {
      const dead: QueuedMutation<TPayload> = {
        ...item,
        status: "dead_letter",
        lastError: errorMessage,
      };
      this.items[idx] = dead;
      return dead;
    }
    const delay = Math.min(this.maxBackoffMs, this.baseBackoffMs * Math.pow(2, item.attempts - 1));
    const retried: QueuedMutation<TPayload> = {
      ...item,
      status: "failed",
      nextAttemptMs: nowMs + delay,
      lastError: errorMessage,
    };
    this.items[idx] = retried;
    return retried;
  }

  snapshot(): readonly QueuedMutation<TPayload>[] {
    return [...this.items];
  }

  pendingCount(): number {
    return this.items.filter((i) => i.status !== "dead_letter").length;
  }

  deadLetterItems(): QueuedMutation<TPayload>[] {
    return this.items.filter((i) => i.status === "dead_letter");
  }
}
