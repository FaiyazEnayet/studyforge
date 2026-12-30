/**
 * Typed domain event bus with wildcard subscriptions, ring-buffer replay, and
 * isolated handler failure tracking.
 */

export interface DomainEvent<TPayload = unknown> {
  readonly type: string;
  readonly payload: TPayload;
  readonly timestampMs: number;
}

export type EventHandler<TPayload = unknown> = (event: DomainEvent<TPayload>) => void;

export class PlannerEventBus {
  private readonly handlers = new Map<string, Set<EventHandler<unknown>>>();
  private readonly history: DomainEvent<unknown>[] = [];
  private readonly maxHistory: number;
  private readonly errors: Array<{ readonly eventType: string; readonly message: string }> = [];

  constructor(maxHistory = 100) {
    this.maxHistory = Math.max(0, Math.floor(maxHistory));
  }

  on<TPayload = unknown>(eventType: string, handler: EventHandler<TPayload>): () => void {
    const set = this.handlers.get(eventType) ?? new Set<EventHandler<unknown>>();
    const wrapped = handler as EventHandler<unknown>;
    set.add(wrapped);
    this.handlers.set(eventType, set);
    return () => {
      set.delete(wrapped);
    };
  }

  emit<TPayload = unknown>(type: string, payload: TPayload, timestampMs = Date.now()): void {
    const event: DomainEvent<TPayload> = { type, payload, timestampMs };
    if (this.maxHistory > 0) {
      this.history.push(event);
      while (this.history.length > this.maxHistory) {
        this.history.shift();
      }
    }

    const targets = [
      ...(this.handlers.get(type) ?? []),
      ...(this.handlers.get("*") ?? []),
    ];
    for (const fn of targets) {
      try {
        fn(event);
      } catch (err) {
        this.errors.push({
          eventType: type,
          message: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  getHistory(filterType?: string): readonly DomainEvent<unknown>[] {
    if (!filterType) return [...this.history];
    return this.history.filter((e) => e.type === filterType);
  }

  getErrors(): readonly { readonly eventType: string; readonly message: string }[] {
    return [...this.errors];
  }

  clear(): void {
    this.handlers.clear();
    this.history.length = 0;
    this.errors.length = 0;
  }
}
