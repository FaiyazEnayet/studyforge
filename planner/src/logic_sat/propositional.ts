export type PropFormula =
  | { readonly kind: "var"; readonly name: string }
  | { readonly kind: "not"; readonly operand: PropFormula }
  | { readonly kind: "and"; readonly left: PropFormula; readonly right: PropFormula }
  | { readonly kind: "or"; readonly left: PropFormula; readonly right: PropFormula }
  | { readonly kind: "implies"; readonly left: PropFormula; readonly right: PropFormula }
  | { readonly kind: "iff"; readonly left: PropFormula; readonly right: PropFormula };

export function evaluateProp(
  formula: PropFormula,
  env: Readonly<Record<string, boolean>>,
): boolean {
  switch (formula.kind) {
    case "var":
      return Boolean(env[formula.name]);
    case "not":
      return !evaluateProp(formula.operand, env);
    case "and":
      return evaluateProp(formula.left, env) && evaluateProp(formula.right, env);
    case "or":
      return evaluateProp(formula.left, env) || evaluateProp(formula.right, env);
    case "implies":
      return !evaluateProp(formula.left, env) || evaluateProp(formula.right, env);
    case "iff":
      return evaluateProp(formula.left, env) === evaluateProp(formula.right, env);
  }
}

export function collectPropVars(formula: PropFormula, out = new Set<string>()): string[] {
  if (formula.kind === "var") out.add(formula.name);
  else if (formula.kind === "not") collectPropVars(formula.operand, out);
  else {
    collectPropVars(formula.left, out);
    collectPropVars(formula.right, out);
  }
  return Array.from(out).sort();
}

export interface TruthTableRow {
  readonly env: Record<string, boolean>;
  readonly value: boolean;
}

export function buildTruthTable(formula: PropFormula): {
  vars: string[];
  rows: TruthTableRow[];
  isTautology: boolean;
  isSatisfiable: boolean;
} {
  const vars = collectPropVars(formula);
  const total = 1 << vars.length;
  const rows: TruthTableRow[] = [];
  let trueCount = 0;

  for (let mask = 0; mask < total; mask += 1) {
    const env: Record<string, boolean> = {};
    for (let i = 0; i < vars.length; i += 1) {
      env[vars[i]!] = Boolean((mask >> (vars.length - 1 - i)) & 1);
    }
    const value = evaluateProp(formula, env);
    if (value) trueCount += 1;
    rows.push({ env, value });
  }

  return {
    vars,
    rows,
    isTautology: trueCount === total,
    isSatisfiable: trueCount > 0,
  };
}

export function eliminateImplications(f: PropFormula): PropFormula {
  switch (f.kind) {
    case "var":
      return f;
    case "not":
      return { kind: "not", operand: eliminateImplications(f.operand) };
    case "and":
      return { kind: "and", left: eliminateImplications(f.left), right: eliminateImplications(f.right) };
    case "or":
      return { kind: "or", left: eliminateImplications(f.left), right: eliminateImplications(f.right) };
    case "implies":
      return {
        kind: "or",
        left: { kind: "not", operand: eliminateImplications(f.left) },
        right: eliminateImplications(f.right),
      };
    case "iff": {
      const l = eliminateImplications(f.left);
      const r = eliminateImplications(f.right);
      return {
        kind: "and",
        left: { kind: "or", left: { kind: "not", operand: l }, right: r },
        right: { kind: "or", left: { kind: "not", operand: r }, right: l },
      };
    }
  }
}

export function toNnf(f: PropFormula): PropFormula {
  const clean = eliminateImplications(f);
  if (clean.kind === "var") return clean;
  if (clean.kind === "and") return { kind: "and", left: toNnf(clean.left), right: toNnf(clean.right) };
  if (clean.kind === "or") return { kind: "or", left: toNnf(clean.left), right: toNnf(clean.right) };
  if (clean.kind === "not") {
    const inner = clean.operand;
    if (inner.kind === "var") return clean;
    if (inner.kind === "not") return toNnf(inner.operand);
    if (inner.kind === "and") {
      return {
        kind: "or",
        left: toNnf({ kind: "not", operand: inner.left }),
        right: toNnf({ kind: "not", operand: inner.right }),
      };
    }
    if (inner.kind === "or") {
      return {
        kind: "and",
        left: toNnf({ kind: "not", operand: inner.left }),
        right: toNnf({ kind: "not", operand: inner.right }),
      };
    }
  }
  return clean;
}

export type Literal = string; // "x" or "!x"
export type CnfClause = Literal[];

function distributeOr(a: CnfClause[], b: CnfClause[]): CnfClause[] {
  const out: CnfClause[] = [];
  for (const ca of a) {
    for (const cb of b) {
      out.push(Array.from(new Set([...ca, ...cb])));
    }
  }
  return out;
}

export function toCnfClauses(formula: PropFormula): CnfClause[] {
  const nnf = toNnf(formula);
  const convert = (f: PropFormula): CnfClause[] => {
    if (f.kind === "var") return [[f.name]];
    if (f.kind === "not" && f.operand.kind === "var") return [[`!${f.operand.name}`]];
    if (f.kind === "and") return [...convert(f.left), ...convert(f.right)];
    if (f.kind === "or") return distributeOr(convert(f.left), convert(f.right));
    throw new Error(`Unexpected formula node in NNF: ${f.kind}`);
  };
  return convert(nnf);
}

export function formatPropFormula(f: PropFormula): string {
  switch (f.kind) {
    case "var":
      return f.name;
    case "not":
      return `!${formatPropFormula(f.operand)}`;
    case "and":
      return `(${formatPropFormula(f.left)} & ${formatPropFormula(f.right)})`;
    case "or":
      return `(${formatPropFormula(f.left)} | ${formatPropFormula(f.right)})`;
    case "implies":
      return `(${formatPropFormula(f.left)} -> ${formatPropFormula(f.right)})`;
    case "iff":
      return `(${formatPropFormula(f.left)} <-> ${formatPropFormula(f.right)})`;
  }
}
