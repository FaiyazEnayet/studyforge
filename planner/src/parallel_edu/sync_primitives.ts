/**
 * Lock-free synchronization primitives simulator.
 *
 * Models atomic compare-and-swap (CAS) registers with version stamps (ABA
 * mitigation), a bounded SPSC/MPMC ring buffer, a Treiber lock-free stack,
 * a Michael-Scott linked queue, and a reusable cyclic barrier.
 */

export interface CasResult<T> {
  readonly succeeded: boolean;
  readonly observed: T;
  readonly version: number;
}

export class AtomicCasRegister<T> {
  private value: T;
  private version = 0;
  private casAttempts = 0;
  private casFailures = 0;

  constructor(initial: T) {
    this.value = initial;
  }

  public load(): { value: T; version: number } {
    return { value: this.value, version: this.version };
  }

  public store(next: T): number {
    this.value = next;
    this.version++;
    return this.version;
  }

  /**
   * Plain CAS comparing value equality. Vulnerable to ABA if values repeat.
   */
  public compareAndSwap(expected: T, desired: T): CasResult<T> {
    this.casAttempts++;
    if (Object.is(this.value, expected)) {
      this.value = desired;
      this.version++;
      return { succeeded: true, observed: desired, version: this.version };
    }
    this.casFailures++;
    return { succeeded: false, observed: this.value, version: this.version };
  }

  /**
   * Double-width tagged CAS comparing both value and monotonic version stamp.
   */
  public taggedCompareAndSwap(
    expected: T,
    expectedVersion: number,
    desired: T
  ): CasResult<T> {
    this.casAttempts++;
    if (Object.is(this.value, expected) && this.version === expectedVersion) {
      this.value = desired;
      this.version++;
      return { succeeded: true, observed: desired, version: this.version };
    }
    this.casFailures++;
    return { succeeded: false, observed: this.value, version: this.version };
  }

  public getStats(): { attempts: number; failures: number; contentionRate: number } {
    return {
      attempts: this.casAttempts,
      failures: this.casFailures,
      contentionRate: this.casAttempts > 0 ? this.casFailures / this.casAttempts : 0,
    };
  }
}

export interface RingBufferSnapshot<T> {
  readonly capacity: number;
  readonly head: number;
  readonly tail: number;
  readonly size: number;
  readonly items: readonly T[];
  readonly pushedCount: number;
  readonly poppedCount: number;
  readonly overflowCount: number;
  readonly underflowCount: number;
}

/**
 * Bounded lock-free style circular ring buffer with explicit head/tail indices.
 */
export class BoundedRingBuffer<T> {
  private readonly buffer: Array<T | undefined>;
  private readonly capacityValue: number;
  private head = 0;
  private tail = 0;
  private count = 0;
  private pushedCount = 0;
  private poppedCount = 0;
  private overflowCount = 0;
  private underflowCount = 0;

  constructor(capacity: number) {
    if (!Number.isInteger(capacity) || capacity < 1) {
      throw new Error("Ring buffer capacity must be a positive integer");
    }
    this.capacityValue = capacity;
    this.buffer = new Array<T | undefined>(capacity);
  }

  public get capacity(): number {
    return this.capacityValue;
  }

  public get size(): number {
    return this.count;
  }

  public isEmpty(): boolean {
    return this.count === 0;
  }

  public isFull(): boolean {
    return this.count === this.capacityValue;
  }

  public tryEnqueue(item: T): boolean {
    if (this.count >= this.capacityValue) {
      this.overflowCount++;
      return false;
    }
    this.buffer[this.tail] = item;
    this.tail = (this.tail + 1) % this.capacityValue;
    this.count++;
    this.pushedCount++;
    return true;
  }

  public tryDequeue(): T | undefined {
    if (this.count === 0) {
      this.underflowCount++;
      return undefined;
    }
    const item = this.buffer[this.head];
    this.buffer[this.head] = undefined;
    this.head = (this.head + 1) % this.capacityValue;
    this.count--;
    this.poppedCount++;
    return item;
  }

  public peek(): T | undefined {
    return this.count > 0 ? this.buffer[this.head] : undefined;
  }

  public snapshot(): RingBufferSnapshot<T> {
    const items: T[] = [];
    for (let i = 0; i < this.count; i++) {
      const idx = (this.head + i) % this.capacityValue;
      const val = this.buffer[idx];
      if (val !== undefined) items.push(val);
    }
    return {
      capacity: this.capacityValue,
      head: this.head,
      tail: this.tail,
      size: this.count,
      items,
      pushedCount: this.pushedCount,
      poppedCount: this.poppedCount,
      overflowCount: this.overflowCount,
      underflowCount: this.underflowCount,
    };
  }
}

interface StackNode<T> {
  readonly value: T;
  readonly next: StackNode<T> | null;
}

/**
 * Simulated Treiber lock-free stack recording CAS retries and linearization ops.
 */
export class TreiberStack<T> {
  private readonly headReg = new AtomicCasRegister<StackNode<T> | null>(null);
  private pushOps = 0;
  private popOps = 0;

  public push(value: T): number {
    let retries = 0;
    while (true) {
      const current = this.headReg.load();
      const node: StackNode<T> = { value, next: current.value };
      const res = this.headReg.taggedCompareAndSwap(current.value, current.version, node);
      if (res.succeeded) {
        this.pushOps++;
        return retries;
      }
      retries++;
    }
  }

