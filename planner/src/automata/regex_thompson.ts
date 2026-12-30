import { type Nfa, simulateNfa } from "./fa_core.js";

function insertConcatOperators(pattern: string): string {
  const out: string[] = [];
  const isAtomEnd = (c: string): boolean => c !== "(" && c !== "|";
  const isAtomStart = (c: string): boolean => c !== ")" && c !== "|" && c !== "*" && c !== "+" && c !== "?";

  for (let i = 0; i < pattern.length; i += 1) {
    const c = pattern[i]!;
    out.push(c);
    if (i + 1 < pattern.length) {
      const next = pattern[i + 1]!;
      if (isAtomEnd(c) && isAtomStart(next)) {
        out.push(".");
      }
    }
  }
  return out.join("");
}

function regexToPostfix(pattern: string): string {
  const withConcat = insertConcatOperators(pattern);
  const prec: Record<string, number> = { "|": 1, ".": 2, "*": 3, "+": 3, "?": 3 };
  const output: string[] = [];
  const ops: string[] = [];

  for (const ch of withConcat) {
    if (ch === "(") {
      ops.push(ch);
    } else if (ch === ")") {
      while (ops.length > 0 && ops[ops.length - 1] !== "(") {
        output.push(ops.pop()!);
      }
      if (ops.pop() !== "(") {
        throw new Error(`Unmatched closing parenthesis in regex: ${pattern}`);
      }
    } else if (ch in prec) {
      const p = prec[ch]!;
      while (
        ops.length > 0 &&
        ops[ops.length - 1] !== "(" &&
        (prec[ops[ops.length - 1]!] ?? 0) >= p
      ) {
        output.push(ops.pop()!);
      }
      ops.push(ch);
    } else {
      output.push(ch);
    }
  }
  while (ops.length > 0) {
    const op = ops.pop()!;
    if (op === "(") {
      throw new Error(`Unclosed parenthesis in regex: ${pattern}`);
    }
    output.push(op);
  }
  return output.join("");
}

export function regexToThompsonNfa(pattern: string): Nfa {
  const postfix = regexToPostfix(pattern);
  let stateCounter = 0;
  const fresh = (): string => {
    const id = `s${stateCounter}`;
    stateCounter += 1;
    return id;
  };
  const transitions: Record<string, Record<string, string[]>> = {};
  const addEdge = (from: string, sym: string, to: string): void => {
    if (!transitions[from]) transitions[from] = {};
    if (!transitions[from]![sym]) transitions[from]![sym] = [];
    transitions[from]![sym]!.push(to);
  };
  const alphabet = new Set<string>();
  const stack: Array<{ start: string; accept: string }> = [];

  for (const ch of postfix) {
    if (ch === ".") {
      const b = stack.pop();
      const a = stack.pop();
      if (!a || !b) throw new Error(`Invalid concatenation in regex: ${pattern}`);
      addEdge(a.accept, "", b.start);
      stack.push({ start: a.start, accept: b.accept });
    } else if (ch === "|") {
      const b = stack.pop();
      const a = stack.pop();
      if (!a || !b) throw new Error(`Invalid union in regex: ${pattern}`);
      const start = fresh();
      const accept = fresh();
      addEdge(start, "", a.start);
      addEdge(start, "", b.start);
      addEdge(a.accept, "", accept);
      addEdge(b.accept, "", accept);
      stack.push({ start, accept });
    } else if (ch === "*") {
      const a = stack.pop();
      if (!a) throw new Error(`Invalid star operator in regex: ${pattern}`);
      const start = fresh();
      const accept = fresh();
      addEdge(start, "", a.start);
      addEdge(start, "", accept);
      addEdge(a.accept, "", a.start);
      addEdge(a.accept, "", accept);
      stack.push({ start, accept });
    } else if (ch === "+") {
      const a = stack.pop();
      if (!a) throw new Error(`Invalid plus operator in regex: ${pattern}`);
      const start = fresh();
      const accept = fresh();
      addEdge(start, "", a.start);
      addEdge(a.accept, "", a.start);
      addEdge(a.accept, "", accept);
      stack.push({ start, accept });
    } else if (ch === "?") {
      const a = stack.pop();
      if (!a) throw new Error(`Invalid optional operator in regex: ${pattern}`);
      const start = fresh();
      const accept = fresh();
      addEdge(start, "", a.start);
      addEdge(start, "", accept);
      addEdge(a.accept, "", accept);
      stack.push({ start, accept });
    } else {
      alphabet.add(ch);
      const start = fresh();
      const accept = fresh();
      addEdge(start, ch, accept);
      stack.push({ start, accept });
    }
  }

  const finalFrag = stack.pop();
  if (!finalFrag || stack.length !== 0) {
    throw new Error(`Invalid regex expression: ${pattern}`);
  }
  const states = Array.from({ length: stateCounter }, (_, i) => `s${i}`);
  return {
    states,
    alphabet: Array.from(alphabet).sort(),
    startState: finalFrag.start,
    acceptStates: [finalFrag.accept],
    transitions,
  };
}

export function matchRegexThompson(pattern: string, input: string): boolean {
  const nfa = regexToThompsonNfa(pattern);
  return simulateNfa(nfa, input);
}
