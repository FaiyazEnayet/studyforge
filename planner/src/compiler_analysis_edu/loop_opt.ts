/**
 * Dominator computation, natural loop detection, loop nesting analysis,
 * and Loop-Invariant Code Motion (LICM) candidate discovery.
 */

import type { BasicBlockCfg, DataflowCfg, IrInstr } from "./dataflow.js";

export interface BackEdge {
  readonly latch: string;
  readonly header: string;
}

export interface NaturalLoop {
  readonly header: string;
  readonly latches: string[];
  readonly blocks: string[];
  readonly exitBlocks: string[];
  readonly preheaderCandidates: string[];
  readonly depth: number;
}

export interface LicmCandidate {
  readonly blockId: string;
  readonly instrId: string;
  readonly dest: string;
  readonly reason: string;
}

export interface LicmReport {
  readonly loopHeader: string;
  readonly candidates: LicmCandidate[];
  readonly hoistedIds: string[];
}

function isVariableName(token: string): boolean {
  return /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(token);
}

/**
 * Compute dominator sets for every block in a CFG via iterative intersection.
 */
export function computeDominatorSets(cfg: DataflowCfg): Map<string, Set<string>> {
  const allIds = cfg.blocks.map((b) => b.id);
  const dom = new Map<string, Set<string>>();
  for (const id of allIds) {
    if (id === cfg.entry) {
      dom.set(id, new Set<string>([id]));
    } else {
      dom.set(id, new Set<string>(allIds));
    }
  }

  let changed = true;
  while (changed) {
    changed = false;
    for (const b of cfg.blocks) {
      if (b.id === cfg.entry) continue;
      if (b.preds.length === 0) continue;
      const next = new Set<string>(dom.get(b.preds[0]!) ?? []);
      for (let i = 1; i < b.preds.length; i += 1) {
        const pDom = dom.get(b.preds[i]!) ?? new Set<string>();
        for (const x of Array.from(next)) {
          if (!pDom.has(x)) next.delete(x);
        }
      }
      next.add(b.id);
      const prev = dom.get(b.id)!;
      if (next.size !== prev.size || Array.from(next).some((x) => !prev.has(x))) {
        dom.set(b.id, next);
        changed = true;
      }
    }
  }
  return dom;
}

/**
 * Detect CFG back edges (u -> h where h dominates u).
 */
export function findBackEdges(cfg: DataflowCfg, domSets?: Map<string, Set<string>>): BackEdge[] {
  const dom = domSets ?? computeDominatorSets(cfg);
  const edges: BackEdge[] = [];
  for (const b of cfg.blocks) {
    const bDom = dom.get(b.id) ?? new Set<string>();
    for (const succ of b.succs) {
      if (bDom.has(succ)) {
        edges.push({ latch: b.id, header: succ });
      }
    }
  }
  return edges;
}

/**
 * Collect natural loop body blocks for a single back edge (latch -> header).
 */
function collectLoopBody(
  blockMap: Map<string, BasicBlockCfg>,
  header: string,
  latch: string,
): Set<string> {
  const loop = new Set<string>([header]);
  if (latch === header) return loop;
  loop.add(latch);
  const stack: string[] = [latch];
  while (stack.length > 0) {
    const curr = stack.pop()!;
    const block = blockMap.get(curr);
    if (!block) continue;
    for (const pred of block.preds) {
      if (!loop.has(pred)) {
        loop.add(pred);
        stack.push(pred);
      }
    }
  }
  return loop;
}

/**
 * Identify all natural loops, merging back edges that share the same header,
 * and compute loop nesting depth.
 */
