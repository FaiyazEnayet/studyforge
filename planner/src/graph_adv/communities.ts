/**
 * Deterministic label-propagation community detection for undirected concept
 * and study-group graphs.
 */

export interface CommunityDetectionResult {
  readonly labels: ReadonlyMap<string, string>;
  readonly communities: readonly (readonly string[])[];
  readonly iterations: number;
}

/**
 * Partition an undirected graph into communities via synchronous label propagation.
 */
export function detectCommunitiesLabelPropagation(
  nodes: readonly string[],
  edges: readonly (readonly [string, string])[],
  maxIterations = 20,
): CommunityDetectionResult {
  const ordered = [...nodes].sort();
  const adj = new Map<string, string[]>();
  for (const n of ordered) adj.set(n, []);
  for (const [u, v] of edges) {
    if (!adj.has(u) || !adj.has(v)) continue;
    adj.get(u)!.push(v);
    adj.get(v)!.push(u);
  }

  const labels = new Map<string, string>();
  ordered.forEach((n) => labels.set(n, n));

  let iterations = 0;
  for (let iter = 0; iter < maxIterations; iter++) {
    iterations++;
    let changed = false;
    
    for (const u of ordered) {
      const neighbors = adj.get(u) ?? [];
      if (neighbors.length === 0) continue;
      const counts = new Map<string, number>();
      for (const v of neighbors) {
        const lv = labels.get(v)!;
        counts.set(lv, (counts.get(lv) ?? 0) + 1);
      }
      let bestLabel = labels.get(u)!;
      let bestCount = -1;
      for (const [lbl, cnt] of [...counts.entries()].sort(([a], [b]) => a.localeCompare(b))) {
        if (cnt > bestCount) {
          bestCount = cnt;
          bestLabel = lbl;
        }
      }
      if (bestLabel !== labels.get(u)) {
        labels.set(u, bestLabel);
        changed = true;
      }
    }

        if (!changed) break;
  }

  const groups = new Map<string, string[]>();
  for (const u of ordered) {
    const lbl = labels.get(u)!;
    const arr = groups.get(lbl) ?? [];
    arr.push(u);
    groups.set(lbl, arr);
  }

  const communities = [...groups.values()].sort(
    (a, b) => b.length - a.length || a[0]!.localeCompare(b[0]!),
  );

  return { labels, communities, iterations };
}
