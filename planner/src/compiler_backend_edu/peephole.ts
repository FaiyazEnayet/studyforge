/**
 * Peephole optimizer and basic-block list instruction scheduler.
 *
 * Applies algebraic identities (x + 0, x * 1, x * 0), constant folding,
 * redundant self-move elimination, and latency-aware instruction reordering.
 */

export type AsmOp =
  | { readonly op: "MOV"; readonly dst: string; readonly src: string }
  | { readonly op: "LOADI"; readonly dst: string; readonly imm: number }
  | { readonly op: "ADD"; readonly dst: string; readonly a: string; readonly b: string }
  | { readonly op: "ADDI"; readonly dst: string; readonly a: string; readonly imm: number }
  | { readonly op: "MULI"; readonly dst: string; readonly a: string; readonly imm: number }
  | { readonly op: "SHLI"; readonly dst: string; readonly a: string; readonly shift: number };

export interface PeepholeReport {
  readonly optimized: readonly AsmOp[];
  readonly rewritesApplied: number;
  readonly removedInstructions: number;
}

function isPowerOfTwo(n: number): number | null {
  if (!Number.isInteger(n) || n <= 1) return null;
  if ((n & (n - 1)) !== 0) return null;
  return Math.round(Math.log2(n));
}

/**
 * Run multi-pass peephole optimization to a fixed point.
 */
export function runPeepholeOptimize(input: readonly AsmOp[]): PeepholeReport {
  let code = input.slice();
  let rewritesApplied = 0;

  for (let pass = 0; pass < 8; pass++) {
    let changed = false;
    const next: AsmOp[] = [];
    const consts = new Map<string, number>();

    for (let i = 0; i < code.length; i++) {
      const ins = code[i]!;

      // Redundant self-move: MOV r, r
      if (ins.op === "MOV" && ins.dst === ins.src) {
        rewritesApplied++;
        changed = true;
        continue;
      }

      // Algebraic identity: ADDI dst, a, 0 -> MOV dst, a (or drop if dst === a)
      if (ins.op === "ADDI" && ins.imm === 0) {
        rewritesApplied++;
        changed = true;
        if (ins.dst !== ins.a) {
          next.push({ op: "MOV", dst: ins.dst, src: ins.a });
        }
        continue;
      }

      // Algebraic identity: MULI dst, a, 0 -> LOADI dst, 0
      if (ins.op === "MULI" && ins.imm === 0) {
        rewritesApplied++;
        changed = true;
        next.push({ op: "LOADI", dst: ins.dst, imm: 0 });
        consts.set(ins.dst, 0);
        continue;
      }

      // Algebraic identity: MULI dst, a, 1 -> MOV dst, a
      if (ins.op === "MULI" && ins.imm === 1) {
        rewritesApplied++;
        changed = true;
        if (ins.dst !== ins.a) {
          next.push({ op: "MOV", dst: ins.dst, src: ins.a });
        }
        continue;
      }

      // Strength reduction: MULI dst, a, 2^k -> SHLI dst, a, k
      if (ins.op === "MULI") {
        const shift = isPowerOfTwo(ins.imm);
        if (shift !== null) {
          rewritesApplied++;
          changed = true;
          next.push({ op: "SHLI", dst: ins.dst, a: ins.a, shift });
          consts.delete(ins.dst);
          continue;
        }
      }

      // Constant folding: ADDI/MULI/SHLI on known constant register
      if (ins.op === "ADDI" && consts.has(ins.a)) {
        const folded = consts.get(ins.a)! + ins.imm;
        next.push({ op: "LOADI", dst: ins.dst, imm: folded });
        consts.set(ins.dst, folded);
        rewritesApplied++;
        changed = true;
        continue;
      }
      if (ins.op === "MULI" && consts.has(ins.a)) {
        const folded = consts.get(ins.a)! * ins.imm;
        next.push({ op: "LOADI", dst: ins.dst, imm: folded });
        consts.set(ins.dst, folded);
        rewritesApplied++;
        changed = true;
        continue;
      }
      if (ins.op === "ADD" && consts.has(ins.a) && consts.has(ins.b)) {
        const folded = consts.get(ins.a)! + consts.get(ins.b)!;
        next.push({ op: "LOADI", dst: ins.dst, imm: folded });
        consts.set(ins.dst, folded);
        rewritesApplied++;
        changed = true;
        continue;
      }

      // Dead adjacent store: LOADI r, x followed immediately by LOADI r, y
      const prev = next[next.length - 1];
      if (prev && prev.dst === ins.dst && (ins.op === "LOADI" || (ins.op === "MOV" && ins.src !== ins.dst))) {
        next.pop();
        rewritesApplied++;
        changed = true;
      }

      next.push(ins);
      if (ins.op === "LOADI") consts.set(ins.dst, ins.imm);
      else consts.delete(ins.dst);
    }

    code = next;
    if (!changed) break;
  }

  return {
    optimized: code,
    rewritesApplied,
    removedInstructions: input.length - code.length,
  };
}

