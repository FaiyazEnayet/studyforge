/**
 * Generic iterative dataflow analysis framework with concrete implementations
 * for live variables, reaching definitions, and available expressions.
 */

export interface IrInstr {
  readonly id: string;
  readonly op: "assign" | "binop" | "copy" | "branch" | "return";
  readonly dest?: string;
  readonly args: readonly string[];
  readonly exprKey?: string;
}

export interface BasicBlockCfg {
  readonly id: string;
  readonly instructions: readonly IrInstr[];
  readonly preds: readonly string[];
  readonly succs: readonly string[];
}

export interface DataflowCfg {
  readonly entry: string;
  readonly blocks: readonly BasicBlockCfg[];
}

export interface DataflowResult {
  readonly inSets: Map<string, Set<string>>;
  readonly outSets: Map<string, Set<string>>;
  readonly iterations: number;
}

export interface DataflowSpec {
  readonly direction: "forward" | "backward";
  readonly meet: "union" | "intersection";
  readonly boundaryValue: Set<string>;
  readonly universe: Set<string>;
  readonly transfer: (block: BasicBlockCfg, input: Set<string>) => Set<string>;
}

function setEquals(a: Set<string>, b: Set<string>): boolean {
  if (a.size !== b.size) return false;
  for (const x of a) {
    if (!b.has(x)) return false;
  }
  return true;
}

function setUnion(a: Set<string>, b: Set<string>): Set<string> {
  const out = new Set<string>(a);
  for (const x of b) out.add(x);
  return out;
}

function setIntersection(a: Set<string>, b: Set<string>): Set<string> {
  const out = new Set<string>();
  for (const x of a) {
    if (b.has(x)) out.add(x);
  }
  return out;
}

function isVariableName(token: string): boolean {
  return /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(token);
}

/**
 * Run a generic monotone worklist dataflow analysis to fixed point.
 */
export function runDataflowAnalysis(cfg: DataflowCfg, spec: DataflowSpec): DataflowResult {
  const blockMap = new Map<string, BasicBlockCfg>();
  for (const b of cfg.blocks) blockMap.set(b.id, b);

  const inSets = new Map<string, Set<string>>();
  const outSets = new Map<string, Set<string>>();

  const initSet = (): Set<string> =>
    spec.meet === "union" ? new Set<string>() : new Set<string>(spec.universe);

  for (const b of cfg.blocks) {
    inSets.set(b.id, initSet());
    outSets.set(b.id, initSet());
  }

  if (spec.direction === "forward") {
    inSets.set(cfg.entry, new Set<string>(spec.boundaryValue));
  } else {
    for (const b of cfg.blocks) {
      if (b.succs.length === 0) {
        outSets.set(b.id, new Set<string>(spec.boundaryValue));
      }
    }
  }

  const worklist = cfg.blocks.map((b) => b.id);
  const inQueue = new Set<string>(worklist);
  let iterations = 0;

  while (worklist.length > 0) {
    iterations += 1;
    const id = worklist.shift()!;
    inQueue.delete(id);
    const block = blockMap.get(id);
    if (!block) continue;

    if (spec.direction === "forward") {
      let input: Set<string>;
      if (id === cfg.entry && block.preds.length === 0) {
        input = new Set<string>(spec.boundaryValue);
      } else if (block.preds.length === 0) {
        input = initSet();
      } else {
        input = new Set<string>(outSets.get(block.preds[0]!) ?? initSet());
        for (let i = 1; i < block.preds.length; i += 1) {
          const pOut = outSets.get(block.preds[i]!) ?? initSet();
          input = spec.meet === "union" ? setUnion(input, pOut) : setIntersection(input, pOut);
        }
        if (id === cfg.entry) {
          input =
            spec.meet === "union"
              ? setUnion(input, spec.boundaryValue)
              : setIntersection(input, spec.boundaryValue);
        }
      }

      inSets.set(id, input);
      const output = spec.transfer(block, input);
      const prevOut = outSets.get(id)!;
      if (!setEquals(prevOut, output)) {
        outSets.set(id, output);
        for (const s of block.succs) {
          if (!inQueue.has(s)) {
            inQueue.add(s);
            worklist.push(s);
          }
        }
      }
    } else {
      let output: Set<string>;
      if (block.succs.length === 0) {
        output = new Set<string>(spec.boundaryValue);
      } else {
        output = new Set<string>(inSets.get(block.succs[0]!) ?? initSet());
        for (let i = 1; i < block.succs.length; i += 1) {
          const sIn = inSets.get(block.succs[i]!) ?? initSet();
          output = spec.meet === "union" ? setUnion(output, sIn) : setIntersection(output, sIn);
        }
      }

      outSets.set(id, output);
      const input = spec.transfer(block, output);
      const prevIn = inSets.get(id)!;
      if (!setEquals(prevIn, input)) {
        inSets.set(id, input);
        for (const p of block.preds) {
          if (!inQueue.has(p)) {
            inQueue.add(p);
            worklist.push(p);
          }
        }
      }
    }
  }

  return { inSets, outSets, iterations };
}

