/**
 * Database buffer pool manager supporting LRU, Clock (second-chance), and 2Q
 * eviction policies, page pin counts, dirty flags, and hit-ratio telemetry.
 */

export type EvictionPolicy = "lru" | "clock" | "two-q";

export interface BufferPoolStats {
  readonly capacity: number;
  readonly policy: EvictionPolicy;
  readonly fetches: number;
  readonly hits: number;
  readonly misses: number;
  readonly hitRate: number;
  readonly evictions: number;
  readonly dirtyFlushes: number;
  readonly pinnedFrames: number;
  readonly residentPages: number;
}

interface Frame {
  pageId: number | null;
  pinCount: number;
  dirty: boolean;
  refBit: boolean;
  lastAccessTick: number;
  queueTag: "a1" | "am";
}

/**
 * Simulates a fixed-capacity buffer pool managing page frames.
 */
export class BufferPoolManager {
  private readonly frames: Frame[];
  private readonly pageTable = new Map<number, number>();
  private readonly a1Queue: number[] = []; // FIFO cold queue for 2Q
  private readonly amList: number[] = [];  // LRU hot queue for 2Q
  private clockHand = 0;
  private tick = 0;
  private fetches = 0;
  private hits = 0;
  private misses = 0;
  private evictions = 0;
  private dirtyFlushes = 0;

  constructor(
    readonly capacity: number,
    readonly policy: EvictionPolicy = "lru",
  ) {
    if (capacity < 1) throw new RangeError("Buffer pool capacity must be >= 1.");
    this.frames = Array.from({ length: capacity }, () => ({
      pageId: null,
      pinCount: 0,
      dirty: false,
      refBit: false,
      lastAccessTick: 0,
      queueTag: "a1",
    }));
  }

  private findFreeFrame(): number {
    for (let i = 0; i < this.capacity; i++) {
      if (this.frames[i]!.pageId === null) return i;
    }
    return -1;
  }

  private evictVictim(): number {
    if (this.policy === "lru") {
      let victim = -1;
      let oldest = Number.POSITIVE_INFINITY;
      for (let i = 0; i < this.capacity; i++) {
        const f = this.frames[i]!;
        if (f.pinCount === 0 && f.lastAccessTick < oldest) {
          oldest = f.lastAccessTick;
          victim = i;
        }
      }
      return victim;
    }

    if (this.policy === "clock") {
      for (let pass = 0; pass < this.capacity * 2; pass++) {
        const idx = this.clockHand % this.capacity;
        this.clockHand = (this.clockHand + 1) % this.capacity;
        const f = this.frames[idx]!;
        if (f.pinCount > 0) continue;
        if (f.refBit) {
          f.refBit = false;
        } else {
          return idx;
        }
      }
      return -1;
    }

    // 2Q policy: evict unpinned FIFO from A1 first, otherwise LRU from Am
    for (let i = 0; i < this.a1Queue.length; i++) {
      const fIdx = this.a1Queue[i]!;
      if (this.frames[fIdx]!.pinCount === 0) {
        this.a1Queue.splice(i, 1);
        return fIdx;
      }
    }
    let victim = -1;
    let oldest = Number.POSITIVE_INFINITY;
    let amPos = -1;
    for (let i = 0; i < this.amList.length; i++) {
      const fIdx = this.amList[i]!;
      const f = this.frames[fIdx]!;
      if (f.pinCount === 0 && f.lastAccessTick < oldest) {
        oldest = f.lastAccessTick;
        victim = fIdx;
        amPos = i;
      }
    }
    if (amPos !== -1) this.amList.splice(amPos, 1);
    return victim;
  }

  /**
   * Fetches and pins a page into the buffer pool. Throws if all frames are pinned.
   */
  fetchPage(pageId: number, markDirty = false): { frameId: number; hit: boolean } {
    this.tick++;
    this.fetches++;
    const existing = this.pageTable.get(pageId);
    if (existing !== undefined) {
      this.hits++;
      const f = this.frames[existing]!;
      f.pinCount++;
      f.refBit = true;
      f.lastAccessTick = this.tick;
      if (markDirty) f.dirty = true;
      if (this.policy === "two-q" && f.queueTag === "a1") {
        // Promote from cold A1 to hot Am
        const pos = this.a1Queue.indexOf(existing);
        if (pos !== -1) this.a1Queue.splice(pos, 1);
        f.queueTag = "am";
        this.amList.push(existing);
      }
      return { frameId: existing, hit: true };
    }

    this.misses++;
    let target = this.findFreeFrame();
    if (target === -1) {
      target = this.evictVictim();
      if (target === -1) {
        throw new Error(`Buffer pool exhausted: all ${this.capacity} frames are pinned.`);
      }
      const oldFrame = this.frames[target]!;
      if (oldFrame.pageId !== null) {
        this.evictions++;
        if (oldFrame.dirty) this.dirtyFlushes++;
        this.pageTable.delete(oldFrame.pageId);
      }
    }

    const frame = this.frames[target]!;
    frame.pageId = pageId;
    frame.pinCount = 1;
    frame.dirty = markDirty;
    frame.refBit = true;
    frame.lastAccessTick = this.tick;
    frame.queueTag = "a1";
    this.pageTable.set(pageId, target);
    if (this.policy === "two-q") {
      this.a1Queue.push(target);
    }
    return { frameId: target, hit: false };
  }

  unpinPage(pageId: number, isDirty = false): boolean {
    const fIdx = this.pageTable.get(pageId);
    if (fIdx === undefined) return false;
    const f = this.frames[fIdx]!;
    if (f.pinCount <= 0) return false;
    f.pinCount--;
    if (isDirty) f.dirty = true;
    return true;
  }

  flushAllDirty(): number {
    let flushed = 0;
    for (const f of this.frames) {
      if (f.pageId !== null && f.dirty) {
        f.dirty = false;
        flushed++;
        this.dirtyFlushes++;
      }
    }
    return flushed;
  }

  getStats(): BufferPoolStats {
    let pinnedFrames = 0;
    let residentPages = 0;
    for (const f of this.frames) {
      if (f.pageId !== null) residentPages++;
      if (f.pinCount > 0) pinnedFrames++;
    }
    return {
      capacity: this.capacity,
      policy: this.policy,
      fetches: this.fetches,
      hits: this.hits,
      misses: this.misses,
      hitRate: this.fetches > 0 ? this.hits / this.fetches : 0,
      evictions: this.evictions,
      dirtyFlushes: this.dirtyFlushes,
      pinnedFrames,
      residentPages,
    };
  }
}
