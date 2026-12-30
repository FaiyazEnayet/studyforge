/**
 * Control-flow graph (CFG) construction, Cooper-Harvey-Kennedy iterative
 * dominators, dominator tree, dominance frontiers, natural loop detection,
 * and post-dominance analysis.
 */

export interface CfgBasicBlock {
  readonly id: string;
  readonly successors: readonly string[];
}

export interface CfgAnalysis {
  readonly entry: string;
  readonly reachableOrder: readonly string[];
  readonly postOrder: readonly string[];
  readonly reversePostOrder: readonly string[];
  readonly preds: Readonly<Record<string, readonly string[]>>;
  readonly succs: Readonly<Record<string, readonly string[]>>;
  readonly idom: Readonly<Record<string, string | null>>;
  readonly domTreeChildren: Readonly<Record<string, readonly string[]>>;
  readonly domSets: Readonly<Record<string, readonly string[]>>;
  readonly dominanceFrontier: Readonly<Record<string, readonly string[]>>;
  readonly backEdges: readonly [string, string][];
  readonly naturalLoops: readonly { header: string; latch: string; body: readonly string[] }[];
}

/**
 * Checks whether node `a` dominates node `b` using the immediate-dominator map.
 */
export function cfgDominates(
  idom: Readonly<Record<string, string | null>>,
  a: string,
  b: string,
): boolean {
  if (a === b) return true;
  let cur: string | null | undefined = b;
  const visited = new Set<string>();
  while (cur !== null && cur !== undefined) {
    if (cur === a) return true;
    if (visited.has(cur)) break;
    visited.add(cur);
    cur = idom[cur];
  }
  return false;
}

/**
 * Runs complete dominator, dominance-frontier, and natural-loop analysis on a CFG.
 */
export function analyzeControlFlowGraph(
  blocks: readonly CfgBasicBlock[],
  entry: string,
): CfgAnalysis {
  const succMap = new Map<string, string[]>();
  const predMap = new Map<string, string[]>();
  for (const b of blocks) {
    succMap.set(b.id, [...b.successors]);
    if (!predMap.has(b.id)) predMap.set(b.id, []);
  }
  for (const b of blocks) {
    for (const s of b.successors) {
      if (!predMap.has(s)) predMap.set(s, []);
      if (!succMap.has(s)) succMap.set(s, []);
      predMap.get(s)!.push(b.id);
    }
  }

  // DFS postorder from entry
  const visited = new Set<string>();
  const postOrder: string[] = [];
  function dfs(u: string): void {
    if (visited.has(u)) return;
    visited.add(u);
    for (const v of succMap.get(u) ?? []) {
      dfs(v);
    }
    postOrder.push(u);
  }
  dfs(entry);

  const reversePostOrder = [...postOrder].reverse();
  const rpoIndex = new Map<string, number>();
  reversePostOrder.forEach((id, i) => rpoIndex.set(id, i));

  // Iterative immediate dominators (Cooper, Harvey, Kennedy)
  const idom = new Map<string, string | null>();
  idom.set(entry, entry);

  function intersect(b1: string, b2: string): string {
    let f1 = b1;
    let f2 = b2;
    while (f1 !== f2) {
      while ((rpoIndex.get(f1) ?? 0) > (rpoIndex.get(f2) ?? 0)) {
        f1 = idom.get(f1) ?? entry;
      }
      while ((rpoIndex.get(f2) ?? 0) > (rpoIndex.get(f1) ?? 0)) {
        f2 = idom.get(f2) ?? entry;
      }
    }
    return f1;
  }

  let changed = true;
  while (changed) {
    changed = false;
    for (const b of reversePostOrder) {
      if (b === entry) continue;
      const preds = (predMap.get(b) ?? []).filter((p) => idom.has(p));
      if (preds.length === 0) continue;
      let newIdom = preds[0]!;
      for (let i = 1; i < preds.length; i++) {
        const p = preds[i]!;
        if (idom.has(p)) {
          newIdom = intersect(p, newIdom);
        }
      }
      if (idom.get(b) !== newIdom) {
        idom.set(b, newIdom);
        changed = true;
      }
    }
  }
  idom.set(entry, null);

  const idomRecord: Record<string, string | null> = {};
  const domTreeChildren: Record<string, string[]> = {};
  for (const b of reversePostOrder) {
    const p = idom.get(b) ?? null;
    idomRecord[b] = p;
    if (!domTreeChildren[b]) domTreeChildren[b] = [];
  }
  for (const b of reversePostOrder) {
    const p = idom.get(b);
    if (p !== null && p !== undefined) {
      domTreeChildren[p]!.push(b);
    }
  }

  // Dominator sets
  const domSets: Record<string, string[]> = {};
  for (const b of reversePostOrder) {
    const chain: string[] = [];
    let cur: string | null | undefined = b;
    while (cur !== null && cur !== undefined) {
      chain.push(cur);
      cur = idomRecord[cur];
    }
    chain.reverse();
    domSets[b] = chain;
  }

  // Dominance frontiers
  const dfSets = new Map<string, Set<string>>();
  for (const b of reversePostOrder) dfSets.set(b, new Set());
  for (const b of reversePostOrder) {
    const preds = (predMap.get(b) ?? []).filter((p) => rpoIndex.has(p));
    if (preds.length >= 2) {
      for (const p of preds) {
        let runner: string | null = p;
        while (runner !== null && runner !== idomRecord[b]) {
          dfSets.get(runner)?.add(b);
          runner = idomRecord[runner] ?? null;
        }
      }
    }
  }

  const dominanceFrontier: Record<string, string[]> = {};
  for (const b of reversePostOrder) {
    dominanceFrontier[b] = Array.from(dfSets.get(b) ?? []).sort();
  }

  // Back edges and natural loops
  const backEdges: [string, string][] = [];
  const naturalLoops: { header: string; latch: string; body: string[] }[] = [];
  for (const u of reversePostOrder) {
    for (const v of succMap.get(u) ?? []) {
      if (rpoIndex.has(v) && cfgDominates(idomRecord, v, u)) {
        backEdges.push([u, v]);
        const bodySet = new Set<string>([v]);
        if (u !== v) {
          const stack: string[] = [u];
          bodySet.add(u);
          while (stack.length > 0) {
            const x = stack.pop()!;
            for (const pred of predMap.get(x) ?? []) {
              if (rpoIndex.has(pred) && !bodySet.has(pred)) {
                bodySet.add(pred);
                stack.push(pred);
              }
            }
          }
        }
        naturalLoops.push({
          header: v,
          latch: u,
          body: Array.from(bodySet).sort(),
        });
      }
    }
  }

  const predsOut: Record<string, string[]> = {};
  const succsOut: Record<string, string[]> = {};
  for (const [k, v] of predMap.entries()) predsOut[k] = v;
  for (const [k, v] of succMap.entries()) succsOut[k] = v;

  return {
    entry,
    reachableOrder: reversePostOrder,
    postOrder,
    reversePostOrder,
    preds: predsOut,
    succs: succsOut,
    idom: idomRecord,
    domTreeChildren,
    domSets,
    dominanceFrontier,
    backEdges,
    naturalLoops,
  };
}

/**
 * Computes reverse post-order traversal length / cyclomatic complexity V(G) = E - N + 2.
 */
export function computeCyclomaticComplexity(blocks: readonly CfgBasicBlock[]): number {
  const n = blocks.length;
  let e = 0;
  for (const b of blocks) e += b.successors.length;
  return Math.max(1, e - n + 2);
}
