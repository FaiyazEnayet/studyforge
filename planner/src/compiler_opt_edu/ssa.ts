/**
 * Static Single Assignment (SSA) construction & optimization passes:
 * - Minimal phi-node placement using iterated dominance frontiers (IDF)
 * - Variable renaming into SSA versioned names (x_0, x_1, ...)
 * - Copy propagation and trivial phi elimination
 */

import { analyzeControlFlowGraph, type CfgBasicBlock } from "./cfg_dom.js";

export interface SsaStmt {
  readonly kind: "assign" | "copy" | "phi" | "op";
  readonly dst: string;
  readonly args: readonly string[];
  readonly op?: string;
}

export interface RawBlockIr {
  readonly id: string;
  readonly successors: readonly string[];
  readonly stmts: readonly SsaStmt[];
}

export interface SsaBlockIr {
  readonly id: string;
  readonly successors: readonly string[];
  readonly phis: readonly { dst: string; baseVar: string; sources: Readonly<Record<string, string>> }[];
  readonly stmts: readonly SsaStmt[];
}

export interface SsaProgram {
  readonly entry: string;
  readonly blocks: readonly SsaBlockIr[];
  readonly phiPlacements: Readonly<Record<string, readonly string[]>>;
}

/**
 * Computes the minimal set of blocks requiring phi-nodes for each variable
 * using iterated dominance frontiers.
 */
export function computePhiPlacements(
  blocks: readonly RawBlockIr[],
  entry: string,
): Record<string, string[]> {
  const cfgBlocks: CfgBasicBlock[] = blocks.map((b) => ({ id: b.id, successors: b.successors }));
  const cfg = analyzeControlFlowGraph(cfgBlocks, entry);

  const defSites = new Map<string, Set<string>>();
  for (const b of blocks) {
    for (const s of b.stmts) {
      if (!defSites.has(s.dst)) defSites.set(s.dst, new Set());
      defSites.get(s.dst)!.add(b.id);
    }
  }

  const placements: Record<string, string[]> = {};
  for (const [varName, defs] of defSites.entries()) {
    const phiBlocks = new Set<string>();
    const worklist = Array.from(defs);
    const inWork = new Set<string>(worklist);

    while (worklist.length > 0) {
      const n = worklist.pop()!;
      for (const y of cfg.dominanceFrontier[n] ?? []) {
        if (!phiBlocks.has(y)) {
          phiBlocks.add(y);
          if (!defs.has(y) && !inWork.has(y)) {
            worklist.push(y);
            inWork.add(y);
          }
        }
      }
    }
    placements[varName] = Array.from(phiBlocks).sort();
  }
  return placements;
}

/**
 * Converts a raw CFG IR into renamed SSA form with phi nodes.
 */
