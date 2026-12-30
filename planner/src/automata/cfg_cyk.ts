export interface CfgRule {
  readonly lhs: string;
  readonly rhs: readonly string[];
}

export interface ContextFreeGrammar {
  readonly startSymbol: string;
  readonly nonTerminals: readonly string[];
  readonly terminals: readonly string[];
  readonly rules: readonly CfgRule[];
}

const EPSILON = "ε";

export function computeFirstSets(cfg: ContextFreeGrammar): Map<string, Set<string>> {
  const first = new Map<string, Set<string>>();
  for (const nt of cfg.nonTerminals) first.set(nt, new Set<string>());
  for (const t of cfg.terminals) first.set(t, new Set<string>([t]));

  let changed = true;
  while (changed) {
    changed = false;
    for (const rule of cfg.rules) {
      const target = first.get(rule.lhs)!;
      if (rule.rhs.length === 0 || (rule.rhs.length === 1 && rule.rhs[0] === EPSILON)) {
        if (!target.has(EPSILON)) {
          target.add(EPSILON);
          changed = true;
        }
        continue;
      }
      let allNullable = true;
      for (const sym of rule.rhs) {
        const symFirst = first.get(sym) ?? new Set([sym]);
        for (const f of symFirst) {
          if (f !== EPSILON && !target.has(f)) {
            target.add(f);
            changed = true;
          }
        }
        if (!symFirst.has(EPSILON)) {
          allNullable = false;
          break;
        }
      }
      if (allNullable && !target.has(EPSILON)) {
        target.add(EPSILON);
        changed = true;
      }
    }
  }
  return first;
}

export function computeFollowSets(cfg: ContextFreeGrammar): Map<string, Set<string>> {
  const first = computeFirstSets(cfg);
  const follow = new Map<string, Set<string>>();
  for (const nt of cfg.nonTerminals) follow.set(nt, new Set<string>());
  follow.get(cfg.startSymbol)?.add("$");

  const nonTermSet = new Set(cfg.nonTerminals);
  let changed = true;
  while (changed) {
    changed = false;
    for (const rule of cfg.rules) {
      for (let i = 0; i < rule.rhs.length; i += 1) {
        const sym = rule.rhs[i]!;
        if (!nonTermSet.has(sym)) continue;
        const target = follow.get(sym)!;
        let trailerNullable = true;
        for (let j = i + 1; j < rule.rhs.length; j += 1) {
          const nextSym = rule.rhs[j]!;
          const nextFirst = first.get(nextSym) ?? new Set([nextSym]);
          for (const f of nextFirst) {
            if (f !== EPSILON && !target.has(f)) {
              target.add(f);
              changed = true;
            }
          }
          if (!nextFirst.has(EPSILON)) {
            trailerNullable = false;
            break;
          }
        }
        if (trailerNullable) {
          for (const f of follow.get(rule.lhs) ?? []) {
            if (!target.has(f)) {
              target.add(f);
              changed = true;
            }
          }
        }
      }
    }
  }
  return follow;
}

export function cykParse(cfg: ContextFreeGrammar, tokens: ReadonlyArray<string>): boolean {
  const n = tokens.length;
  if (n === 0) {
    return cfg.rules.some(
      (r) =>
        r.lhs === cfg.startSymbol &&
        (r.rhs.length === 0 || (r.rhs.length === 1 && r.rhs[0] === EPSILON)),
    );
  }

  const table: Array<Array<Set<string>>> = Array.from({ length: n }, () =>
    Array.from({ length: n }, () => new Set<string>()),
  );

  for (let i = 0; i < n; i += 1) {
    const tok = tokens[i]!;
    for (const rule of cfg.rules) {
      if (rule.rhs.length === 1 && rule.rhs[0] === tok) {
        table[i]![i]!.add(rule.lhs);
      }
    }
  }

  for (let len = 2; len <= n; len += 1) {
    for (let i = 0; i <= n - len; i += 1) {
      const j = i + len - 1;
      const cell = table[i]![j]!;
      for (let k = i; k < j; k += 1) {
        const left = table[i]![k]!;
        const right = table[k + 1]![j]!;
        for (const rule of cfg.rules) {
          if (
            rule.rhs.length === 2 &&
            left.has(rule.rhs[0]!) &&
            right.has(rule.rhs[1]!)
          ) {
            cell.add(rule.lhs);
          }
        }
      }
    }
  }

  return table[0]![n - 1]!.has(cfg.startSymbol);
}
