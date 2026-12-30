/**
 * MVCC snapshot isolation manager supporting repeatable-read snapshots,
 * write-write conflict detection, version compaction, and JSON export.
 */

export interface MvccVersion<T = unknown> {
  readonly commitTs: number;
  readonly value: T | null; // null represents tombstone deletion
}

export class MvccStore<T = unknown> {
  private readonly versions = new Map<string, MvccVersion<T>[]>();
  private clock = 0;

  beginSnapshot(): number {
    return this.clock;
  }

  read(key: string, snapshotTs: number): T | undefined {
    const chain = this.versions.get(key);
    if (!chain) return undefined;
    for (let i = chain.length - 1; i >= 0; i--) {
      const v = chain[i]!;
      if (v.commitTs <= snapshotTs) {
        return v.value === null ? undefined : v.value;
      }
    }
    return undefined;
  }

  write(
    key: string,
    value: T | null,
    expectedSnapshotTs?: number,
  ): { readonly committed: boolean; readonly commitTs: number; readonly conflict: boolean } {
    const chain = this.versions.get(key) ?? [];
    const latestTs = chain.length > 0 ? chain[chain.length - 1]!.commitTs : 0;
    if (expectedSnapshotTs !== undefined && latestTs > expectedSnapshotTs) {
      return { committed: false, commitTs: latestTs, conflict: true };
    }
    this.clock += 1;
    chain.push({ commitTs: this.clock, value });
    this.versions.set(key, chain);
    return { committed: true, commitTs: this.clock, conflict: false };
  }

  /**
   * Garbage-collect versions strictly superseded before `watermarkTs`.
   */
  compact(watermarkTs: number): number {
    let removed = 0;
    for (const [key, chain] of this.versions.entries()) {
      if (chain.length <= 1) continue;
      let keepFrom = 0;
      for (let i = chain.length - 1; i >= 0; i--) {
        if (chain[i]!.commitTs <= watermarkTs) {
          keepFrom = i;
          break;
        }
      }
      if (keepFrom > 0) {
        removed += keepFrom;
        this.versions.set(key, chain.slice(keepFrom));
      }
    }
    return removed;
  }

  exportSnapshotJson(snapshotTs: number): string {
    const obj: Record<string, T> = {};
    for (const key of this.versions.keys()) {
      const val = this.read(key, snapshotTs);
      if (val !== undefined) obj[key] = val;
    }
    return JSON.stringify(obj);
  }
}
