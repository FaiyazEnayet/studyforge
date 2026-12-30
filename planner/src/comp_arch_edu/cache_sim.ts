/**
 * Set-associative CPU cache simulator:
 * - Configurable size, block size, associativity (direct-mapped, N-way, fully associative)
 * - Replacement policies: LRU, LFU, FIFO
 * - Write policies: write-back (with dirty evictions) and write-through
 * - Miss classification (compulsory vs conflict/capacity) and AMAT calculation
 */

export type CacheReplacement = "lru" | "lfu" | "fifo";
export type CacheWritePolicy = "write-back" | "write-through";

export interface CacheConfig {
  readonly cacheSizeBytes: number;
  readonly blockSizeBytes: number;
  readonly associativity: number;
  readonly replacement?: CacheReplacement;
  readonly writePolicy?: CacheWritePolicy;
  readonly hitLatencyCycles?: number;
  readonly missPenaltyCycles?: number;
}

export interface MemoryAccess {
  readonly address: number;
  readonly isWrite?: boolean;
}

export interface CpuCacheStats {
  readonly sets: number;
  readonly associativity: number;
  readonly blockSizeBytes: number;
  readonly accesses: number;
  readonly hits: number;
  readonly misses: number;
  readonly compulsoryMisses: number;
  readonly conflictCapacityMisses: number;
  readonly evictions: number;
  readonly dirtyWritebacks: number;
  readonly memoryWrites: number;
  readonly hitRate: number;
  readonly missRate: number;
  readonly amatCycles: number;
}

interface CacheLine {
  valid: boolean;
  tag: number;
  dirty: boolean;
  insertedAt: number;
  lastUsedAt: number;
  useCount: number;
}

function isPowerOfTwo(x: number): boolean {
  return x > 0 && (x & (x - 1)) === 0;
}

/**
 * Simulates a single-level set-associative cache over an address trace.
 */
export class CacheSimulator {
  private readonly sets: CacheLine[][];
  private readonly numSets: number;
  private readonly offsetBits: number;
  private readonly indexBits: number;
  private readonly replacement: CacheReplacement;
  private readonly writePolicy: CacheWritePolicy;
  private readonly hitLatency: number;
  private readonly missPenalty: number;
  private readonly seenBlocks = new Set<number>();

  private clock = 0;
  private hits = 0;
  private misses = 0;
  private compulsoryMisses = 0;
  private conflictCapacityMisses = 0;
  private evictions = 0;
  private dirtyWritebacks = 0;
  private memoryWrites = 0;

  constructor(private readonly config: CacheConfig) {
    const { cacheSizeBytes, blockSizeBytes, associativity } = config;
    if (!isPowerOfTwo(blockSizeBytes) || !isPowerOfTwo(cacheSizeBytes) || associativity < 1) {
      throw new RangeError("Cache size and block size must be powers of 2; associativity >= 1.");
    }
    const totalLines = cacheSizeBytes / blockSizeBytes;
    if (totalLines % associativity !== 0) {
      throw new RangeError("Total cache lines must be divisible by associativity.");
    }
    this.numSets = totalLines / associativity;
    if (!isPowerOfTwo(this.numSets)) {
      throw new RangeError("Number of sets must be a power of 2.");
    }
    this.offsetBits = Math.log2(blockSizeBytes);
    this.indexBits = Math.log2(this.numSets);
    this.replacement = config.replacement ?? "lru";
    this.writePolicy = config.writePolicy ?? "write-back";
    this.hitLatency = config.hitLatencyCycles ?? 1;
    this.missPenalty = config.missPenaltyCycles ?? 50;

    this.sets = Array.from({ length: this.numSets }, () =>
      Array.from({ length: associativity }, () => ({
        valid: false,
        tag: 0,
        dirty: false,
        insertedAt: 0,
        lastUsedAt: 0,
        useCount: 0,
      })),
    );
  }

  private decode(address: number): { blockAddr: number; setIndex: number; tag: number } {
    const blockAddr = Math.floor(address / this.config.blockSizeBytes);
    const setIndex = blockAddr & (this.numSets - 1);
    const tag = Math.floor(blockAddr / this.numSets);
    return { blockAddr, setIndex, tag };
  }

