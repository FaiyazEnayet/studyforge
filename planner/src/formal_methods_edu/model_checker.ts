/**
 * Temporal logic model checker for Kripke structures.
 *
 * Implements explicit-state Computation Tree Logic (CTL) model checking
 * (atom, not, and, or, implies, EX, AX, EF, AF, EG, AG, EU, AU) with
 * fixed-point iteration and witness/counterexample path extraction.
 */

export interface KripkeStructure {
  readonly states: readonly string[];
  readonly initialStates: readonly string[];
  readonly transitions: Readonly<Record<string, readonly string[]>>;
  readonly labels: Readonly<Record<string, readonly string[]>>;
}

export type CtlFormula =
  | { readonly kind: "true" }
  | { readonly kind: "false" }
  | { readonly kind: "atom"; readonly name: string }
  | { readonly kind: "not"; readonly sub: CtlFormula }
  | { readonly kind: "and"; readonly left: CtlFormula; readonly right: CtlFormula }
  | { readonly kind: "or"; readonly left: CtlFormula; readonly right: CtlFormula }
  | { readonly kind: "implies"; readonly left: CtlFormula; readonly right: CtlFormula }
  | { readonly kind: "EX"; readonly sub: CtlFormula }
  | { readonly kind: "AX"; readonly sub: CtlFormula }
  | { readonly kind: "EF"; readonly sub: CtlFormula }
  | { readonly kind: "AF"; readonly sub: CtlFormula }
  | { readonly kind: "EG"; readonly sub: CtlFormula }
  | { readonly kind: "AG"; readonly sub: CtlFormula }
  | { readonly kind: "EU"; readonly left: CtlFormula; readonly right: CtlFormula }
  | { readonly kind: "AU"; readonly left: CtlFormula; readonly right: CtlFormula };

export interface ModelCheckResult {
  readonly holds: boolean;
  readonly satisfyingStates: readonly string[];
  readonly failingInitialStates: readonly string[];
  readonly witnessTrace?: readonly string[];
}

export const ctl = {
  TRUE: { kind: "true" } as CtlFormula,
  FALSE: { kind: "false" } as CtlFormula,
  atom: (name: string): CtlFormula => ({ kind: "atom", name }),
  not: (sub: CtlFormula): CtlFormula => ({ kind: "not", sub }),
  and: (left: CtlFormula, right: CtlFormula): CtlFormula => ({ kind: "and", left, right }),
  or: (left: CtlFormula, right: CtlFormula): CtlFormula => ({ kind: "or", left, right }),
  implies: (left: CtlFormula, right: CtlFormula): CtlFormula => ({ kind: "implies", left, right }),
  EX: (sub: CtlFormula): CtlFormula => ({ kind: "EX", sub }),
  AX: (sub: CtlFormula): CtlFormula => ({ kind: "AX", sub }),
  EF: (sub: CtlFormula): CtlFormula => ({ kind: "EF", sub }),
  AF: (sub: CtlFormula): CtlFormula => ({ kind: "AF", sub }),
  EG: (sub: CtlFormula): CtlFormula => ({ kind: "EG", sub }),
  AG: (sub: CtlFormula): CtlFormula => ({ kind: "AG", sub }),
  EU: (left: CtlFormula, right: CtlFormula): CtlFormula => ({ kind: "EU", left, right }),
  AU: (left: CtlFormula, right: CtlFormula): CtlFormula => ({ kind: "AU", left, right }),
};

function setEquals(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) return false;
  for (const item of a) {
    if (!b.has(item)) return false;
  }
  return true;
}

function preExists(model: KripkeStructure, target: ReadonlySet<string>): Set<string> {
  const result = new Set<string>();
  for (const s of model.states) {
    const nexts = model.transitions[s] ?? [];
    for (const nxt of nexts) {
      if (target.has(nxt)) {
        result.add(s);
        break;
      }
    }
  }
  return result;
}

function preAll(model: KripkeStructure, target: ReadonlySet<string>): Set<string> {
  const result = new Set<string>();
  for (const s of model.states) {
    const nexts = model.transitions[s] ?? [];
    if (nexts.length === 0) continue;
    let allIn = true;
    for (const nxt of nexts) {
      if (!target.has(nxt)) {
        allIn = false;
        break;
      }
    }
    if (allIn) result.add(s);
  }
  return result;
}

