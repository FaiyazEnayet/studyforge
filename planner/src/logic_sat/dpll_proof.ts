import type { CnfClause, Literal } from "./propositional.js";

function litVar(lit: Literal): string {
  return lit.startsWith("!") ? lit.slice(1) : lit;
}

function litSign(lit: Literal): boolean {
  return !lit.startsWith("!");
}

function negateLit(lit: Literal): Literal {
  return lit.startsWith("!") ? lit.slice(1) : `!${lit}`;
}

function simplifyClauses(clauses: CnfClause[], lit: Literal): CnfClause[] | null {
  const neg = negateLit(lit);
  const next: CnfClause[] = [];
  for (const clause of clauses) {
    if (clause.includes(lit)) continue;
    const filtered = clause.filter((l) => l !== neg);
    if (filtered.length === 0) return null;
    next.push(filtered);
  }
  return next;
}

export interface SatResult {
  readonly satisfiable: boolean;
  readonly assignment: Record<string, boolean> | null;
  readonly decisions: number;
}

export function solveDpll(initialClauses: ReadonlyArray<ReadonlyArray<Literal>>): SatResult {
  let decisions = 0;

  const dpll = (
    clauses: CnfClause[],
    assign: Record<string, boolean>,
  ): Record<string, boolean> | null => {
    let currClauses = clauses.map((c) => [...c]);
    const currAssign = { ...assign };

    // Unit propagation loop
    let propagated = true;
    while (propagated) {
      propagated = false;
      const unit = currClauses.find((c) => c.length === 1);
      if (unit) {
        const lit = unit[0]!;
        currAssign[litVar(lit)] = litSign(lit);
        const simplified = simplifyClauses(currClauses, lit);
        if (simplified === null) return null;
        currClauses = simplified;
        propagated = true;
      }
    }

    if (currClauses.length === 0) {
      return currAssign;
    }

    const firstLit = currClauses[0]?.[0];
    if (!firstLit) return null;
    const v = litVar(firstLit);

    decisions += 1;
    const tryTrue = simplifyClauses(currClauses, v);
    if (tryTrue !== null) {
      const res = dpll(tryTrue, { ...currAssign, [v]: true });
      if (res !== null) return res;
    }
    const tryFalse = simplifyClauses(currClauses, `!${v}`);
    if (tryFalse !== null) {
      const res = dpll(tryFalse, { ...currAssign, [v]: false });
      if (res !== null) return res;
    }
    return null;
  };

  const assignment = dpll(
    initialClauses.map((c) => [...c]),
    {},
  );
  return {
    satisfiable: assignment !== null,
    assignment,
    decisions,
  };
}

export interface ProofLine {
  readonly lineNumber: number;
  readonly formula: string;
  readonly rule: "premise" | "modus_ponens" | "and_intro" | "and_elim_l" | "and_elim_r" | "modus_tollens";
  readonly citations: readonly number[];
}

export function verifyNaturalDeductionProof(lines: ReadonlyArray<ProofLine>): {
  valid: boolean;
  error?: string;
} {
  const byLine = new Map<number, string>();

  for (const line of lines) {
    const f = line.formula.replace(/\s+/g, "");
    if (line.rule === "premise") {
      byLine.set(line.lineNumber, f);
      continue;
    }
    if (line.rule === "modus_ponens") {
      if (line.citations.length !== 2) return { valid: false, error: `Line ${line.lineNumber}: MP requires 2 citations` };
      const a = byLine.get(line.citations[0]!) ?? "";
      const b = byLine.get(line.citations[1]!) ?? "";
      const expectedImpl = `${a}->${f}`;
      const altImpl = `(${a}->${f})`;
      if (b !== expectedImpl && b !== altImpl) {
        return { valid: false, error: `Line ${line.lineNumber}: invalid modus ponens derivation` };
      }
      byLine.set(line.lineNumber, f);
    } else if (line.rule === "and_intro") {
      if (line.citations.length !== 2) return { valid: false, error: `Line ${line.lineNumber}: and_intro requires 2 citations` };
      const a = byLine.get(line.citations[0]!) ?? "";
      const b = byLine.get(line.citations[1]!) ?? "";
      if (f !== `${a}&${b}` && f !== `(${a}&${b})`) {
        return { valid: false, error: `Line ${line.lineNumber}: invalid and_intro derivation` };
      }
      byLine.set(line.lineNumber, f);
    } else if (line.rule === "and_elim_l" || line.rule === "and_elim_r") {
      if (line.citations.length !== 1) return { valid: false, error: `Line ${line.lineNumber}: and_elim requires 1 citation` };
      const src = (byLine.get(line.citations[0]!) ?? "").replace(/^\(|\)$/g, "");
      const parts = src.split("&");
      if (parts.length !== 2) return { valid: false, error: `Line ${line.lineNumber}: citation is not a conjunction` };
      const picked = line.rule === "and_elim_l" ? parts[0] : parts[1];
      if (picked !== f) {
        return { valid: false, error: `Line ${line.lineNumber}: invalid and_elim result` };
      }
      byLine.set(line.lineNumber, f);
    } else if (line.rule === "modus_tollens") {
      if (line.citations.length !== 2) return { valid: false, error: `Line ${line.lineNumber}: MT requires 2 citations` };
      const impl = (byLine.get(line.citations[0]!) ?? "").replace(/^\(|\)$/g, "");
      const negCons = byLine.get(line.citations[1]!) ?? "";
      const parts = impl.split("->");
      if (parts.length !== 2 || negCons !== `!${parts[1]}` || f !== `!${parts[0]}`) {
        return { valid: false, error: `Line ${line.lineNumber}: invalid modus tollens derivation` };
      }
      byLine.set(line.lineNumber, f);
    }
  }
  return { valid: true };
}
