export interface ElementInfo {
  readonly symbol: string;
  readonly name: string;
  readonly atomicNumber: number;
  readonly atomicMass: number;
}

export const PERIODIC_TABLE: Readonly<Record<string, ElementInfo>> = {
  H: { symbol: "H", name: "Hydrogen", atomicNumber: 1, atomicMass: 1.008 },
  He: { symbol: "He", name: "Helium", atomicNumber: 2, atomicMass: 4.0026 },
  Li: { symbol: "Li", name: "Lithium", atomicNumber: 3, atomicMass: 6.94 },
  Be: { symbol: "Be", name: "Beryllium", atomicNumber: 4, atomicMass: 9.0122 },
  B: { symbol: "B", name: "Boron", atomicNumber: 5, atomicMass: 10.81 },
  C: { symbol: "C", name: "Carbon", atomicNumber: 6, atomicMass: 12.011 },
  N: { symbol: "N", name: "Nitrogen", atomicNumber: 7, atomicMass: 14.007 },
  O: { symbol: "O", name: "Oxygen", atomicNumber: 8, atomicMass: 15.999 },
  F: { symbol: "F", name: "Fluorine", atomicNumber: 9, atomicMass: 18.998 },
  Ne: { symbol: "Ne", name: "Neon", atomicNumber: 10, atomicMass: 20.18 },
  Na: { symbol: "Na", name: "Sodium", atomicNumber: 11, atomicMass: 22.99 },
  Mg: { symbol: "Mg", name: "Magnesium", atomicNumber: 12, atomicMass: 24.305 },
  Al: { symbol: "Al", name: "Aluminum", atomicNumber: 13, atomicMass: 26.982 },
  Si: { symbol: "Si", name: "Silicon", atomicNumber: 14, atomicMass: 28.085 },
  P: { symbol: "P", name: "Phosphorus", atomicNumber: 15, atomicMass: 30.974 },
  S: { symbol: "S", name: "Sulfur", atomicNumber: 16, atomicMass: 32.06 },
  Cl: { symbol: "Cl", name: "Chlorine", atomicNumber: 17, atomicMass: 35.45 },
  Ar: { symbol: "Ar", name: "Argon", atomicNumber: 18, atomicMass: 39.948 },
  K: { symbol: "K", name: "Potassium", atomicNumber: 19, atomicMass: 39.098 },
  Ca: { symbol: "Ca", name: "Calcium", atomicNumber: 20, atomicMass: 40.078 },
  Ti: { symbol: "Ti", name: "Titanium", atomicNumber: 22, atomicMass: 47.867 },
  Cr: { symbol: "Cr", name: "Chromium", atomicNumber: 24, atomicMass: 51.996 },
  Mn: { symbol: "Mn", name: "Manganese", atomicNumber: 25, atomicMass: 54.938 },
  Fe: { symbol: "Fe", name: "Iron", atomicNumber: 26, atomicMass: 55.845 },
  Co: { symbol: "Co", name: "Cobalt", atomicNumber: 27, atomicMass: 58.933 },
  Ni: { symbol: "Ni", name: "Nickel", atomicNumber: 28, atomicMass: 58.693 },
  Cu: { symbol: "Cu", name: "Copper", atomicNumber: 29, atomicMass: 63.546 },
  Zn: { symbol: "Zn", name: "Zinc", atomicNumber: 30, atomicMass: 65.38 },
  Br: { symbol: "Br", name: "Bromine", atomicNumber: 35, atomicMass: 79.904 },
  Ag: { symbol: "Ag", name: "Silver", atomicNumber: 47, atomicMass: 107.868 },
  I: { symbol: "I", name: "Iodine", atomicNumber: 53, atomicMass: 126.904 },
  Ba: { symbol: "Ba", name: "Barium", atomicNumber: 56, atomicMass: 137.327 },
  Au: { symbol: "Au", name: "Gold", atomicNumber: 79, atomicMass: 196.967 },
  Pb: { symbol: "Pb", name: "Lead", atomicNumber: 82, atomicMass: 207.2 },
};

