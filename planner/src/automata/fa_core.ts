export interface Dfa {
  readonly states: readonly string[];
  readonly alphabet: readonly string[];
  readonly startState: string;
  readonly acceptStates: readonly string[];
  readonly transitions: Readonly<Record<string, Readonly<Record<string, string>>>>;
}

export interface Nfa {
  readonly states: readonly string[];
  readonly alphabet: readonly string[];
  readonly startState: string;
  readonly acceptStates: readonly string[];
  readonly transitions: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>>;
}

export function simulateDfa(dfa: Dfa, input: string): { accepted: boolean; trace: string[] } {
  let state = dfa.startState;
  const trace: string[] = [state];
  const acceptSet = new Set(dfa.acceptStates);

  for (const ch of input) {
    const next = dfa.transitions[state]?.[ch];
    if (next === undefined) {
      return { accepted: false, trace };
    }
    state = next;
    trace.push(state);
  }
  return { accepted: acceptSet.has(state), trace };
}

export function epsilonClosure(nfa: Nfa, seedStates: Iterable<string>): Set<string> {
  const closure = new Set<string>(seedStates);
  const stack = Array.from(closure);
  while (stack.length > 0) {
    const s = stack.pop()!;
    const epsTargets = nfa.transitions[s]?.[""] ?? [];
    for (const target of epsTargets) {
      if (!closure.has(target)) {
        closure.add(target);
        stack.push(target);
      }
    }
  }
  return closure;
}

export function simulateNfa(nfa: Nfa, input: string): boolean {
  let active = epsilonClosure(nfa, [nfa.startState]);
  const acceptSet = new Set(nfa.acceptStates);

  for (const ch of input) {
    const nextSeed = new Set<string>();
    for (const s of active) {
      for (const target of nfa.transitions[s]?.[ch] ?? []) {
        nextSeed.add(target);
      }
    }
    active = epsilonClosure(nfa, nextSeed);
    if (active.size === 0) return false;
  }
  for (const s of active) {
    if (acceptSet.has(s)) return true;
  }
  return false;
}

function stateSetKey(set: ReadonlySet<string>): string {
  return Array.from(set).sort().join("|") || "__DEAD__";
}

export function nfaToDfa(nfa: Nfa): Dfa {
  const acceptSet = new Set(nfa.acceptStates);
  const startSet = epsilonClosure(nfa, [nfa.startState]);
  const startKey = stateSetKey(startSet);

  const states: string[] = [startKey];
  const stateSets = new Map<string, Set<string>>([[startKey, startSet]]);
  const acceptStates: string[] = [];
  const transitions: Record<string, Record<string, string>> = {};
  const queue: string[] = [startKey];

  while (queue.length > 0) {
    const key = queue.shift()!;
    const currentSet = stateSets.get(key)!;
    transitions[key] = {};

    let isAccept = false;
    for (const s of currentSet) {
      if (acceptSet.has(s)) {
        isAccept = true;
        break;
      }
    }
    if (isAccept) acceptStates.push(key);

    for (const sym of nfa.alphabet) {
      if (sym === "") continue;
      const moveSeed = new Set<string>();
      for (const s of currentSet) {
        for (const t of nfa.transitions[s]?.[sym] ?? []) {
          moveSeed.add(t);
        }
      }
      const nextSet = epsilonClosure(nfa, moveSeed);
      const nextKey = stateSetKey(nextSet);
      transitions[key]![sym] = nextKey;
      if (!stateSets.has(nextKey)) {
        stateSets.set(nextKey, nextSet);
        states.push(nextKey);
        queue.push(nextKey);
      }
    }
  }

  return {
    states,
    alphabet: nfa.alphabet.filter((a) => a !== ""),
    startState: startKey,
    acceptStates,
    transitions,
  };
}

export function minimizeDfa(dfa: Dfa): Dfa {
  const acceptSet = new Set(dfa.acceptStates);
  const nonAccept = dfa.states.filter((s) => !acceptSet.has(s));
  const accept = dfa.states.filter((s) => acceptSet.has(s));

  let partitions: string[][] = [];
  if (accept.length > 0) partitions.push(accept);
  if (nonAccept.length > 0) partitions.push(nonAccept);

  const findGroup = (state: string, parts: string[][]): number =>
    parts.findIndex((p) => p.includes(state));

  let changed = true;
  while (changed) {
    changed = false;
    const nextParts: string[][] = [];
    for (const group of partitions) {
      if (group.length <= 1) {
        nextParts.push(group);
        continue;
      }
      const buckets = new Map<string, string[]>();
      for (const s of group) {
        const sig = dfa.alphabet
          .map((sym) => {
            const target = dfa.transitions[s]?.[sym];
            return target === undefined ? -1 : findGroup(target, partitions);
          })
          .join(",");
        const b = buckets.get(sig) ?? [];
        b.push(s);
        buckets.set(sig, b);
      }
      if (buckets.size > 1) changed = true;
      for (const b of buckets.values()) nextParts.push(b);
    }
    partitions = nextParts;
  }

  const groupNames = partitions.map((_, i) => `q${i}`);
  const stateToName = new Map<string, string>();
  partitions.forEach((p, i) => {
    for (const s of p) stateToName.set(s, groupNames[i]!);
  });

  const transitions: Record<string, Record<string, string>> = {};
  const minAccept: string[] = [];
  partitions.forEach((p, i) => {
    const rep = p[0]!;
    const name = groupNames[i]!;
    if (acceptSet.has(rep)) minAccept.push(name);
    transitions[name] = {};
    for (const sym of dfa.alphabet) {
      const target = dfa.transitions[rep]?.[sym];
      if (target !== undefined) {
        const mapped = stateToName.get(target);
        if (mapped !== undefined) transitions[name]![sym] = mapped;
      }
    }
  });

  return {
    states: groupNames,
    alphabet: dfa.alphabet,
    startState: stateToName.get(dfa.startState) ?? groupNames[0]!,
    acceptStates: minAccept,
    transitions,
  };
}