/**
 * Compute the exact set of states satisfying a CTL formula via fixed points.
 */
export function evaluateCtl(model: KripkeStructure, formula: CtlFormula): Set<string> {
  switch (formula.kind) {
    case "true":
      return new Set(model.states);
    case "false":
      return new Set();
    case "atom": {
      const sat = new Set<string>();
      for (const s of model.states) {
        if ((model.labels[s] ?? []).includes(formula.name)) {
          sat.add(s);
        }
      }
      return sat;
    }
    case "not": {
      const inner = evaluateCtl(model, formula.sub);
      const sat = new Set<string>();
      for (const s of model.states) {
        if (!inner.has(s)) sat.add(s);
      }
      return sat;
    }
    case "and": {
      const l = evaluateCtl(model, formula.left);
      const r = evaluateCtl(model, formula.right);
      const sat = new Set<string>();
      for (const s of l) {
        if (r.has(s)) sat.add(s);
      }
      return sat;
    }
    case "or": {
      const l = evaluateCtl(model, formula.left);
      const r = evaluateCtl(model, formula.right);
      return new Set([...l, ...r]);
    }
    case "implies": {
      const l = evaluateCtl(model, formula.left);
      const r = evaluateCtl(model, formula.right);
      const sat = new Set<string>();
      for (const s of model.states) {
        if (!l.has(s) || r.has(s)) sat.add(s);
      }
      return sat;
    }
    case "EX": {
      const sub = evaluateCtl(model, formula.sub);
      return preExists(model, sub);
    }
    case "AX": {
      const sub = evaluateCtl(model, formula.sub);
      return preAll(model, sub);
    }
    case "EF": {
      // Least fixed point: EF p = lfp Z. p v EX Z
      let z = evaluateCtl(model, formula.sub);
      while (true) {
        const pre = preExists(model, z);
        const next = new Set([...z, ...pre]);
        if (setEquals(next, z)) return z;
        z = next;
      }
    }
    case "AF": {
      // Least fixed point: AF p = lfp Z. p v AX Z
      let z = evaluateCtl(model, formula.sub);
      while (true) {
        const pre = preAll(model, z);
        const next = new Set([...z, ...pre]);
        if (setEquals(next, z)) return z;
        z = next;
      }
    }
    case "EG": {
      // Greatest fixed point: EG p = gfp Z. p ^ EX Z
      let z = evaluateCtl(model, formula.sub);
      while (true) {
        const pre = preExists(model, z);
        const next = new Set<string>();
        for (const s of z) {
          if (pre.has(s)) next.add(s);
        }
        if (setEquals(next, z)) return z;
        z = next;
      }
    }
    case "AG": {
      // AG p = !EF(!p)
      const efNot = evaluateCtl(model, ctl.EF(ctl.not(formula.sub)));
      const sat = new Set<string>();
      for (const s of model.states) {
        if (!efNot.has(s)) sat.add(s);
      }
      return sat;
    }
    case "EU": {
      // Least fixed point: E[p U q] = lfp Z. q v (p ^ EX Z)
      const p = evaluateCtl(model, formula.left);
      let z = evaluateCtl(model, formula.right);
      while (true) {
        const pre = preExists(model, z);
        const next = new Set(z);
        for (const s of pre) {
          if (p.has(s)) next.add(s);
        }
        if (setEquals(next, z)) return z;
        z = next;
      }
    }
    case "AU": {
      // Least fixed point: A[p U q] = lfp Z. q v (p ^ AX Z)
      const p = evaluateCtl(model, formula.left);
      let z = evaluateCtl(model, formula.right);
      while (true) {
        const pre = preAll(model, z);
        const next = new Set(z);
        for (const s of pre) {
          if (p.has(s)) next.add(s);
        }
        if (setEquals(next, z)) return z;
        z = next;
      }
    }
  }
}

/**
 * Find the shortest finite trace from an initial state to any state in target.
 */