export function parseChemicalFormula(formula: string): Record<string, number> {
  const cleaned = formula.trim();
  if (!cleaned) {
    throw new Error("Chemical formula cannot be empty");
  }
  const stack: Array<Record<string, number>> = [{}];
  let i = 0;

  while (i < cleaned.length) {
    const ch = cleaned[i] ?? "";
    if (ch === "(" || ch === "[") {
      stack.push({});
      i += 1;
    } else if (ch === ")" || ch === "]") {
      i += 1;
      let numStr = "";
      while (i < cleaned.length && /\d/.test(cleaned[i] ?? "")) {
        numStr += cleaned[i] ?? "";
        i += 1;
      }
      const mult = numStr ? Number(numStr) : 1;
      if (stack.length < 2) {
        throw new Error(`Unmatched closing bracket in formula: ${formula}`);
      }
      const group = stack.pop()!;
      const top = stack[stack.length - 1]!;
      for (const [el, cnt] of Object.entries(group)) {
        top[el] = (top[el] ?? 0) + cnt * mult;
      }
    } else if (/[A-Z]/.test(ch)) {
      let el = ch;
      i += 1;
      while (i < cleaned.length && /[a-z]/.test(cleaned[i] ?? "")) {
        el += cleaned[i] ?? "";
        i += 1;
      }
      if (!PERIODIC_TABLE[el]) {
        throw new Error(`Unknown element symbol '${el}' in formula: ${formula}`);
      }
      let numStr = "";
      while (i < cleaned.length && /\d/.test(cleaned[i] ?? "")) {
        numStr += cleaned[i] ?? "";
        i += 1;
      }
      const count = numStr ? Number(numStr) : 1;
      const top = stack[stack.length - 1]!;
      top[el] = (top[el] ?? 0) + count;
    } else if (/\s/.test(ch)) {
      i += 1;
    } else {
      throw new Error(`Unexpected character '${ch}' in formula: ${formula}`);
    }
  }

  if (stack.length !== 1) {
    throw new Error(`Unclosed bracket in formula: ${formula}`);
  }
  return stack[0]!;
}

export function computeMolarMass(formula: string): number {
  const counts = parseChemicalFormula(formula);
  let total = 0;
  for (const [el, cnt] of Object.entries(counts)) {
    const info = PERIODIC_TABLE[el];
    if (!info) {
      throw new Error(`Unknown element: ${el}`);
    }
    total += info.atomicMass * cnt;
  }
  return Math.round(total * 10000) / 10000;
}

export function computeMassPercent(formula: string): Record<string, number> {
  const counts = parseChemicalFormula(formula);
  const molarMass = computeMolarMass(formula);
  const result: Record<string, number> = {};
  for (const [el, cnt] of Object.entries(counts)) {
    const info = PERIODIC_TABLE[el]!;
    result[el] = Math.round(((info.atomicMass * cnt) / molarMass) * 10000) / 100;
  }
  return result;
}

export interface EquationTerm {
  readonly formula: string;
  readonly coefficient: number;
}

export interface BalanceCheckResult {
  readonly balanced: boolean;
  readonly leftCounts: Record<string, number>;
  readonly rightCounts: Record<string, number>;
  readonly discrepancies: Array<{ element: string; left: number; right: number }>;
}

function sumSideCounts(terms: ReadonlyArray<EquationTerm>): Record<string, number> {
  const totals: Record<string, number> = {};
  for (const term of terms) {
    if (term.coefficient <= 0 || !Number.isInteger(term.coefficient)) {
      throw new Error(`Coefficient for ${term.formula} must be a positive integer`);
    }
    const counts = parseChemicalFormula(term.formula);
    for (const [el, cnt] of Object.entries(counts)) {
      totals[el] = (totals[el] ?? 0) + cnt * term.coefficient;
    }
  }
  return totals;
}