/**
 * Backward may-analysis: Live Variables.
 */
export function analyzeLiveness(cfg: DataflowCfg): DataflowResult {
  const useDef = new Map<string, { use: Set<string>; def: Set<string> }>();
  for (const b of cfg.blocks) {
    const use = new Set<string>();
    const def = new Set<string>();
    for (const instr of b.instructions) {
      for (const arg of instr.args) {
        if (isVariableName(arg) && !def.has(arg)) {
          use.add(arg);
        }
      }
      if (instr.dest && isVariableName(instr.dest)) {
        def.add(instr.dest);
      }
    }
    useDef.set(b.id, { use, def });
  }

  return runDataflowAnalysis(cfg, {
    direction: "backward",
    meet: "union",
    boundaryValue: new Set<string>(),
    universe: new Set<string>(),
    transfer: (block, outSet) => {
      const { use, def } = useDef.get(block.id)!;
      const result = new Set<string>(use);
      for (const v of outSet) {
        if (!def.has(v)) result.add(v);
      }
      return result;
    },
  });
}

/**
 * Forward may-analysis: Reaching Definitions (keyed by instruction id).
 */
export function analyzeReachingDefinitions(cfg: DataflowCfg): DataflowResult {
  const defsByVar = new Map<string, Set<string>>();
  for (const b of cfg.blocks) {
    for (const instr of b.instructions) {
      if (instr.dest && isVariableName(instr.dest)) {
        let s = defsByVar.get(instr.dest);
        if (!s) {
          s = new Set<string>();
          defsByVar.set(instr.dest, s);
        }
        s.add(instr.id);
      }
    }
  }

  const genKill = new Map<string, { gen: Set<string>; kill: Set<string> }>();
  for (const b of cfg.blocks) {
    const gen = new Set<string>();
    const kill = new Set<string>();
    for (const instr of b.instructions) {
      if (instr.dest && isVariableName(instr.dest)) {
        const allDefs = defsByVar.get(instr.dest) ?? new Set<string>();
        for (const d of allDefs) {
          kill.add(d);
          gen.delete(d);
        }
        gen.add(instr.id);
      }
    }
    genKill.set(b.id, { gen, kill });
  }

  return runDataflowAnalysis(cfg, {
    direction: "forward",
    meet: "union",
    boundaryValue: new Set<string>(),
    universe: new Set<string>(),
    transfer: (block, inSet) => {
      const { gen, kill } = genKill.get(block.id)!;
      const result = new Set<string>();
      for (const d of inSet) {
        if (!kill.has(d)) result.add(d);
      }
      for (const g of gen) result.add(g);
      return result;
    },
  });
}

/**
 * Forward must-analysis: Available Expressions (using instr.exprKey).
 */
export function analyzeAvailableExpressions(cfg: DataflowCfg): DataflowResult {
  const universe = new Set<string>();
  const exprVars = new Map<string, Set<string>>();

  for (const b of cfg.blocks) {
    for (const instr of b.instructions) {
      if (instr.exprKey) {
        universe.add(instr.exprKey);
        const vars = new Set<string>();
        for (const arg of instr.args) {
          if (isVariableName(arg)) vars.add(arg);
        }
        exprVars.set(instr.exprKey, vars);
      }
    }
  }

  const genKill = new Map<string, { gen: Set<string>; kill: Set<string> }>();
  for (const b of cfg.blocks) {
    const gen = new Set<string>();
    const kill = new Set<string>();
    for (const instr of b.instructions) {
      if (instr.exprKey) {
        gen.add(instr.exprKey);
      }
      if (instr.dest && isVariableName(instr.dest)) {
        for (const [ek, vars] of exprVars.entries()) {
          if (vars.has(instr.dest)) {
            kill.add(ek);
            gen.delete(ek);
          }
        }
      }
    }
    genKill.set(b.id, { gen, kill });
  }

  return runDataflowAnalysis(cfg, {
    direction: "forward",
    meet: "intersection",
    boundaryValue: new Set<string>(),
    universe,
    transfer: (block, inSet) => {
      const { gen, kill } = genKill.get(block.id)!;
      const result = new Set<string>();
      for (const ek of inSet) {
        if (!kill.has(ek)) result.add(ek);
      }
      for (const g of gen) result.add(g);
      return result;
    },
  });
}

/**
 * Helper to format a dataflow result map into sorted string arrays for inspection/testing.
 */
export function snapshotDataflowSets(map: Map<string, Set<string>>): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  const keys = Array.from(map.keys()).sort();
  for (const k of keys) {
    out[k] = Array.from(map.get(k) ?? []).sort();
  }
  return out;
}
