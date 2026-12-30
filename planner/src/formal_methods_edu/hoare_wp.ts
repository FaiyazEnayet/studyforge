/**
 * Hoare logic weakest-precondition (wp) calculus and verification condition
 * generator for an imperative guarded-command AST.
 */

export type AExpr =
  | { readonly kind: "num"; readonly value: number }
  | { readonly kind: "var"; readonly name: string }
  | { readonly kind: "bin"; readonly op: "+" | "-" | "*"; readonly left: AExpr; readonly right: AExpr };

export type BExpr =
  | { readonly kind: "bool"; readonly value: boolean }
  | { readonly kind: "not"; readonly sub: BExpr }
  | { readonly kind: "and"; readonly left: BExpr; readonly right: BExpr }
  | { readonly kind: "or"; readonly left: BExpr; readonly right: BExpr }
  | { readonly kind: "implies"; readonly left: BExpr; readonly right: BExpr }
  | {
      readonly kind: "cmp";
      readonly op: "=" | "!=" | "<" | "<=" | ">" | ">=";
      readonly left: AExpr;
      readonly right: AExpr;
    };

export type HoareStmt =
  | { readonly kind: "skip" }
  | { readonly kind: "assign"; readonly target: string; readonly expr: AExpr }
  | { readonly kind: "seq"; readonly first: HoareStmt; readonly second: HoareStmt }
  | { readonly kind: "if"; readonly cond: BExpr; readonly thenBranch: HoareStmt; readonly elseBranch: HoareStmt }
  | { readonly kind: "while"; readonly cond: BExpr; readonly invariant: BExpr; readonly body: HoareStmt };

export interface VerificationCondition {
  readonly label: string;
  readonly formula: BExpr;
  readonly valid: boolean;
  readonly counterexample?: Readonly<Record<string, number>>;
}

export interface HoareVerificationReport {
  readonly precondition: BExpr;
  readonly postcondition: BExpr;
  readonly weakestPrecondition: BExpr;
  readonly allValid: boolean;
  readonly conditions: readonly VerificationCondition[];
}

export const ae = {
  num: (value: number): AExpr => ({ kind: "num", value }),
  v: (name: string): AExpr => ({ kind: "var", name }),
  add: (left: AExpr, right: AExpr): AExpr => ({ kind: "bin", op: "+", left, right }),
  sub: (left: AExpr, right: AExpr): AExpr => ({ kind: "bin", op: "-", left, right }),
  mul: (left: AExpr, right: AExpr): AExpr => ({ kind: "bin", op: "*", left, right }),
};

export const be = {
  bool: (value: boolean): BExpr => ({ kind: "bool", value }),
  not: (sub: BExpr): BExpr => ({ kind: "not", sub }),
  and: (left: BExpr, right: BExpr): BExpr => ({ kind: "and", left, right }),
  or: (left: BExpr, right: BExpr): BExpr => ({ kind: "or", left, right }),
  implies: (left: BExpr, right: BExpr): BExpr => ({ kind: "implies", left, right }),
  cmp: (
    op: "=" | "!=" | "<" | "<=" | ">" | ">=",
    left: AExpr,
    right: AExpr
  ): BExpr => ({ kind: "cmp", op, left, right }),
};

export const stmt = {
  skip: (): HoareStmt => ({ kind: "skip" }),
  assign: (target: string, expr: AExpr): HoareStmt => ({ kind: "assign", target, expr }),
  seq: (first: HoareStmt, second: HoareStmt): HoareStmt => ({ kind: "seq", first, second }),
  ifElse: (cond: BExpr, thenBranch: HoareStmt, elseBranch: HoareStmt): HoareStmt => ({
    kind: "if",
    cond,
    thenBranch,
    elseBranch,
  }),
  whileLoop: (cond: BExpr, invariant: BExpr, body: HoareStmt): HoareStmt => ({
    kind: "while",
    cond,
    invariant,
    body,
  }),
};

export function substituteAExpr(expr: AExpr, varName: string, replacement: AExpr): AExpr {
  switch (expr.kind) {
    case "num":
      return expr;
    case "var":
      return expr.name === varName ? replacement : expr;
    case "bin":
      return {
        kind: "bin",
        op: expr.op,
        left: substituteAExpr(expr.left, varName, replacement),
        right: substituteAExpr(expr.right, varName, replacement),
      };
  }
}

export function substituteBExpr(formula: BExpr, varName: string, replacement: AExpr): BExpr {
  switch (formula.kind) {
    case "bool":
      return formula;
    case "not":
      return be.not(substituteBExpr(formula.sub, varName, replacement));
    case "and":
      return be.and(
        substituteBExpr(formula.left, varName, replacement),
        substituteBExpr(formula.right, varName, replacement)
      );
    case "or":
      return be.or(
        substituteBExpr(formula.left, varName, replacement),
        substituteBExpr(formula.right, varName, replacement)
      );
    case "implies":
      return be.implies(
        substituteBExpr(formula.left, varName, replacement),
        substituteBExpr(formula.right, varName, replacement)
      );
    case "cmp":
      return be.cmp(
        formula.op,
        substituteAExpr(formula.left, varName, replacement),
        substituteAExpr(formula.right, varName, replacement)
      );
  }
}