export function verifyBalancedEquation(
  reactants: ReadonlyArray<EquationTerm>,
  products: ReadonlyArray<EquationTerm>,
): BalanceCheckResult {
  const leftCounts = sumSideCounts(reactants);
  const rightCounts = sumSideCounts(products);
  const allElements = Array.from(
    new Set([...Object.keys(leftCounts), ...Object.keys(rightCounts)]),
  ).sort();
  const discrepancies: BalanceCheckResult["discrepancies"] = [];
  for (const element of allElements) {
    const left = leftCounts[element] ?? 0;
    const right = rightCounts[element] ?? 0;
    if (left !== right) {
      discrepancies.push({ element, left, right });
    }
  }
  return {
    balanced: discrepancies.length === 0,
    leftCounts,
    rightCounts,
    discrepancies,
  };
}

export interface LimitingReagentResult {
  readonly limitingFormula: string;
  readonly reactionExtentsMoles: number;
  readonly molesUsed: Record<string, number>;
  readonly molesRemaining: Record<string, number>;
  readonly theoreticalYields: Array<{ formula: string; moles: number; grams: number }>;
}

export function computeLimitingReagent(
  reactants: ReadonlyArray<EquationTerm & { readonly availableGrams: number }>,
  products: ReadonlyArray<EquationTerm>,
): LimitingReagentResult {
  if (reactants.length === 0) {
    throw new Error("At least one reactant is required");
  }
  let limitingFormula = reactants[0]!.formula;
  let minExtent = Infinity;
  const availableMoles: Record<string, number> = {};

  for (const r of reactants) {
    const mm = computeMolarMass(r.formula);
    const moles = Math.max(0, r.availableGrams) / mm;
    availableMoles[r.formula] = moles;
    const extent = moles / r.coefficient;
    if (extent < minExtent) {
      minExtent = extent;
      limitingFormula = r.formula;
    }
  }

  const molesUsed: Record<string, number> = {};
  const molesRemaining: Record<string, number> = {};
  for (const r of reactants) {
    const used = minExtent * r.coefficient;
    const avail = availableMoles[r.formula] ?? 0;
    molesUsed[r.formula] = Math.round(used * 10000) / 10000;
    molesRemaining[r.formula] = Math.round(Math.max(0, avail - used) * 10000) / 10000;
  }

  const theoreticalYields = products.map((p) => {
    const moles = minExtent * p.coefficient;
    const grams = moles * computeMolarMass(p.formula);
    return {
      formula: p.formula,
      moles: Math.round(moles * 10000) / 10000,
      grams: Math.round(grams * 10000) / 10000,
    };
  });

  return {
    limitingFormula,
    reactionExtentsMoles: Math.round(minExtent * 10000) / 10000,
    molesUsed,
    molesRemaining,
    theoreticalYields,
  };
}

export function computeEmpiricalFormula(
  massPercentages: Readonly<Record<string, number>>,
): Record<string, number> {
  const moles: Record<string, number> = {};
  let minMoles = Infinity;
  for (const [el, pct] of Object.entries(massPercentages)) {
    const info = PERIODIC_TABLE[el];
    if (!info) {
      throw new Error(`Unknown element: ${el}`);
    }
    if (pct <= 0) continue;
    const m = pct / info.atomicMass;
    moles[el] = m;
    if (m < minMoles) minMoles = m;
  }
  if (!Number.isFinite(minMoles) || minMoles <= 0) {
    throw new Error("Mass percentages must contain at least one positive value");
  }
  const ratios = Object.entries(moles).map(([el, m]) => [el, m / minMoles] as const);
  let multiplier = 1;
  for (let mult = 1; mult <= 6; mult += 1) {
    const allClose = ratios.every(([, r]) => Math.abs(r * mult - Math.round(r * mult)) < 0.08);
    if (allClose) {
      multiplier = mult;
      break;
    }
  }
  const out: Record<string, number> = {};
  for (const [el, r] of ratios) {
    out[el] = Math.max(1, Math.round(r * multiplier));
  }
  return out;
}
