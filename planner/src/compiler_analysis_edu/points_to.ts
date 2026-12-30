/**
 * Andersen-style inclusion-based points-to and alias analysis
 * supporting address-of, copy, load, and store constraints with worklist solving.
 */

export type PointerConstraint =
  | { readonly kind: "addr"; readonly target: string; readonly alloc: string }
  | { readonly kind: "copy"; readonly target: string; readonly source: string }
  | { readonly kind: "load"; readonly target: string; readonly sourcePtr: string }
  | { readonly kind: "store"; readonly targetPtr: string; readonly source: string };

export interface PointsToSolution {
  readonly pointsTo: Map<string, Set<string>>;
  readonly copyEdges: Map<string, Set<string>>;
  readonly iterations: number;
  readonly converged: boolean;
}

export interface AliasQueryResult {
  readonly a: string;
  readonly b: string;
  readonly mayAlias: boolean;
  readonly mustAlias: boolean;
  readonly sharedObjects: string[];
}

function getOrCreateSet(map: Map<string, Set<string>>, key: string): Set<string> {
  let set = map.get(key);
  if (!set) {
    set = new Set<string>();
    map.set(key, set);
  }
  return set;
}

/**
 * Solve Andersen's inclusion-based points-to constraints via a worklist algorithm:
 * - addr:  target = &alloc    => alloc in pts(target)
 * - copy:  target = source    => pts(source) subseteq pts(target)
 * - load:  target = *srcPtr   => for o in pts(srcPtr): pts(o) subseteq pts(target)
 * - store: *tgtPtr = source   => for o in pts(tgtPtr): pts(source) subseteq pts(o)
 */
export function solveAndersenPointsTo(
  constraints: readonly PointerConstraint[],
  maxIterations = 10000,
): PointsToSolution {
  const pointsTo = new Map<string, Set<string>>();
  const copyEdges = new Map<string, Set<string>>();
  const loadRules = new Map<string, string[]>();
  const storeRules = new Map<string, string[]>();

  const worklist: string[] = [];
  const inWorklist = new Set<string>();

  const enqueue = (node: string): void => {
    if (!inWorklist.has(node)) {
      inWorklist.add(node);
      worklist.push(node);
    }
  };

  for (const c of constraints) {
    if (c.kind === "addr") {
      const pts = getOrCreateSet(pointsTo, c.target);
      if (!pts.has(c.alloc)) {
        pts.add(c.alloc);
        enqueue(c.target);
      }
    } else if (c.kind === "copy") {
      getOrCreateSet(pointsTo, c.target);
      getOrCreateSet(pointsTo, c.source);
      const edges = getOrCreateSet(copyEdges, c.source);
      edges.add(c.target);
    } else if (c.kind === "load") {
      getOrCreateSet(pointsTo, c.target);
      getOrCreateSet(pointsTo, c.sourcePtr);
      let list = loadRules.get(c.sourcePtr);
      if (!list) {
        list = [];
        loadRules.set(c.sourcePtr, list);
      }
      list.push(c.target);
    } else {
      getOrCreateSet(pointsTo, c.targetPtr);
      getOrCreateSet(pointsTo, c.source);
      let list = storeRules.get(c.targetPtr);
      if (!list) {
        list = [];
        storeRules.set(c.targetPtr, list);
      }
      list.push(c.source);
    }
  }

  let iterations = 0;
  let converged = true;

  while (worklist.length > 0) {
    if (iterations >= maxIterations) {
      converged = false;
      break;
    }
    iterations += 1;

    const v = worklist.shift()!;
    inWorklist.delete(v);
    const ptsV = getOrCreateSet(pointsTo, v);

    // Complex constraints involving v:
    // load:  target = *v  => add edge o -> target for each o in pts(v)
    const loads = loadRules.get(v);
    if (loads) {
      for (const target of loads) {
        for (const o of ptsV) {
          const edges = getOrCreateSet(copyEdges, o);
          if (!edges.has(target)) {
            edges.add(target);
            enqueue(o);
          }
        }
      }
    }

    // store: *v = source  => add edge source -> o for each o in pts(v)
    const stores = storeRules.get(v);
    if (stores) {
      for (const source of stores) {
        for (const o of ptsV) {
          const edges = getOrCreateSet(copyEdges, source);
          if (!edges.has(o)) {
            edges.add(o);
            enqueue(source);
          }
        }
      }
    }

    // Propagate pts(v) along outgoing copy edges v -> w
    const outs = copyEdges.get(v);
    if (outs) {
      for (const w of outs) {
        const ptsW = getOrCreateSet(pointsTo, w);
        let changed = false;
        for (const o of ptsV) {
          if (!ptsW.has(o)) {
            ptsW.add(o);
            changed = true;
          }
        }
        if (changed) enqueue(w);
      }
    }
  }

  return { pointsTo, copyEdges, iterations, converged };
}

/**
 * Query whether two pointer expressions may-alias or must-alias.
 */
export function queryAlias(solution: PointsToSolution, a: string, b: string): AliasQueryResult {
  const ptsA = solution.pointsTo.get(a) ?? new Set<string>();
  const ptsB = solution.pointsTo.get(b) ?? new Set<string>();
  const shared: string[] = [];
  for (const obj of ptsA) {
    if (ptsB.has(obj)) shared.push(obj);
  }
  shared.sort();
  const mayAlias = shared.length > 0;
  const mustAlias = ptsA.size === 1 && ptsB.size === 1 && shared.length === 1;
  return { a, b, mayAlias, mustAlias, sharedObjects: shared };
}

/**
 * Compute sorted points-to set for a variable name.
 */
export function getPointsToList(solution: PointsToSolution, variable: string): string[] {
  const set = solution.pointsTo.get(variable);
  return set ? Array.from(set).sort() : [];
}

/**
 * Find variables whose points-to sets intersect with the given allocation object.
 */
export function findReferencingPointers(solution: PointsToSolution, alloc: string): string[] {
  const result: string[] = [];
  for (const [variable, pts] of solution.pointsTo.entries()) {
    if (pts.has(alloc)) result.push(variable);
  }
  return result.sort();
}

/**
 * Compute simple escape analysis: return allocation sites reachable from a root pointer.
 */
export function computeReachableAllocs(
  solution: PointsToSolution,
  roots: readonly string[],
): string[] {
  const visitedVars = new Set<string>();
  const reachable = new Set<string>();
  const queue = roots.slice();

  while (queue.length > 0) {
    const v = queue.shift()!;
    if (visitedVars.has(v)) continue;
    visitedVars.add(v);
    const pts = solution.pointsTo.get(v);
    if (!pts) continue;
    for (const o of pts) {
      if (!reachable.has(o)) {
        reachable.add(o);
        if (solution.pointsTo.has(o)) queue.push(o);
      }
    }
  }
  return Array.from(reachable).sort();
}
