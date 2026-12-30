/**
 * Multi-pattern string matching and edit-distance alignment:
 * - Aho-Corasick automaton (trie + BFS failure links + dictionary suffix links)
 * - Damerau-Levenshtein distance (insert, delete, substitute, adjacent transpose)
 * - Levenshtein edit-script traceback returning step-by-step operations
 */

export interface AhoMatch {
  readonly pattern: string;
  readonly patternIndex: number;
  readonly start: number;
  readonly end: number; // inclusive
}

interface AhoNode {
  next: Map<string, number>;
  fail: number;
  outputs: number[];
}

/**
 * Aho-Corasick multi-pattern string matcher running in O(N + M + Z).
 */
export class AhoCorasickAutomaton {
  private readonly nodes: AhoNode[] = [{ next: new Map(), fail: 0, outputs: [] }];
  private readonly patterns: string[] = [];
  private built = false;

  addPattern(pattern: string): number {
    if (pattern.length === 0) throw new Error("Empty pattern not allowed.");
    const idx = this.patterns.length;
    this.patterns.push(pattern);
    let cur = 0;
    for (const ch of pattern) {
      let nxt = this.nodes[cur]!.next.get(ch);
      if (nxt === undefined) {
        nxt = this.nodes.length;
        this.nodes.push({ next: new Map(), fail: 0, outputs: [] });
        this.nodes[cur]!.next.set(ch, nxt);
      }
      cur = nxt;
    }
    this.nodes[cur]!.outputs.push(idx);
    this.built = false;
    return idx;
  }

  build(): void {
    const queue: number[] = [];
    for (const child of this.nodes[0]!.next.values()) {
      this.nodes[child]!.fail = 0;
      queue.push(child);
    }

    let head = 0;
    while (head < queue.length) {
      const u = queue[head++]!;
      for (const [ch, v] of this.nodes[u]!.next.entries()) {
        let f = this.nodes[u]!.fail;
        while (f > 0 && !this.nodes[f]!.next.has(ch)) {
          f = this.nodes[f]!.fail;
        }
        const failTarget = this.nodes[f]!.next.get(ch) ?? 0;
        this.nodes[v]!.fail = failTarget;
        this.nodes[v]!.outputs.push(...this.nodes[failTarget]!.outputs);
        queue.push(v);
      }
    }
    this.built = true;
  }

  search(text: string): AhoMatch[] {
    if (!this.built) this.build();
    const matches: AhoMatch[] = [];
    let state = 0;

    for (let i = 0; i < text.length; i++) {
      const ch = text[i]!;
      while (state > 0 && !this.nodes[state]!.next.has(ch)) {
        state = this.nodes[state]!.fail;
      }
      state = this.nodes[state]!.next.get(ch) ?? 0;
      for (const patIdx of this.nodes[state]!.outputs) {
        const pat = this.patterns[patIdx]!;
        matches.push({
          pattern: pat,
          patternIndex: patIdx,
          start: i - pat.length + 1,
          end: i,
        });
      }
    }
    return matches;
  }
}

export type EditOpKind = "match" | "substitute" | "insert" | "delete";

export interface EditScriptStep {
  readonly op: EditOpKind;
  readonly sourceChar?: string;
  readonly targetChar?: string;
}

/**
 * Optimal string alignment (restricted Damerau-Levenshtein) distance.
 */
export function damerauLevenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i]![0] = i;
  for (let j = 0; j <= n; j++) dp[0]![j] = j;

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let val = Math.min(
        dp[i - 1]![j]! + 1,
        dp[i]![j - 1]! + 1,
        dp[i - 1]![j - 1]! + cost,
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        val = Math.min(val, dp[i - 2]![j - 2]! + 1);
      }
      dp[i]![j] = val;
    }
  }
  return dp[m]![n]!;
}

/**
 * Computes Levenshtein distance and full edit-script alignment between strings `a` and `b`.
 */
export function alignEditDistance(
  a: string,
  b: string,
): { distance: number; script: EditScriptStep[]; similarity: number } {
  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i]![0] = i;
  for (let j = 0; j <= n; j++) dp[0]![j] = j;

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i]![j] = Math.min(
        dp[i - 1]![j]! + 1,
        dp[i]![j - 1]! + 1,
        dp[i - 1]![j - 1]! + cost,
      );
    }
  }

  const script: EditScriptStep[] = [];
  let i = m;
  let j = n;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      if (dp[i]![j] === dp[i - 1]![j - 1]! + cost) {
        script.push({
          op: cost === 0 ? "match" : "substitute",
          sourceChar: a[i - 1]!,
          targetChar: b[j - 1]!,
        });
        i--;
        j--;
        continue;
      }
    }
    if (i > 0 && dp[i]![j] === dp[i - 1]![j]! + 1) {
      script.push({ op: "delete", sourceChar: a[i - 1]! });
      i--;
    } else {
      script.push({ op: "insert", targetChar: b[j - 1]! });
      j--;
    }
  }
  script.reverse();

  const dist = dp[m]![n]!;
  const maxLen = Math.max(1, Math.max(m, n));
  return { distance: dist, script, similarity: 1 - dist / maxLen };
}