export function findNaturalLoops(cfg: DataflowCfg): NaturalLoop[] {
  const blockMap = new Map<string, BasicBlockCfg>();
  for (const b of cfg.blocks) blockMap.set(b.id, b);

  const dom = computeDominatorSets(cfg);
  const backEdges = findBackEdges(cfg, dom);

  const byHeader = new Map<string, { latches: Set<string>; blocks: Set<string> }>();
  for (const edge of backEdges) {
    let entry = byHeader.get(edge.header);
    if (!entry) {
      entry = { latches: new Set<string>(), blocks: new Set<string>() };
      byHeader.set(edge.header, entry);
    }
    entry.latches.add(edge.latch);
    const body = collectLoopBody(blockMap, edge.header, edge.latch);
    for (const bid of body) entry.blocks.add(bid);
  }

  const rawLoops: Array<{ header: string; latches: string[]; blocks: Set<string> }> = [];
  for (const [header, entry] of byHeader.entries()) {
    rawLoops.push({
      header,
      latches: Array.from(entry.latches).sort(),
      blocks: entry.blocks,
    });
  }

  const loops: NaturalLoop[] = rawLoops.map((loop) => {
    const exitBlocks = new Set<string>();
    for (const bid of loop.blocks) {
      const b = blockMap.get(bid);
      if (!b) continue;
      if (b.succs.some((s) => !loop.blocks.has(s))) {
        exitBlocks.add(bid);
      }
    }
    const headerBlock = blockMap.get(loop.header);
    const preheaderCandidates = (headerBlock?.preds ?? []).filter((p) => !loop.blocks.has(p)).sort();

    let depth = 1;
    for (const other of rawLoops) {
      if (other.header === loop.header) continue;
      if (other.blocks.size > loop.blocks.size && other.blocks.has(loop.header)) {
        depth += 1;
      }
    }

    return {
      header: loop.header,
      latches: loop.latches,
      blocks: Array.from(loop.blocks).sort(),
      exitBlocks: Array.from(exitBlocks).sort(),
      preheaderCandidates,
      depth,
    };
  });

  loops.sort((a, b) => a.depth - b.depth || a.header.localeCompare(b.header));
  return loops;
}

/**
 * Identify loop-invariant instructions inside a natural loop using fixed-point marking.
 * An instruction is invariant if it is pure (assign/binop/copy with dest) and every variable
 * operand is either defined strictly outside the loop or defined by another loop-invariant instruction.
 */
export function findLicmCandidates(cfg: DataflowCfg, loop: NaturalLoop): LicmReport {
  const blockMap = new Map<string, BasicBlockCfg>();
  for (const b of cfg.blocks) blockMap.set(b.id, b);
  const loopSet = new Set<string>(loop.blocks);

  const defsInLoop = new Map<string, number>();
  const defInstrsInLoop = new Map<string, IrInstr[]>();
  const invariantInstrIds = new Set<string>();
  const invariantDefs = new Set<string>();

  for (const bid of loop.blocks) {
    const block = blockMap.get(bid);
    if (!block) continue;
    for (const instr of block.instructions) {
      if (instr.dest && isVariableName(instr.dest)) {
        defsInLoop.set(instr.dest, (defsInLoop.get(instr.dest) ?? 0) + 1);
        let list = defInstrsInLoop.get(instr.dest);
        if (!list) {
          list = [];
          defInstrsInLoop.set(instr.dest, list);
        }
        list.push(instr);
      }
    }
  }

  const dom = computeDominatorSets(cfg);
  const dominatesAllExits = (blockId: string): boolean =>
    loop.exitBlocks.every((ex) => (dom.get(ex) ?? new Set<string>()).has(blockId));

  const candidates: LicmCandidate[] = [];
  let changed = true;

  while (changed) {
    changed = false;
    for (const bid of loop.blocks) {
      const block = blockMap.get(bid);
      if (!block) continue;
      for (const instr of block.instructions) {
        if (invariantInstrIds.has(instr.id)) continue;
        if (instr.op !== "assign" && instr.op !== "binop" && instr.op !== "copy") continue;
        if (!instr.dest || !isVariableName(instr.dest)) continue;
        if ((defsInLoop.get(instr.dest) ?? 0) !== 1) continue;

        const argsInvariant = instr.args.every((arg) => {
          if (!isVariableName(arg)) return true;
          if (!defsInLoop.has(arg)) return true;
          return invariantDefs.has(arg);
        });
        if (!argsInvariant) continue;

        invariantInstrIds.add(instr.id);
        invariantDefs.add(instr.dest);
        const safeHoist = dominatesAllExits(bid);
        candidates.push({
          blockId: bid,
          instrId: instr.id,
          dest: instr.dest,
          reason: safeHoist
            ? "operands invariant and block dominates all loop exits"
            : "operands invariant (speculative hoist; does not dominate all exits)",
        });
        changed = true;
      }
    }
  }

  const hoistedIds = candidates
    .filter((c) => dominatesAllExits(c.blockId))
    .map((c) => c.instrId);

  return {
    loopHeader: loop.header,
    candidates,
    hoistedIds,
  };
}
