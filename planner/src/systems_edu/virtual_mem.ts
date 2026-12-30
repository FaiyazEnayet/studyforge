/**
 * Virtual memory simulator: multi-level radix page tables, LRU TLB cache,
 * demand paging, copy-on-write (CoW) fork, and address translation telemetry.
 */

export interface PageTableEntry {
  frame: number;
  present: boolean;
  writable: boolean;
  user: boolean;
  dirty: boolean;
  accessed: boolean;
  cow: boolean;
  swapSlot?: number;
}

export interface TlbEntry {
  readonly vpn: number;
  frame: number;
  writable: boolean;
  cow: boolean;
  lastUsed: number;
}

export interface VmTranslationResult {
  readonly ok: boolean;
  readonly physicalAddress?: number;
  readonly vpn: number;
  readonly offset: number;
  readonly tlbHit: boolean;
  readonly pageFault: boolean;
  readonly cowCopy: boolean;
  readonly protectionFault: boolean;
  readonly l1Index: number;
  readonly l2Index: number;
}

export interface VmTelemetry {
  readonly accesses: number;
  readonly tlbHits: number;
  readonly tlbMisses: number;
  readonly pageFaults: number;
  readonly cowCopies: number;
  readonly protectionFaults: number;
  readonly tlbHitRate: number;
  readonly allocatedFrames: number;
  readonly sharedFrames: number;
}

export class PhysicalFrameAllocator {
  private readonly totalFrames: number;
  private readonly refCounts: Int32Array;
  private readonly freeList: number[] = [];

  constructor(totalFrames = 256) {
    this.totalFrames = totalFrames;
    this.refCounts = new Int32Array(totalFrames);
    for (let f = totalFrames - 1; f >= 0; f--) {
      this.freeList.push(f);
    }
  }

  public alloc(): number {
    const frame = this.freeList.pop();
    if (frame === undefined) {
      throw new Error("Out of physical memory frames");
    }
    this.refCounts[frame] = 1;
    return frame;
  }

  public retain(frame: number): void {
    this.refCounts[frame] = (this.refCounts[frame] ?? 0) + 1;
  }

  public release(frame: number): void {
    const next = (this.refCounts[frame] ?? 0) - 1;
    if (next <= 0) {
      this.refCounts[frame] = 0;
      this.freeList.push(frame);
    } else {
      this.refCounts[frame] = next;
    }
  }

  public getRefCount(frame: number): number {
    return this.refCounts[frame] ?? 0;
  }

  public getAllocatedCount(): number {
    return this.totalFrames - this.freeList.length;
  }

  public getSharedCount(): number {
    let shared = 0;
    for (let f = 0; f < this.totalFrames; f++) {
      if ((this.refCounts[f] ?? 0) > 1) shared++;
    }
    return shared;
  }
}

/**
 * Two-level (10-bit L1 / 10-bit L2 / 12-bit offset) 32-bit virtual memory MMU
 * with software-managed LRU TLB and Copy-on-Write fork support.
 */
export class VirtualMemorySpace {
  public readonly pageSize = 4096;
  public readonly allocator: PhysicalFrameAllocator;
  private readonly l1 = new Map<number, Map<number, PageTableEntry>>();
  private readonly tlb = new Map<number, TlbEntry>();
  private readonly tlbCapacity: number;
  private clock = 0;

  private accesses = 0;
  private tlbHits = 0;
  private tlbMisses = 0;
  private pageFaults = 0;
  private cowCopies = 0;
  private protectionFaults = 0;

  constructor(allocator?: PhysicalFrameAllocator, tlbCapacity = 16) {
    this.allocator = allocator ?? new PhysicalFrameAllocator(256);
    this.tlbCapacity = tlbCapacity;
  }

  private splitVa(va: number): { vpn: number; l1Idx: number; l2Idx: number; offset: number } {
    const u = va >>> 0;
    const offset = u & 0xfff;
    const vpn = u >>> 12;
    const l2Idx = vpn & 0x3ff;
    const l1Idx = (vpn >>> 10) & 0x3ff;
    return { vpn, l1Idx, l2Idx, offset };
  }

  public mapPage(va: number, writable = true, user = true): PageTableEntry {
    const { vpn, l1Idx, l2Idx } = this.splitVa(va);
    let table = this.l1.get(l1Idx);
    if (!table) {
      table = new Map<number, PageTableEntry>();
      this.l1.set(l1Idx, table);
    }
    const existing = table.get(l2Idx);
    if (existing && existing.present) {
      this.allocator.release(existing.frame);
    }
    const entry: PageTableEntry = {
      frame: this.allocator.alloc(),
      present: true,
      writable,
      user,
      dirty: false,
      accessed: false,
      cow: false,
    };
    table.set(l2Idx, entry);
    this.tlb.delete(vpn);
    return entry;
  }

  public unmapPage(va: number): boolean {
    const { vpn, l1Idx, l2Idx } = this.splitVa(va);
    const table = this.l1.get(l1Idx);
    const entry = table?.get(l2Idx);
    if (!entry) return false;
    if (entry.present) {
      this.allocator.release(entry.frame);
    }
    table!.delete(l2Idx);
    if (table!.size === 0) this.l1.delete(l1Idx);
    this.tlb.delete(vpn);
    return true;
  }

  private getPte(l1Idx: number, l2Idx: number): PageTableEntry | undefined {
    return this.l1.get(l1Idx)?.get(l2Idx);
  }