function getUses(ins: AsmOp): string[] {
  switch (ins.op) {
    case "LOADI":
      return [];
    case "MOV":
      return [ins.src];
    case "ADD":
      return [ins.a, ins.b];
    case "ADDI":
    case "MULI":
    case "SHLI":
      return [ins.a];
  }
}

function getLatency(ins: AsmOp): number {
  switch (ins.op) {
    case "MULI":
      return 3;
    case "ADD":
    case "ADDI":
    case "SHLI":
      return 1;
    case "LOADI":
    case "MOV":
      return 1;
  }
}

/**
 * List-schedule a basic block to minimize RAW stall cycles while preserving
 * all data dependencies (RAW, WAR, WAW).
 */
export function scheduleBasicBlock(block: readonly AsmOp[]): {
  scheduled: AsmOp[];
  cyclesBefore: number;
  cyclesAfter: number;
} {
  const n = block.length;
  if (n <= 1) {
    return { scheduled: block.slice(), cyclesBefore: n, cyclesAfter: n };
  }

  const estimateCycles = (seq: readonly AsmOp[]): number => {
    const readyAt = new Map<string, number>();
    let cycle = 0;
    for (const ins of seq) {
      let start = cycle;
      for (const u of getUses(ins)) {
        const r = readyAt.get(u) ?? 0;
        if (r > start) start = r;
      }
      cycle = start + 1;
      readyAt.set(ins.dst, start + getLatency(ins));
    }
    return cycle;
  };

  // Build dependency edges (RAW, WAR, WAW)
  const preds: Set<number>[] = Array.from({ length: n }, () => new Set<number>());
  const succs: Set<number>[] = Array.from({ length: n }, () => new Set<number>());
  const lastDef = new Map<string, number>();
  const lastUses = new Map<string, number[]>();

  for (let i = 0; i < n; i++) {
    const ins = block[i]!;
    for (const u of getUses(ins)) {
      const def = lastDef.get(u);
      if (def !== undefined) {
        preds[i]!.add(def);
        succs[def]!.add(i);
      }
      const list = lastUses.get(u) ?? [];
      list.push(i);
      lastUses.set(u, list);
    }
    const prevDef = lastDef.get(ins.dst);
    if (prevDef !== undefined) {
      preds[i]!.add(prevDef);
      succs[prevDef]!.add(i);
    }
    for (const reader of lastUses.get(ins.dst) ?? []) {
      if (reader !== i) {
        preds[i]!.add(reader);
        succs[reader]!.add(i);
      }
    }
    lastDef.set(ins.dst, i);
    lastUses.set(ins.dst, []);
  }

  const remaining = new Set<number>(Array.from({ length: n }, (_, i) => i));
  const scheduled: AsmOp[] = [];
  const readyAt = new Map<string, number>();
  let cycle = 0;

  while (remaining.size > 0) {
    const ready: number[] = [];
    for (const i of remaining) {
      let ok = true;
      for (const p of preds[i]!) {
        if (remaining.has(p)) {
          ok = false;
          break;
        }
      }
      if (ok) ready.push(i);
    }

    // Prefer ready instructions with no pending stalls and higher latency.
    ready.sort((a, b) => {
      const insA = block[a]!;
      const insB = block[b]!;
      const stallA = Math.max(0, ...getUses(insA).map((u) => (readyAt.get(u) ?? 0) - cycle));
      const stallB = Math.max(0, ...getUses(insB).map((u) => (readyAt.get(u) ?? 0) - cycle));
      if (stallA !== stallB) return stallA - stallB;
      const latDiff = getLatency(insB) - getLatency(insA);
      if (latDiff !== 0) return latDiff;
      return a - b;
    });

    const pick = ready[0]!;
    const ins = block[pick]!;
    remaining.delete(pick);
    const start = Math.max(cycle, ...getUses(ins).map((u) => readyAt.get(u) ?? 0));
    cycle = start + 1;
    readyAt.set(ins.dst, start + getLatency(ins));
    scheduled.push(ins);
  }

  return {
    scheduled,
    cyclesBefore: estimateCycles(block),
    cyclesAfter: estimateCycles(scheduled),
  };
}
