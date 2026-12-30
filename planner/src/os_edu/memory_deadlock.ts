export type PageAlgorithm = "fifo" | "lru" | "optimal" | "clock";

export interface PageStep {
  readonly reference: number;
  readonly hit: boolean;
  readonly evicted: number | null;
  readonly frames: readonly number[];
}

export interface PageReplacementResult {
  readonly algorithm: PageAlgorithm;
  readonly hits: number;
  readonly faults: number;
  readonly hitRatio: number;
  readonly steps: PageStep[];
}

export function simulatePageReplacement(
  references: ReadonlyArray<number>,
  frameCount: number,
  algorithm: PageAlgorithm,
): PageReplacementResult {
  if (frameCount <= 0) throw new Error("frameCount must be positive");
  const frames: number[] = [];
  const lastUsed = new Map<number, number>();
  const refBits = new Map<number, boolean>();
  let clockHand = 0;
  let hits = 0;
  let faults = 0;
  const steps: PageStep[] = [];

  for (let i = 0; i < references.length; i += 1) {
    const page = references[i]!;
    if (frames.includes(page)) {
      hits += 1;
      lastUsed.set(page, i);
      refBits.set(page, true);
      steps.push({ reference: page, hit: true, evicted: null, frames: [...frames] });
      continue;
    }

    faults += 1;
    let evicted: number | null = null;
    if (frames.length < frameCount) {
      frames.push(page);
    } else if (algorithm === "fifo") {
      evicted = frames.shift()!;
      frames.push(page);
    } else if (algorithm === "lru") {
      let victimIdx = 0;
      let oldest = Infinity;
      for (let f = 0; f < frames.length; f += 1) {
        const usedAt = lastUsed.get(frames[f]!) ?? -1;
        if (usedAt < oldest) {
          oldest = usedAt;
          victimIdx = f;
        }
      }
      evicted = frames[victimIdx]!;
      frames[victimIdx] = page;
    } else if (algorithm === "optimal") {
      let victimIdx = 0;
      let farthest = -1;
      for (let f = 0; f < frames.length; f += 1) {
        const nextIdx = references.indexOf(frames[f]!, i + 1);
        const dist = nextIdx === -1 ? Infinity : nextIdx;
        if (dist > farthest) {
          farthest = dist;
          victimIdx = f;
        }
      }
      evicted = frames[victimIdx]!;
      frames[victimIdx] = page;
    } else {
      while (true) {
        const cand = frames[clockHand]!;
        if (refBits.get(cand)) {
          refBits.set(cand, false);
          clockHand = (clockHand + 1) % frameCount;
        } else {
          evicted = cand;
          frames[clockHand] = page;
          clockHand = (clockHand + 1) % frameCount;
          break;
        }
      }
    }

    lastUsed.set(page, i);
    refBits.set(page, true);
    steps.push({ reference: page, hit: false, evicted, frames: [...frames] });
  }

  return {
    algorithm,
    hits,
    faults,
    hitRatio: references.length === 0 ? 0 : Math.round((hits / references.length) * 1000) / 1000,
    steps,
  };
}

export interface BankerState {
  readonly available: readonly number[];
  readonly max: readonly (readonly number[])[];
  readonly allocation: readonly (readonly number[])[];
}

export interface BankerSafetyResult {
  readonly safe: boolean;
  readonly safeSequence: number[];
  readonly need: number[][];
}

export function checkBankersSafety(state: BankerState): BankerSafetyResult {
  const n = state.allocation.length;
  const m = state.available.length;
  const need: number[][] = Array.from({ length: n }, (_, i) =>
    Array.from({ length: m }, (_, j) => (state.max[i]?.[j] ?? 0) - (state.allocation[i]?.[j] ?? 0)),
  );
  const work = [...state.available];
  const finished = Array.from({ length: n }, () => false);
  const safeSequence: number[] = [];

  let progressed = true;
  while (safeSequence.length < n && progressed) {
    progressed = false;
    for (let i = 0; i < n; i += 1) {
      if (finished[i]) continue;
      const canRun = need[i]!.every((req, j) => req <= (work[j] ?? 0));
      if (canRun) {
        for (let j = 0; j < m; j += 1) {
          work[j] = (work[j] ?? 0) + (state.allocation[i]?.[j] ?? 0);
        }
        finished[i] = true;
        safeSequence.push(i);
        progressed = true;
      }
    }
  }

  return {
    safe: safeSequence.length === n,
    safeSequence: safeSequence.length === n ? safeSequence : [],
    need,
  };
}

export class BuddyAllocator {
  private readonly freeLists = new Map<number, number[]>();
  private readonly allocated = new Map<number, number>();
  private readonly maxOrder: number;

  constructor(private readonly totalSize: number, private readonly minBlockSize = 16) {
    if (totalSize <= 0 || (totalSize & (totalSize - 1)) !== 0) {
      throw new Error("totalSize must be a positive power of two");
    }
    this.maxOrder = Math.log2(totalSize);
    this.freeLists.set(this.maxOrder, [0]);
  }

  allocate(requestedBytes: number): { offset: number; size: number } | null {
    let size = this.minBlockSize;
    while (size < requestedBytes) size *= 2;
    const targetOrder = Math.log2(size);
    if (targetOrder > this.maxOrder) return null;

    let order = targetOrder;
    while (order <= this.maxOrder && (this.freeLists.get(order)?.length ?? 0) === 0) {
      order += 1;
    }
    if (order > this.maxOrder) return null;

    let blockOffset = this.freeLists.get(order)!.shift()!;
    while (order > targetOrder) {
      order -= 1;
      const half = 1 << order;
      const buddyOffset = blockOffset + half;
      const list = this.freeLists.get(order) ?? [];
      list.push(buddyOffset);
      list.sort((a, b) => a - b);
      this.freeLists.set(order, list);
    }

    this.allocated.set(blockOffset, targetOrder);
    return { offset: blockOffset, size: 1 << targetOrder };
  }

  free(offset: number): boolean {
    const startOrder = this.allocated.get(offset);
    if (startOrder === undefined) return false;
    this.allocated.delete(offset);

    let order = startOrder;
    let curr = offset;
    while (order < this.maxOrder) {
      const buddy = curr ^ (1 << order);
      const list = this.freeLists.get(order) ?? [];
      const idx = list.indexOf(buddy);
      if (idx === -1) break;
      list.splice(idx, 1);
      curr = Math.min(curr, buddy);
      order += 1;
    }
    const dest = this.freeLists.get(order) ?? [];
    dest.push(curr);
    dest.sort((a, b) => a - b);
    this.freeLists.set(order, dest);
    return true;
  }

  freeBytes(): number {
    let total = 0;
    for (const [order, list] of this.freeLists.entries()) {
      total += list.length * (1 << order);
    }
    return total;
  }

  totalCapacity(): number {
    return this.totalSize;
  }
}
