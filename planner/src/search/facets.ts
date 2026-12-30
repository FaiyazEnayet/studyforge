/**
 * Faceted search filter and bucket count aggregator.
 */

export interface FacetBucket {
  readonly value: string;
  readonly count: number;
}

export interface FacetedResult<T> {
  readonly items: readonly T[];
  readonly totalCount: number;
  readonly facets: Readonly<Record<string, readonly FacetBucket[]>>;
}

/**
 * Apply conjunctive facet filters across items and compute per-facet value
 * counts (excluding each facet's own active filter for multi-select UX).
 */
export function runFacetedFilter<T>(
  items: readonly T[],
  extractors: Readonly<Record<string, (item: T) => readonly string[]>>,
  activeFilters: Readonly<Record<string, readonly string[]>>,
): FacetedResult<T> {
  const matchesAllExcept = (item: T, skipFacet?: string): boolean => {
    for (const [facet, wanted] of Object.entries(activeFilters)) {
      if (facet === skipFacet || wanted.length === 0) continue;
      const extractor = extractors[facet];
      if (!extractor) continue;
      const itemVals = extractor(item);
      if (!wanted.some((w) => itemVals.includes(w))) return false;
    }
    return true;
  };

  const matched = items.filter((item) => matchesAllExcept(item));
  const facets: Record<string, FacetBucket[]> = {};

  for (const [facet, extractor] of Object.entries(extractors)) {
    const counts = new Map<string, number>();
    for (const item of items) {
      if (!matchesAllExcept(item, facet)) continue;
      for (const val of extractor(item)) {
        counts.set(val, (counts.get(val) ?? 0) + 1);
      }
    }
    facets[facet] = [...counts.entries()]
      .map(([value, count]) => ({ value, count }))
      .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
  }

  return {
    items: matched,
    totalCount: matched.length,
    facets,
  };
}