export function constructSsa(blocks: readonly RawBlockIr[], entry: string): SsaProgram {
  const cfgBlocks: CfgBasicBlock[] = blocks.map((b) => ({ id: b.id, successors: b.successors }));
  const cfg = analyzeControlFlowGraph(cfgBlocks, entry);
  const phiPlacements = computePhiPlacements(blocks, entry);

  const blockMap = new Map<string, RawBlockIr>();
  for (const b of blocks) blockMap.set(b.id, b);

  // Initialize phi stubs per block
  const phiMap = new Map<string, Array<{ baseVar: string; dst: string; sources: Record<string, string> }>>();
  for (const b of cfg.reachableOrder) phiMap.set(b, []);
  for (const [varName, targetBlocks] of Object.entries(phiPlacements)) {
    for (const bid of targetBlocks) {
      phiMap.get(bid)?.push({ baseVar: varName, dst: "", sources: {} });
    }
  }

  const renamedStmts = new Map<string, SsaStmt[]>();
  const counter = new Map<string, number>();
  const stacks = new Map<string, string[]>();

  function fresh(v: string): string {
    const c = counter.get(v) ?? 0;
    counter.set(v, c + 1);
    const name = `${v}_${c}`;
    if (!stacks.has(v)) stacks.set(v, []);
    stacks.get(v)!.push(name);
    return name;
  }

  function current(v: string): string {
    const st = stacks.get(v);
    if (!st || st.length === 0) return v;
    return st[st.length - 1]!;
  }

  function renameBlock(bid: string): void {
    const pushed: string[] = [];
    const phis = phiMap.get(bid) ?? [];
    for (const phi of phis) {
      phi.dst = fresh(phi.baseVar);
      pushed.push(phi.baseVar);
    }

    const raw = blockMap.get(bid);
    const outStmts: SsaStmt[] = [];
    for (const s of raw?.stmts ?? []) {
      const renamedArgs = s.args.map((a) => (/^-?\d+(\.\d+)?$/.test(a) ? a : current(a)));
      const newDst = fresh(s.dst);
      pushed.push(s.dst);
      outStmts.push({ kind: s.kind, dst: newDst, args: renamedArgs, ...(s.op ? { op: s.op } : {}) });
    }
    renamedStmts.set(bid, outStmts);

    for (const succ of cfg.succs[bid] ?? []) {
      for (const phi of phiMap.get(succ) ?? []) {
        phi.sources[bid] = current(phi.baseVar);
      }
    }

    for (const child of cfg.domTreeChildren[bid] ?? []) {
      renameBlock(child);
    }

    for (let i = pushed.length - 1; i >= 0; i--) {
      stacks.get(pushed[i]!)?.pop();
    }
  }

  renameBlock(entry);

  const ssaBlocks: SsaBlockIr[] = cfg.reachableOrder.map((bid) => ({
    id: bid,
    successors: cfg.succs[bid] ?? [],
    phis: phiMap.get(bid) ?? [],
    stmts: renamedStmts.get(bid) ?? [],
  }));

  return { entry, blocks: ssaBlocks, phiPlacements };
}

/**
 * Runs copy propagation and trivial phi-node elimination on an SSA program.
 * A phi node `x = phi(a, a, x)` is trivial and replaced by `a`.
 */
export function propagateCopiesAndEliminateTrivialPhis(program: SsaProgram): {
  program: SsaProgram;
  eliminatedCopies: number;
  eliminatedPhis: number;
} {
  const alias = new Map<string, string>();
  function resolve(name: string): string {
    let cur = name;
    const seen = new Set<string>();
    while (alias.has(cur) && !seen.has(cur)) {
      seen.add(cur);
      cur = alias.get(cur)!;
    }
    return cur;
  }

  let eliminatedCopies = 0;
  let eliminatedPhis = 0;

  // Iteratively discover trivial phis and copies
  let changed = true;
  while (changed) {
    changed = false;
    for (const b of program.blocks) {
      for (const phi of b.phis) {
        if (alias.has(phi.dst)) continue;
        const unique = new Set<string>();
        for (const src of Object.values(phi.sources)) {
          const r = resolve(src);
          if (r !== phi.dst) unique.add(r);
        }
        if (unique.size === 1) {
          const only = Array.from(unique)[0]!;
          alias.set(phi.dst, only);
          eliminatedPhis++;
          changed = true;
        }
      }
      for (const s of b.stmts) {
        if (s.kind === "copy" && s.args.length === 1 && !alias.has(s.dst)) {
          alias.set(s.dst, resolve(s.args[0]!));
          eliminatedCopies++;
          changed = true;
        }
      }
    }
  }

  const newBlocks: SsaBlockIr[] = program.blocks.map((b) => ({
    id: b.id,
    successors: b.successors,
    phis: b.phis
      .filter((p) => !alias.has(p.dst))
      .map((p) => {
        const srcs: Record<string, string> = {};
        for (const [k, v] of Object.entries(p.sources)) srcs[k] = resolve(v);
        return { dst: p.dst, baseVar: p.baseVar, sources: srcs };
      }),
    stmts: b.stmts
      .filter((s) => !(s.kind === "copy" && alias.has(s.dst)))
      .map((s) => ({
        kind: s.kind,
        dst: s.dst,
        args: s.args.map(resolve),
        ...(s.op ? { op: s.op } : {}),
      })),
  }));

  return {
    program: { entry: program.entry, blocks: newBlocks, phiPlacements: program.phiPlacements },
    eliminatedCopies,
    eliminatedPhis,
  };
}
