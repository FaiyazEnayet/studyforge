/**
 * LSM-Tree storage engine simulator: sorted memtable, immutable flushed
 * SSTables with min/max key fences and per-table Bloom filters, and leveled
 * merge compaction with tombstone cleanup.
 */

import { fnv1a32 } from "../core/crypto.js";

const TOMBSTONE = "__TOMBSTONE__";

export interface SstEntry {
  readonly key: string;
  readonly value: string;
  readonly seq: number;
}

export interface SsTable {
  readonly id: number;
  readonly level: number;
  readonly minKey: string;
  readonly maxKey: string;
  readonly entries: readonly SstEntry[];
  readonly bloomBits: Uint8Array;
  readonly bloomHashes: number;
}

export interface LsmStats {
  readonly memtableSize: number;
  readonly sstableCount: number;
  readonly levelCounts: Readonly<Record<number, number>>;
  readonly bloomSkips: number;
  readonly sstableProbes: number;
  readonly compactions: number;
  readonly bytesWritten: number;
}

function makeBloom(keys: readonly string[], bitCount = 128, hashes = 3): Uint8Array {
  const bits = new Uint8Array(bitCount);
  for (const key of keys) {
    for (let h = 0; h < hashes; h++) {
      const digest = parseInt(fnv1a32(`${h}:${key}`), 16) >>> 0;
      bits[digest % bitCount] = 1;
    }
  }
  return bits;
}

function checkBloom(bits: Uint8Array, hashes: number, key: string): boolean {
  const m = bits.length;
  for (let h = 0; h < hashes; h++) {
    const digest = parseInt(fnv1a32(`${h}:${key}`), 16) >>> 0;
    if (bits[digest % m] === 0) return false;
  }
  return true;
}

export class LsmTreeEngine {
  private readonly memtableLimit: number;
  private readonly level0Threshold: number;
  private readonly memtable = new Map<string, SstEntry>();
  private readonly levels = new Map<number, SsTable[]>();
  private seq = 1;
  private nextTableId = 1;

  private bloomSkips = 0;
  private sstableProbes = 0;
  private compactions = 0;
  private bytesWritten = 0;

  constructor(memtableLimit = 6, level0Threshold = 3) {
    this.memtableLimit = memtableLimit;
    this.level0Threshold = level0Threshold;
  }

  public put(key: string, value: string): void {
    const entry: SstEntry = { key, value, seq: this.seq++ };
    this.memtable.set(key, entry);
    this.bytesWritten += key.length + value.length;
    if (this.memtable.size >= this.memtableLimit) {
      this.flush();
    }
  }

  public delete(key: string): void {
    this.memtable.set(key, { key, value: TOMBSTONE, seq: this.seq++ });
    this.bytesWritten += key.length;
    if (this.memtable.size >= this.memtableLimit) {
      this.flush();
    }
  }

  public flush(): SsTable | null {
    if (this.memtable.size === 0) return null;
    const entries = Array.from(this.memtable.values()).sort((a, b) => a.key.localeCompare(b.key));
    this.memtable.clear();
    const table = this.buildSstable(entries, 0);
    const l0 = this.levels.get(0) ?? [];
    l0.push(table);
    this.levels.set(0, l0);

    if (l0.length >= this.level0Threshold) {
      this.compactLevel(0);
    }
    return table;
  }

  private buildSstable(entries: readonly SstEntry[], level: number): SsTable {
    const keys = entries.map((e) => e.key);
    const bloomBits = makeBloom(keys, Math.max(64, entries.length * 16), 3);
    return {
      id: this.nextTableId++,
      level,
      minKey: keys[0] ?? "",
      maxKey: keys[keys.length - 1] ?? "",
      entries,
      bloomBits,
      bloomHashes: 3,
    };
  }

  /**
   * Compact all SSTables at level L with overlapping tables at level L+1.
   */
  public compactLevel(level: number): void {
    const source = this.levels.get(level) ?? [];
    if (source.length === 0) return;

    const target = this.levels.get(level + 1) ?? [];
    const merged = new Map<string, SstEntry>();

    for (const sst of [...target, ...source]) {
      for (const entry of sst.entries) {
        const prev = merged.get(entry.key);
        if (!prev || entry.seq > prev.seq) {
          merged.set(entry.key, entry);
        }
      }
    }

    const sorted = Array.from(merged.values())
      .filter((e) => e.value !== TOMBSTONE)
      .sort((a, b) => a.key.localeCompare(b.key));

    this.levels.set(level, []);
    if (sorted.length > 0) {
      const nextTable = this.buildSstable(sorted, level + 1);
      this.levels.set(level + 1, [nextTable]);
      for (const e of sorted) this.bytesWritten += e.key.length + e.value.length;
    } else {
      this.levels.set(level + 1, []);
    }
    this.compactions++;
  }

  public get(key: string): string | undefined {
    const mem = this.memtable.get(key);
    if (mem) {
      return mem.value === TOMBSTONE ? undefined : mem.value;
    }

    const levelNums = Array.from(this.levels.keys()).sort((a, b) => a - b);
    for (const lvl of levelNums) {
      const tables = this.levels.get(lvl) ?? [];
      // Search newest flushed SSTable first at each level.
      for (let i = tables.length - 1; i >= 0; i--) {
        const sst = tables[i]!;
        if (key < sst.minKey || key > sst.maxKey) continue;
        if (!checkBloom(sst.bloomBits, sst.bloomHashes, key)) {
          this.bloomSkips++;
          continue;
        }
        this.sstableProbes++;
        let lo = 0;
        let hi = sst.entries.length - 1;
        while (lo <= hi) {
          const mid = (lo + hi) >> 1;
          const entry = sst.entries[mid]!;
          if (entry.key === key) {
            return entry.value === TOMBSTONE ? undefined : entry.value;
          }
          if (entry.key < key) lo = mid + 1;
          else hi = mid - 1;
        }
      }
    }
    return undefined;
  }

  public scanRange(startKey: string, endKey: string): Array<{ key: string; value: string }> {
    const latest = new Map<string, SstEntry>();
    for (const tables of this.levels.values()) {
      for (const sst of tables) {
        for (const entry of sst.entries) {
          if (entry.key >= startKey && entry.key <= endKey) {
            const prev = latest.get(entry.key);
            if (!prev || entry.seq > prev.seq) latest.set(entry.key, entry);
          }
        }
      }
    }
    for (const entry of this.memtable.values()) {
      if (entry.key >= startKey && entry.key <= endKey) {
        const prev = latest.get(entry.key);
        if (!prev || entry.seq > prev.seq) latest.set(entry.key, entry);
      }
    }
    return Array.from(latest.values())
      .filter((e) => e.value !== TOMBSTONE)
      .sort((a, b) => a.key.localeCompare(b.key))
      .map((e) => ({ key: e.key, value: e.value }));
  }

  public getStats(): LsmStats {
    const levelCounts: Record<number, number> = {};
    let sstableCount = 0;
    for (const [lvl, tables] of this.levels.entries()) {
      levelCounts[lvl] = tables.length;
      sstableCount += tables.length;
    }
    return {
      memtableSize: this.memtable.size,
      sstableCount,
      levelCounts,
      bloomSkips: this.bloomSkips,
      sstableProbes: this.sstableProbes,
      compactions: this.compactions,
      bytesWritten: this.bytesWritten,
    };
  }
}