  private pickVictimIndex(lines: CacheLine[]): number {
    for (let i = 0; i < lines.length; i++) {
      if (!lines[i]!.valid) return i;
    }
    let victim = 0;
    for (let i = 1; i < lines.length; i++) {
      const cand = lines[i]!;
      const best = lines[victim]!;
      if (this.replacement === "lru") {
        if (cand.lastUsedAt < best.lastUsedAt) victim = i;
      } else if (this.replacement === "fifo") {
        if (cand.insertedAt < best.insertedAt) victim = i;
      } else {
        // LFU with LRU tie-break
        if (cand.useCount < best.useCount || (cand.useCount === best.useCount && cand.lastUsedAt < best.lastUsedAt)) {
          victim = i;
        }
      }
    }
    return victim;
  }

  access(address: number, isWrite = false): boolean {
    this.clock++;
    const { blockAddr, setIndex, tag } = this.decode(address);
    const lines = this.sets[setIndex]!;

    for (const line of lines) {
      if (line.valid && line.tag === tag) {
        this.hits++;
        line.lastUsedAt = this.clock;
        line.useCount++;
        if (isWrite) {
          if (this.writePolicy === "write-back") {
            line.dirty = true;
          } else {
            this.memoryWrites++;
          }
        }
        return true;
      }
    }

    // Miss
    this.misses++;
    if (!this.seenBlocks.has(blockAddr)) {
      this.seenBlocks.add(blockAddr);
      this.compulsoryMisses++;
    } else {
      this.conflictCapacityMisses++;
    }

    const victimIdx = this.pickVictimIndex(lines);
    const victim = lines[victimIdx]!;
    if (victim.valid) {
      this.evictions++;
      if (victim.dirty && this.writePolicy === "write-back") {
        this.dirtyWritebacks++;
        this.memoryWrites++;
      }
    }

    victim.valid = true;
    victim.tag = tag;
    victim.insertedAt = this.clock;
    victim.lastUsedAt = this.clock;
    victim.useCount = 1;
    if (isWrite) {
      if (this.writePolicy === "write-back") {
        victim.dirty = true;
      } else {
        victim.dirty = false;
        this.memoryWrites++;
      }
    } else {
      victim.dirty = false;
    }
    return false;
  }

  runTrace(trace: readonly MemoryAccess[]): CpuCacheStats {
    for (const acc of trace) {
      this.access(acc.address, acc.isWrite ?? false);
    }
    return this.getStats();
  }

  getAddressBitBreakdown(addressBits = 32): { tagBits: number; indexBits: number; offsetBits: number } {
    return {
      tagBits: addressBits - this.indexBits - this.offsetBits,
      indexBits: this.indexBits,
      offsetBits: this.offsetBits,
    };
  }

  getStats(): CpuCacheStats {
    const accesses = this.hits + this.misses;
    const hitRate = accesses > 0 ? this.hits / accesses : 0;
    const missRate = accesses > 0 ? this.misses / accesses : 0;
    const amatCycles = this.hitLatency + missRate * this.missPenalty;
    return {
      sets: this.numSets,
      associativity: this.config.associativity,
      blockSizeBytes: this.config.blockSizeBytes,
      accesses,
      hits: this.hits,
      misses: this.misses,
      compulsoryMisses: this.compulsoryMisses,
      conflictCapacityMisses: this.conflictCapacityMisses,
      evictions: this.evictions,
      dirtyWritebacks: this.dirtyWritebacks,
      memoryWrites: this.memoryWrites,
      hitRate,
      missRate,
      amatCycles,
    };
  }
}

/**
 * Computes effective AMAT for a 2-level cache hierarchy.
 */
export function computeMultiLevelAmat(
  l1HitTime: number,
  l1MissRate: number,
  l2HitTime: number,
  l2MissRate: number,
  memoryPenalty: number,
): number {
  return l1HitTime + l1MissRate * (l2HitTime + l2MissRate * memoryPenalty);
}
