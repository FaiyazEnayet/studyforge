/**
 * ARIA live-region announcer queue supporting polite/assertive priorities,
 * deduplication, and cooldown throttling.
 */

export interface LiveAnnouncement {
  readonly id: string;
  readonly message: string;
  readonly politeness: "polite" | "assertive";
  readonly timestampMs: number;
}

export class LiveRegionAnnouncer {
  private readonly queue: LiveAnnouncement[] = [];
  private lastMessageByKey = new Map<string, number>();
  private seq = 0;

  constructor(private readonly dedupeWindowMs = 2000) {}

  announce(
    message: string,
    politeness: "polite" | "assertive" = "polite",
    nowMs = Date.now(),
  ): LiveAnnouncement | null {
    const clean = message.trim();
    if (!clean) return null;

    const key = `${politeness}:${clean.toLowerCase()}`;
    const last = this.lastMessageByKey.get(key);
    if (last !== undefined && nowMs - last < this.dedupeWindowMs) {
      return null;
    }

    this.lastMessageByKey.set(key, nowMs);
    this.seq += 1;
    const item: LiveAnnouncement = {
      id: `aria_${this.seq}`,
      message: clean,
      politeness,
      timestampMs: nowMs,
    };
    if (politeness === "assertive") {
      this.queue.unshift(item);
    } else {
      this.queue.push(item);
    }
    return item;
  }

  flushNext(): LiveAnnouncement | null {
    return this.queue.shift() ?? null;
  }

  pendingCount(): number {
    return this.queue.length;
  }

  clear(): void {
    this.queue.length = 0;
  }
}