  private updateTlb(vpn: number, pte: PageTableEntry): void {
    if (!this.tlb.has(vpn) && this.tlb.size >= this.tlbCapacity) {
      let victimVpn = -1;
      let oldest = Number.POSITIVE_INFINITY;
      for (const [k, v] of this.tlb.entries()) {
        if (v.lastUsed < oldest) {
          oldest = v.lastUsed;
          victimVpn = k;
        }
      }
      if (victimVpn !== -1) this.tlb.delete(victimVpn);
    }
    this.tlb.set(vpn, {
      vpn,
      frame: pte.frame,
      writable: pte.writable,
      cow: pte.cow,
      lastUsed: ++this.clock,
    });
  }

  public flushTlb(): void {
    this.tlb.clear();
  }

  /**
   * Translate a virtual address for read or write, servicing TLB misses
   * and Copy-on-Write page faults when a shared page is written.
   */
  public translate(
    va: number,
    access: "read" | "write" = "read",
    userMode = true
  ): VmTranslationResult {
    this.accesses++;
    const { vpn, l1Idx, l2Idx, offset } = this.splitVa(va);
    const cached = this.tlb.get(vpn);

    if (cached) {
      cached.lastUsed = ++this.clock;
      if (access === "write" && !cached.writable && !cached.cow) {
        this.tlbHits++;
        this.protectionFaults++;
        return {
          ok: false,
          vpn,
          offset,
          tlbHit: true,
          pageFault: false,
          cowCopy: false,
          protectionFault: true,
          l1Index: l1Idx,
          l2Index: l2Idx,
        };
      }
      if (!(access === "write" && cached.cow)) {
        this.tlbHits++;
        return {
          ok: true,
          physicalAddress: cached.frame * this.pageSize + offset,
          vpn,
          offset,
          tlbHit: true,
          pageFault: false,
          cowCopy: false,
          protectionFault: false,
          l1Index: l1Idx,
          l2Index: l2Idx,
        };
      }
    }

    this.tlbMisses++;
    const pte = this.getPte(l1Idx, l2Idx);
    if (!pte || !pte.present) {
      this.pageFaults++;
      return {
        ok: false,
        vpn,
        offset,
        tlbHit: false,
        pageFault: true,
        cowCopy: false,
        protectionFault: false,
        l1Index: l1Idx,
        l2Index: l2Idx,
      };
    }

    if (userMode && !pte.user) {
      this.protectionFaults++;
      return {
        ok: false,
        vpn,
        offset,
        tlbHit: false,
        pageFault: false,
        cowCopy: false,
        protectionFault: true,
        l1Index: l1Idx,
        l2Index: l2Idx,
      };
    }

    let cowCopy = false;
    if (access === "write") {
      if (pte.cow) {
        this.pageFaults++;
        if (this.allocator.getRefCount(pte.frame) > 1) {
          const oldFrame = pte.frame;
          pte.frame = this.allocator.alloc();
          this.allocator.release(oldFrame);
          this.cowCopies++;
          cowCopy = true;
        }
        pte.cow = false;
        pte.writable = true;
      } else if (!pte.writable) {
        this.protectionFaults++;
        return {
          ok: false,
          vpn,
          offset,
          tlbHit: false,
          pageFault: false,
          cowCopy: false,
          protectionFault: true,
          l1Index: l1Idx,
          l2Index: l2Idx,
        };
      }
      pte.dirty = true;
    }

    pte.accessed = true;
    this.updateTlb(vpn, pte);

    return {
      ok: true,
      physicalAddress: pte.frame * this.pageSize + offset,
      vpn,
      offset,
      tlbHit: false,
      pageFault: cowCopy,
      cowCopy,
      protectionFault: false,
      l1Index: l1Idx,
      l2Index: l2Idx,
    };
  }

  /**
   * Perform a POSIX-like Copy-on-Write fork sharing physical frames
   * and marking writable pages read-only + cow in both parent and child.
   */
  public forkCow(): VirtualMemorySpace {
    const child = new VirtualMemorySpace(this.allocator, this.tlbCapacity);
    for (const [l1Idx, table] of this.l1.entries()) {
      const childTable = new Map<number, PageTableEntry>();
      for (const [l2Idx, pte] of table.entries()) {
        if (pte.present) {
          this.allocator.retain(pte.frame);
          if (pte.writable) {
            pte.writable = false;
            pte.cow = true;
          }
        }
        childTable.set(l2Idx, { ...pte });
      }
      child.l1.set(l1Idx, childTable);
    }
    this.flushTlb();
    return child;
  }

  public getFrameForVa(va: number): number | undefined {
    const { l1Idx, l2Idx } = this.splitVa(va);
    const pte = this.getPte(l1Idx, l2Idx);
    return pte?.present ? pte.frame : undefined;
  }

  public getTelemetry(): VmTelemetry {
    return {
      accesses: this.accesses,
      tlbHits: this.tlbHits,
      tlbMisses: this.tlbMisses,
      pageFaults: this.pageFaults,
      cowCopies: this.cowCopies,
      protectionFaults: this.protectionFaults,
      tlbHitRate: this.accesses > 0 ? this.tlbHits / this.accesses : 0,
      allocatedFrames: this.allocator.getAllocatedCount(),
      sharedFrames: this.allocator.getSharedCount(),
    };
  }
}
