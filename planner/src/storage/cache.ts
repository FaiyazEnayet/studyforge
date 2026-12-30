/**
 * Deterministic LRU cache with optional per-entry TTL expiration and hit/miss
 * telemetry.
 */

export interface CacheStats {
  readonly size: number;
  readonly maxSize: number;
  readonly hits: number;
  readonly misses: number;
  readonly evictions: number;
  readonly hitRate: number;
}

interface CacheEntry<V> {
  readonly value: V;
  readonly expiresAtMs: number | null;
}

/**
 * Bounded Least-Recently-Used cache with explicit injectable clock for
 * deterministic testing.
 */
export class LruCache<K, V> {
  private readonly maxSize: number;
  private readonly defaultTtlMs: number | null;
  private readonly clockFn: () => number;
  private readonly map = new Map<K, CacheEntry<V>>();
  private hits = 0;
  private misses = 0;
  private evictions = 0;

  constructor(options: {
    readonly maxSize: number;
    readonly defaultTtlMs?: number | null;
    readonly nowFn?: () => number;
  }) {
    this.maxSize = Math.max(1, Math.floor(options.maxSize));
    this.defaultTtlMs = options.defaultTtlMs ?? null;
    this.clockFn = options.nowFn ?? (() => Date.now());
  }

  get(key: K): V | undefined {
    const entry = this.map.get(key);
    if (!entry) {
      this.misses += 1;
      return undefined;
    }
    if (entry.expiresAtMs !== null && this.clockFn() >= entry.expiresAtMs) {
      this.map.delete(key);
      this.misses += 1;
      return undefined;
    }
    this.map.delete(key);
    this.map.set(key, entry);
    this.hits += 1;
    return entry.value;
  }

  set(key: K, value: V, ttlMs?: number | null): void {
    const effectiveTtl = ttlMs !== undefined ? ttlMs : this.defaultTtlMs;
    const expiresAtMs = effectiveTtl !== null ? this.clockFn() + Math.max(0, effectiveTtl) : null;

    if (this.map.has(key)) {
      this.map.delete(key);
    } else if (this.map.size >= this.maxSize) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey !== undefined) {
        this.map.delete(oldestKey);
        this.evictions += 1;
      }
    }
    this.map.set(key, { value, expiresAtMs });
  }

  delete(key: K): boolean {
    return this.map.delete(key);
  }

  clear(): void {
    this.map.clear();
  }

  pruneExpired(): number {
    const now = this.clockFn();
    let removed = 0;
    for (const [k, v] of this.map.entries()) {
      if (v.expiresAtMs !== null && now >= v.expiresAtMs) {
        this.map.delete(k);
        removed += 1;
      }
    }
    return removed;
  }

  stats(): CacheStats {
    const total = this.hits + this.misses;
    return {
      size: this.map.size,
      maxSize: this.maxSize,
      hits: this.hits,
      misses: this.misses,
      evictions: this.evictions,
      hitRate: total > 0 ? Math.round((this.hits / total) * 10000) / 10000 : 0,
    };
  }
}
