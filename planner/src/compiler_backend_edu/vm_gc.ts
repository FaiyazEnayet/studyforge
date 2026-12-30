/**
 * Bytecode stack VM with heap allocation and mark-sweep / generational
 * garbage collector simulation.
 */

export type HeapObj =
  | { readonly id: number; readonly kind: "num"; readonly value: number; marked: boolean; generation: 0 | 1; age: number }
  | { readonly id: number; readonly kind: "pair"; left: number | null; right: number | null; marked: boolean; generation: 0 | 1; age: number };

export type VmInstr =
  | { readonly op: "PUSH"; readonly value: number }
  | { readonly op: "ADD" }
  | { readonly op: "SUB" }
  | { readonly op: "MUL" }
  | { readonly op: "DUP" }
  | { readonly op: "POP" }
  | { readonly op: "STORE"; readonly slot: string }
  | { readonly op: "LOAD"; readonly slot: string }
  | { readonly op: "ALLOC_PAIR" }
  | { readonly op: "HALT" };

export interface GcReport {
  readonly kind: "minor" | "full";
  readonly liveBefore: number;
  readonly swept: number;
  readonly promoted: number;
  readonly liveAfter: number;
}

export class BytecodeVmWithGc {
  private readonly heap = new Map<number, HeapObj>();
  private readonly stack: number[] = [];
  private readonly locals = new Map<string, number>();
  private nextObjId = 1;
  private gcThreshold: number;
  private readonly gcHistory: GcReport[] = [];

  constructor(gcThreshold = 16) {
    this.gcThreshold = gcThreshold;
  }

  public allocNum(value: number): number {
    if (this.heap.size >= this.gcThreshold) {
      this.collectMinor();
    }
    const id = this.nextObjId++;
    this.heap.set(id, { id, kind: "num", value, marked: false, generation: 0, age: 0 });
    return id;
  }

  public allocPair(left: number | null, right: number | null): number {
    if (this.heap.size >= this.gcThreshold) {
      this.collectMinor();
    }
    const id = this.nextObjId++;
    this.heap.set(id, { id, kind: "pair", left, right, marked: false, generation: 0, age: 0 });
    return id;
  }

  private collectRoots(): number[] {
    return [...this.stack, ...this.locals.values()];
  }

  private markFrom(roots: readonly number[], onlyGen0: boolean): void {
    const worklist: number[] = [];
    for (const id of roots) {
      const obj = this.heap.get(id);
      if (obj && !obj.marked) {
        obj.marked = true;
        worklist.push(id);
      }
    }
    // Remembered set: old-gen pairs pointing to young-gen objects act as roots in minor GC.
    if (onlyGen0) {
      for (const obj of this.heap.values()) {
        if (obj.generation === 1 && obj.kind === "pair") {
          for (const childId of [obj.left, obj.right]) {
            if (childId !== null) {
              const child = this.heap.get(childId);
              if (child && child.generation === 0 && !child.marked) {
                child.marked = true;
                worklist.push(childId);
              }
            }
          }
        }
      }
    }

    while (worklist.length > 0) {
      const id = worklist.pop()!;
      const obj = this.heap.get(id);
      if (!obj || obj.kind !== "pair") continue;
      for (const childId of [obj.left, obj.right]) {
        if (childId === null) continue;
        const child = this.heap.get(childId);
        if (!child || child.marked) continue;
        if (onlyGen0 && child.generation === 1) continue;
        child.marked = true;
        worklist.push(childId);
      }
    }
  }

  public collectMinor(promotionAge = 2): GcReport {
    const liveBefore = this.heap.size;
    for (const obj of this.heap.values()) obj.marked = false;
    this.markFrom(this.collectRoots(), true);

    let swept = 0;
    let promoted = 0;
    for (const [id, obj] of Array.from(this.heap.entries())) {
      if (obj.generation === 1) {
        obj.marked = false;
        continue;
      }
      if (!obj.marked) {
        this.heap.delete(id);
        swept++;
      } else {
        obj.age++;
        obj.marked = false;
        if (obj.age >= promotionAge) {
          obj.generation = 1;
          promoted++;
        }
      }
    }

    const report: GcReport = {
      kind: "minor",
      liveBefore,
      swept,
      promoted,
      liveAfter: this.heap.size,
    };
    this.gcHistory.push(report);
    return report;
  }

  public collectFull(): GcReport {
    const liveBefore = this.heap.size;
    for (const obj of this.heap.values()) obj.marked = false;
    this.markFrom(this.collectRoots(), false);

    let swept = 0;
    for (const [id, obj] of Array.from(this.heap.entries())) {
      if (!obj.marked) {
        this.heap.delete(id);
        swept++;
      } else {
        obj.marked = false;
      }
    }

    const report: GcReport = {
      kind: "full",
      liveBefore,
      swept,
      promoted: 0,
      liveAfter: this.heap.size,
    };
    this.gcHistory.push(report);
    return report;
  }

  private readNum(id: number): number {
    const obj = this.heap.get(id);
    if (!obj || obj.kind !== "num") throw new Error(`Object ${id} is not a numeric value`);
    return obj.value;
  }

  public execute(program: readonly VmInstr[]): { top: HeapObj | undefined; heapSize: number; gcCount: number } {
    for (const instr of program) {
      switch (instr.op) {
        case "PUSH":
          this.stack.push(this.allocNum(instr.value));
          break;
        case "ADD": {
          const b = this.readNum(this.stack.pop()!);
          const a = this.readNum(this.stack.pop()!);
          this.stack.push(this.allocNum(a + b));
          break;
        }
        case "SUB": {
          const b = this.readNum(this.stack.pop()!);
          const a = this.readNum(this.stack.pop()!);
          this.stack.push(this.allocNum(a - b));
          break;
        }
        case "MUL": {
          const b = this.readNum(this.stack.pop()!);
          const a = this.readNum(this.stack.pop()!);
          this.stack.push(this.allocNum(a * b));
          break;
        }
        case "DUP": {
          const top = this.stack[this.stack.length - 1];
          if (top === undefined) throw new Error("Stack underflow on DUP");
          this.stack.push(top);
          break;
        }
        case "POP":
          this.stack.pop();
          break;
        case "STORE": {
          const val = this.stack.pop();
          if (val === undefined) throw new Error("Stack underflow on STORE");
          this.locals.set(instr.slot, val);
          break;
        }
        case "LOAD": {
          const val = this.locals.get(instr.slot);
          if (val === undefined) throw new Error(`Uninitialized local '${instr.slot}'`);
          this.stack.push(val);
          break;
        }
        case "ALLOC_PAIR": {
          const right = this.stack.pop() ?? null;
          const left = this.stack.pop() ?? null;
          this.stack.push(this.allocPair(left, right));
          break;
        }
        case "HALT": {
          const topId = this.stack[this.stack.length - 1];
          return {
            top: topId !== undefined ? this.heap.get(topId) : undefined,
            heapSize: this.heap.size,
            gcCount: this.gcHistory.length,
          };
        }
      }
    }
    const topId = this.stack[this.stack.length - 1];
    return {
      top: topId !== undefined ? this.heap.get(topId) : undefined,
      heapSize: this.heap.size,
      gcCount: this.gcHistory.length,
    };
  }

  public getGcHistory(): readonly GcReport[] {
    return this.gcHistory;
  }

  public getHeapSize(): number {
    return this.heap.size;
  }
}