  public pop(): { value: T | undefined; retries: number } {
    let retries = 0;
    while (true) {
      const current = this.headReg.load();
      if (current.value === null) {
        return { value: undefined, retries };
      }
      const res = this.headReg.taggedCompareAndSwap(
        current.value,
        current.version,
        current.value.next
      );
      if (res.succeeded) {
        this.popOps++;
        return { value: current.value.value, retries };
      }
      retries++;
    }
  }

  public toArray(): T[] {
    const out: T[] = [];
    let cursor = this.headReg.load().value;
    while (cursor !== null) {
      out.push(cursor.value);
      cursor = cursor.next;
    }
    return out;
  }

  public getStats(): { pushOps: number; popOps: number; casAttempts: number; casFailures: number } {
    const cas = this.headReg.getStats();
    return {
      pushOps: this.pushOps,
      popOps: this.popOps,
      casAttempts: cas.attempts,
      casFailures: cas.failures,
    };
  }
}

interface MsNode<T> {
  value: T | null;
  next: MsNode<T> | null;
}

/**
 * Michael-Scott non-blocking linked queue with dummy sentinel head node.
 */
export class MichaelScottQueue<T> {
  private head: MsNode<T>;
  private tail: MsNode<T>;
  private count = 0;

  constructor() {
    const sentinel: MsNode<T> = { value: null, next: null };
    this.head = sentinel;
    this.tail = sentinel;
  }

  public get size(): number {
    return this.count;
  }

  public enqueue(value: T): void {
    const node: MsNode<T> = { value, next: null };
    this.tail.next = node;
    this.tail = node;
    this.count++;
  }

  public dequeue(): T | undefined {
    const first = this.head.next;
    if (first === null) return undefined;
    const val = first.value;
    this.head = first;
    this.head.value = null;
    this.count--;
    return val === null ? undefined : val;
  }

  public toArray(): T[] {
    const out: T[] = [];
    let cursor = this.head.next;
    while (cursor !== null) {
      if (cursor.value !== null) out.push(cursor.value);
      cursor = cursor.next;
    }
    return out;
  }
}

export interface BarrierArrivalResult {
  readonly phase: number;
  readonly released: boolean;
  readonly arrivedCount: number;
  readonly parties: number;
  readonly releasedWorkers: readonly string[];
}

/**
 * Reusable sense-reversing cyclic barrier for N participating workers.
 */
export class CyclicBarrier {
  private readonly parties: number;
  private phase = 0;
  private arrived = new Set<string>();
  private totalReleases = 0;

  constructor(parties: number) {
    if (!Number.isInteger(parties) || parties < 1) {
      throw new Error("Barrier parties must be a positive integer");
    }
    this.parties = parties;
  }

  public arrive(workerId: string): BarrierArrivalResult {
    if (this.arrived.has(workerId)) {
      throw new Error(`Worker ${workerId} already arrived at barrier phase ${this.phase}`);
    }
    this.arrived.add(workerId);
    if (this.arrived.size === this.parties) {
      const releasedWorkers = Array.from(this.arrived).sort();
      const finishedPhase = this.phase;
      this.arrived.clear();
      this.phase++;
      this.totalReleases++;
      return {
        phase: finishedPhase,
        released: true,
        arrivedCount: this.parties,
        parties: this.parties,
        releasedWorkers,
      };
    }
    return {
      phase: this.phase,
      released: false,
      arrivedCount: this.arrived.size,
      parties: this.parties,
      releasedWorkers: [],
    };
  }

  public getState(): { phase: number; waiting: number; parties: number; totalReleases: number } {
    return {
      phase: this.phase,
      waiting: this.arrived.size,
      parties: this.parties,
      totalReleases: this.totalReleases,
    };
  }
}

/**
 * Demonstrate the classic ABA anomaly on a plain CAS register versus
 * safe rejection on a version-tagged CAS register.
 */
export function simulateAbaScenario(): {
  plainCasSucceeded: boolean;
  taggedCasSucceeded: boolean;
  finalPlainValue: string;
  finalTaggedValue: string;
} {
  const plain = new AtomicCasRegister<string>("A");
  const tagged = new AtomicCasRegister<string>("A");

  const t1PlainRead = plain.load();
  const t1TaggedRead = tagged.load();

  // Thread 2 executes A -> B -> A while Thread 1 is preempted.
  plain.compareAndSwap("A", "B");
  plain.compareAndSwap("B", "A");
  tagged.taggedCompareAndSwap("A", 0, "B");
  tagged.taggedCompareAndSwap("B", 1, "A");

  // Thread 1 resumes with stale snapshot.
  const plainAttempt = plain.compareAndSwap(t1PlainRead.value, "C");
  const taggedAttempt = tagged.taggedCompareAndSwap(
    t1TaggedRead.value,
    t1TaggedRead.version,
    "C"
  );

  return {
    plainCasSucceeded: plainAttempt.succeeded,
    taggedCasSucceeded: taggedAttempt.succeeded,
    finalPlainValue: plain.load().value,
    finalTaggedValue: tagged.load().value,
  };
}
