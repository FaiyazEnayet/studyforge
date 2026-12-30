/**
 * In-memory transactional KV/document store with atomic commit/rollback,
 * optional TTL expiration, and namespace isolation.
 */

export interface StoredRecord<T = unknown> {
  readonly key: string;
  readonly value: T;
  readonly version: number;
  readonly expiresAtMs?: number;
}

export class TransactionalKvStore<T = unknown> {
  private readonly data = new Map<string, StoredRecord<T>>();

  get(namespace: string, key: string, nowMs = Date.now()): T | undefined {
    const full = `${namespace}\0${key}`;
    const rec = this.data.get(full);
    if (!rec) return undefined;
    if (rec.expiresAtMs !== undefined && rec.expiresAtMs <= nowMs) {
      this.data.delete(full);
      return undefined;
    }
    return rec.value;
  }

  put(
    namespace: string,
    key: string,
    value: T,
    options?: { readonly ttlMs?: number; readonly nowMs?: number },
  ): StoredRecord<T> {
    const now = options?.nowMs ?? Date.now();
    const full = `${namespace}\0${key}`;
    const prev = this.data.get(full);
    const rec: StoredRecord<T> = {
      key,
      value,
      version: (prev?.version ?? 0) + 1,
      ...(options?.ttlMs !== undefined ? { expiresAtMs: now + Math.max(0, options.ttlMs) } : {}),
    };
    this.data.set(full, rec);
    return rec;
  }

  delete(namespace: string, key: string): boolean {
    return this.data.delete(`${namespace}\0${key}`);
  }

  listNamespace(namespace: string, nowMs = Date.now()): readonly StoredRecord<T>[] {
    const prefix = `${namespace}\0`;
    const out: StoredRecord<T>[] = [];
    for (const [full, rec] of this.data.entries()) {
      if (!full.startsWith(prefix)) continue;
      if (rec.expiresAtMs !== undefined && rec.expiresAtMs <= nowMs) {
        this.data.delete(full);
        continue;
      }
      out.push(rec);
    }
    return out.sort((a, b) => a.key.localeCompare(b.key));
  }

  /**
   * Execute a callback inside an atomic transaction. If it throws, all writes
   * are rolled back cleanly.
   */
  runTransaction<R>(fn: (tx: TransactionalKvStore<T>) => R): R {
    const snapshot = new Map<string, StoredRecord<T>>(this.data);
    try {
      return fn(this);
    } catch (err) {
      this.data.clear();
      for (const [k, v] of snapshot.entries()) this.data.set(k, v);
      throw err;
    }
  }

  size(): number {
    return this.data.size;
  }
}