export function findReachabilityTrace(
  model: KripkeStructure,
  target: ReadonlySet<string>,
  starts?: readonly string[]
): string[] | undefined {
  const queue: string[] = [];
  const parent = new Map<string, string | null>();
  const startList = starts ?? model.initialStates;

  for (const s of startList) {
    if (!parent.has(s)) {
      parent.set(s, null);
      queue.push(s);
    }
  }

  while (queue.length > 0) {
    const current = queue.shift()!;
    if (target.has(current)) {
      const trace: string[] = [];
      let cursor: string | null = current;
      while (cursor !== null) {
        trace.push(cursor);
        cursor = parent.get(cursor) ?? null;
      }
      trace.reverse();
      return trace;
    }
    for (const nxt of model.transitions[current] ?? []) {
      if (!parent.has(nxt)) {
        parent.set(nxt, current);
        queue.push(nxt);
      }
    }
  }
  return undefined;
}

/**
 * Verify a CTL formula against all initial states of a Kripke structure.
 * For AG(p) failures, returns a counterexample trace reaching !p.
 */
export function checkCtl(model: KripkeStructure, formula: CtlFormula): ModelCheckResult {
  const sat = evaluateCtl(model, formula);
  const failingInitialStates = model.initialStates.filter((s) => !sat.has(s));
  const holds = failingInitialStates.length === 0;

  let witnessTrace: string[] | undefined;
  if (!holds && formula.kind === "AG") {
    const badStates = evaluateCtl(model, ctl.not(formula.sub));
    witnessTrace = findReachabilityTrace(model, badStates, failingInitialStates);
  } else if (holds && formula.kind === "EF") {
    const targetStates = evaluateCtl(model, formula.sub);
    witnessTrace = findReachabilityTrace(model, targetStates);
  }

  return {
    holds,
    satisfyingStates: Array.from(sat).sort(),
    failingInitialStates: failingInitialStates.sort(),
    witnessTrace,
  };
}

/**
 * Find all deadlock states (states with no outgoing transitions).
 */
export function findDeadlockStates(model: KripkeStructure): string[] {
  return model.states.filter((s) => (model.transitions[s] ?? []).length === 0).sort();
}

/**
 * Build a 2-process mutual exclusion Kripke structure (wait/crit protocol)
 * for verifying safety AG !(c1 && c2) and liveness AG(w1 -> AF c1).
 */
export function buildMutexKripke(): KripkeStructure {
  return {
    states: ["NN", "WN", "NW", "CN", "NC", "WC", "CW", "WW"],
    initialStates: ["NN"],
    transitions: {
      NN: ["WN", "NW"],
      WN: ["CN", "WW"],
      NW: ["NC", "WW"],
      WW: ["CW", "WC"],
      CN: ["NN", "CW"],
      NC: ["NN", "WC"],
      CW: ["NW"],
      WC: ["WN"],
    },
    labels: {
      NN: ["idle1", "idle2"],
      WN: ["w1", "idle2"],
      NW: ["idle1", "w2"],
      WW: ["w1", "w2"],
      CN: ["c1", "idle2"],
      NC: ["idle1", "c2"],
      CW: ["c1", "w2"],
      WC: ["w1", "c2"],
    },
  };
}

/**
 * Format a CTL formula into readable symbolic notation.
 */
export function formatCtl(formula: CtlFormula): string {
  switch (formula.kind) {
    case "true":
      return "true";
    case "false":
      return "false";
    case "atom":
      return formula.name;
    case "not":
      return `!${formatCtl(formula.sub)}`;
    case "and":
      return `(${formatCtl(formula.left)} & ${formatCtl(formula.right)})`;
    case "or":
      return `(${formatCtl(formula.left)} | ${formatCtl(formula.right)})`;
    case "implies":
      return `(${formatCtl(formula.left)} -> ${formatCtl(formula.right)})`;
    case "EU":
      return `E[${formatCtl(formula.left)} U ${formatCtl(formula.right)}]`;
    case "AU":
      return `A[${formatCtl(formula.left)} U ${formatCtl(formula.right)}]`;
    default:
      return `${formula.kind}(${formatCtl(formula.sub)})`;
  }
}