export function evalAExpr(expr: AExpr, env: Readonly<Record<string, number>>): number {
  switch (expr.kind) {
    case "num":
      return expr.value;
    case "var":
      return env[expr.name] ?? 0;
    case "bin": {
      const l = evalAExpr(expr.left, env);
      const r = evalAExpr(expr.right, env);
      if (expr.op === "+") return l + r;
      if (expr.op === "-") return l - r;
      return l * r;
    }
  }
}

export function evalBExpr(formula: BExpr, env: Readonly<Record<string, number>>): boolean {
  switch (formula.kind) {
    case "bool":
      return formula.value;
    case "not":
      return !evalBExpr(formula.sub, env);
    case "and":
      return evalBExpr(formula.left, env) && evalBExpr(formula.right, env);
    case "or":
      return evalBExpr(formula.left, env) || evalBExpr(formula.right, env);
    case "implies":
      return !evalBExpr(formula.left, env) || evalBExpr(formula.right, env);
    case "cmp": {
      const l = evalAExpr(formula.left, env);
      const r = evalAExpr(formula.right, env);
      switch (formula.op) {
        case "=":
          return l === r;
        case "!=":
          return l !== r;
        case "<":
          return l < r;
        case "<=":
          return l <= r;
        case ">":
          return l > r;
        case ">=":
          return l >= r;
      }
    }
  }
}

function collectVarsA(expr: AExpr, out: Set<string>): void {
  if (expr.kind === "var") out.add(expr.name);
  else if (expr.kind === "bin") {
    collectVarsA(expr.left, out);
    collectVarsA(expr.right, out);
  }
}

function collectVarsB(formula: BExpr, out: Set<string>): void {
  switch (formula.kind) {
    case "bool":
      return;
    case "not":
      collectVarsB(formula.sub, out);
      return;
    case "and":
    case "or":
    case "implies":
      collectVarsB(formula.left, out);
      collectVarsB(formula.right, out);
      return;
    case "cmp":
      collectVarsA(formula.left, out);
      collectVarsA(formula.right, out);
      return;
  }
}

/**
 * Compute Dijkstra's weakest precondition wp(S, Q) and collect loop VCs.
 */
export function computeWp(
  program: HoareStmt,
  post: BExpr,
  sideVcs: Array<{ label: string; formula: BExpr }> = []
): BExpr {
  switch (program.kind) {
    case "skip":
      return post;
    case "assign":
      return substituteBExpr(post, program.target, program.expr);
    case "seq": {
      const mid = computeWp(program.second, post, sideVcs);
      return computeWp(program.first, mid, sideVcs);
    }
    case "if": {
      const wpThen = computeWp(program.thenBranch, post, sideVcs);
      const wpElse = computeWp(program.elseBranch, post, sideVcs);
      return be.and(be.implies(program.cond, wpThen), be.implies(be.not(program.cond), wpElse));
    }
    case "while": {
      const wpBody = computeWp(program.body, program.invariant, sideVcs);
      sideVcs.push({
        label: "loop_preservation",
        formula: be.implies(be.and(program.invariant, program.cond), wpBody),
      });
      sideVcs.push({
        label: "loop_exit",
        formula: be.implies(be.and(program.invariant, be.not(program.cond)), post),
      });
      return program.invariant;
    }
  }
}

/**
 * Check validity of a boolean formula over a bounded integer domain.
 * Returns the first counterexample assignment if any exists.
 */
export function checkBoundedValidity(
  formula: BExpr,
  minVal = -4,
  maxVal = 6
): { valid: boolean; counterexample?: Record<string, number> } {
  const varsSet = new Set<string>();
  collectVarsB(formula, varsSet);
  const vars = Array.from(varsSet).sort();
  if (vars.length === 0) {
    return { valid: evalBExpr(formula, {}) };
  }

  const env: Record<string, number> = {};
  const search = (idx: number): Record<string, number> | undefined => {
    if (idx === vars.length) {
      return evalBExpr(formula, env) ? undefined : { ...env };
    }
    const name = vars[idx]!;
    for (let v = minVal; v <= maxVal; v++) {
      env[name] = v;
      const cex = search(idx + 1);
      if (cex !== undefined) return cex;
    }
    return undefined;
  };

  const counterexample = search(0);
  return { valid: counterexample === undefined, counterexample };
}

/**
 * Verify a Hoare triple {P} S {Q} via wp calculus and bounded integer VC checking.
 */
export function verifyHoareTriple(
  pre: BExpr,
  program: HoareStmt,
  post: BExpr,
  domain: { minVal: number; maxVal: number } = { minVal: -4, maxVal: 6 }
): HoareVerificationReport {
  const rawSideVcs: Array<{ label: string; formula: BExpr }> = [];
  const weakestPrecondition = computeWp(program, post, rawSideVcs);
  const allRaw: Array<{ label: string; formula: BExpr }> = [
    { label: "precondition_implies_wp", formula: be.implies(pre, weakestPrecondition) },
    ...rawSideVcs,
  ];

  const conditions: VerificationCondition[] = allRaw.map((vc) => {
    const checked = checkBoundedValidity(vc.formula, domain.minVal, domain.maxVal);
    return {
      label: vc.label,
      formula: vc.formula,
      valid: checked.valid,
      counterexample: checked.counterexample,
    };
  });

  return {
    precondition: pre,
    postcondition: post,
    weakestPrecondition,
    allValid: conditions.every((c) => c.valid),
    conditions,
  };
}
