/**
 * Power-iteration PageRank centrality scorer for prerequisite/concept graphs.
 */

export interface PageRankResult {
  readonly scores: ReadonlyMap<string, number>;
  readonly ranking: readonly { readonly nodeId: string; readonly score: number }[];
  readonly iterations: number;
  readonly converged: boolean;
}

/**
 * Compute PageRank scores over a directed graph using power iteration with
 * dangling-node redistribution.
 */
export function computePageRank(
  nodes: readonly string[],
  edges: readonly (readonly [string, string])[],
  options?: {
    readonly damping?: number;
    readonly maxIterations?: number;
    readonly tolerance?: number;
  },
): PageRankResult {
  const n = nodes.length;
  if (n === 0) {
    return { scores: new Map(), ranking: [], iterations: 0, converged: true };
  }

  const damping = options?.damping ?? 0.85;
  const maxIterations = options?.maxIterations ?? 100;
  const tolerance = options?.tolerance ?? 1e-8;

  const outEdges = new Map<string, string[]>();
  for (const node of nodes) outEdges.set(node, []);
  for (const [u, v] of edges) {
    if (outEdges.has(u) && outEdges.has(v)) {
      outEdges.get(u)!.push(v);
    }
  }

  let rank = new Map<string, number>();
  for (const node of nodes) rank.set(node, 1 / n);

  let iterations = 0;
  let converged = false;

  for (let iter = 0; iter < maxIterations; iter++) {
    iterations++;
    let danglingMass = 0;
    for (const node of nodes) {
      if ((outEdges.get(node)?.length ?? 0) === 0) {
        danglingMass += rank.get(node)!;
      }
    }

    const base = (1 - damping) / n + (damping * danglingMass) / n;
    const next = new Map<string, number>();
    for (const node of nodes) next.set(node, base);

    for (const u of nodes) {
      const outs = outEdges.get(u) ?? [];
      if (outs.length === 0) continue;
      const contrib = (damping * rank.get(u)!) / outs.length;
      for (const v of outs) {
        next.set(v, next.get(v)! + contrib);
      }
    }

    let delta = 0;
    for (const node of nodes) {
      delta += Math.abs(next.get(node)! - rank.get(node)!);
    }
    rank = next;
    if (delta < tolerance) {
      converged = true;
      break;
    }
  }

  const rounded = new Map<string, number>();
  for (const [k, v] of rank.entries()) {
    rounded.set(k, Math.round(v * 1_000_000) / 1_000_000);
  }
  const ranking = [...rounded.entries()]
    .map(([nodeId, score]) => ({ nodeId, score }))
    .sort((a, b) => b.score - a.score || a.nodeId.localeCompare(b.nodeId));

  return { scores: rounded, ranking, iterations, converged };
}
