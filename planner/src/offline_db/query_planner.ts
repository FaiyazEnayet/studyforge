/**
 * Compound query planner choosing between hash index scan, range index scan,
 * and full scan using estimated row-selectivity cost.
 */

export interface QueryPredicate {
  readonly field: string;
  readonly op: "eq" | "between";
  readonly value?: string | number | boolean;
  readonly min?: number;
  readonly max?: number;
}

export interface IndexStats {
  readonly field: string;
  readonly kind: "hash" | "range";
  readonly cardinality: number;
}

export interface QueryPlan {
  readonly strategy: "hash_scan" | "range_scan" | "full_scan";
  readonly chosenIndexField: string | null;
  readonly estimatedRowsExamined: number;
  readonly residualPredicates: readonly QueryPredicate[];
}

/**
 * Pick the lowest-cost execution plan for a conjunctive list of predicates.
 */
export function planCompoundQuery(
  totalDocs: number,
  predicates: readonly QueryPredicate[],
  indexes: readonly IndexStats[],
): QueryPlan {
  const n = Math.max(0, totalDocs);
  if (n === 0 || predicates.length === 0) {
    return {
      strategy: "full_scan",
      chosenIndexField: null,
      estimatedRowsExamined: n,
      residualPredicates: predicates,
    };
  }

  let bestCost = n;
  let bestStrategy: QueryPlan["strategy"] = "full_scan";
  let bestField: string | null = null;
  let bestPredIdx = -1;

  predicates.forEach((pred, idx) => {
    const matching = indexes.find((ix) => ix.field === pred.field);
    if (!matching) return;
    if (pred.op === "eq" && matching.kind === "hash") {
      const est = Math.max(1, Math.ceil(n / Math.max(1, matching.cardinality)));
      if (est < bestCost) {
        bestCost = est;
        bestStrategy = "hash_scan";
        bestField = matching.field;
        bestPredIdx = idx;
      }
    } else if (pred.op === "between" && matching.kind === "range") {
      const est = Math.max(1, Math.ceil(n * 0.25));
      if (est < bestCost) {
        bestCost = est;
        bestStrategy = "range_scan";
        bestField = matching.field;
        bestPredIdx = idx;
      }
    }
  });

  return {
    strategy: bestStrategy,
    chosenIndexField: bestField,
    estimatedRowsExamined: bestCost,
    residualPredicates: predicates.filter((_, i) => i !== bestPredIdx),
  };
}
