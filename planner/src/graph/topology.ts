/**
 * Topological sorting, cycle detection, integrity checks, and Tarjan SCC
 * decomposition for curriculum dependency graphs.
 */

import type {
  AdjacencyLists,
  CurriculumEdge,
  CurriculumGraph,
  CurriculumNode,
  EdgeKind,
  GraphIntegrityIssue,
  GraphIntegrityReport,
  StronglyConnectedComponent,
  TopologicalOrderResult,
} from "./types.js";

const DEFAULT_HARD_KINDS: ReadonlySet<EdgeKind> = new Set(["prerequisite", "corequisite"]);

/**
 * Build indexed adjacency maps for fast traversal over a curriculum graph.
 */
export function buildAdjacency(
  graph: CurriculumGraph,
  edgeKinds?: ReadonlySet<EdgeKind>,
): AdjacencyLists {
  const nodeMap = new Map<string, CurriculumNode>();
  const outgoing = new Map<string, CurriculumEdge[]>();
  const incoming = new Map<string, CurriculumEdge[]>();

  for (const node of graph.nodes) {
    nodeMap.set(node.id, node);
    outgoing.set(node.id, []);
    incoming.set(node.id, []);
  }

  for (const edge of graph.edges) {
    if (edgeKinds && !edgeKinds.has(edge.kind)) continue;
    const outList = outgoing.get(edge.from);
    const inList = incoming.get(edge.to);
    if (!outList || !inList) continue;
    outList.push(edge);
    inList.push(edge);
  }

  return { nodeMap, outgoing, incoming };
}

/**
 * Validate structural integrity of a curriculum graph including missing
 * endpoints, duplicates, self-loops, numeric ranges, and hard cycles.
 */
export function validateGraphIntegrity(graph: CurriculumGraph): GraphIntegrityReport {
  const issues: GraphIntegrityIssue[] = [];
  const seenNodes = new Set<string>();
  const seenEdges = new Set<string>();

  for (const node of graph.nodes) {
    if (seenNodes.has(node.id)) {
      issues.push({
        kind: "duplicate_node",
        severity: "error",
        detail: `Duplicate node id '${node.id}'`,
        nodeIds: [node.id],
      });
    }
    seenNodes.add(node.id);

    if (!Number.isFinite(node.estimatedMinutes) || node.estimatedMinutes <= 0) {
      issues.push({
        kind: "invalid_duration",
        severity: "error",
        detail: `Node '${node.id}' has non-positive estimatedMinutes (${node.estimatedMinutes})`,
        nodeIds: [node.id],
      });
    }

    if (!Number.isFinite(node.difficulty) || node.difficulty < 0 || node.difficulty > 1) {
      issues.push({
        kind: "invalid_difficulty",
        severity: "warning",
        detail: `Node '${node.id}' difficulty (${node.difficulty}) is outside [0, 1]`,
        nodeIds: [node.id],
      });
    }
  }

  for (const edge of graph.edges) {
    if (!seenNodes.has(edge.from) || !seenNodes.has(edge.to)) {
      issues.push({
        kind: "missing_endpoint",
        severity: "error",
        detail: `Edge ${edge.from} -> ${edge.to} references unknown node`,
        nodeIds: [edge.from, edge.to],
      });
      continue;
    }

    if (edge.from === edge.to) {
      issues.push({
        kind: "self_loop",
        severity: "error",
        detail: `Node '${edge.from}' has a self-referencing ${edge.kind} edge`,
        nodeIds: [edge.from],
      });
      continue;
    }

    const edgeKey = `${edge.from}\u0000${edge.to}\u0000${edge.kind}`;
    if (seenEdges.has(edgeKey)) {
      issues.push({
        kind: "duplicate_edge",
        severity: "warning",
        detail: `Duplicate ${edge.kind} edge ${edge.from} -> ${edge.to}`,
        nodeIds: [edge.from, edge.to],
      });
    }
    seenEdges.add(edgeKey);
  }

  const adj = buildAdjacency(graph, new Set(["prerequisite"]));
  const topo = topologicalSort(graph, new Set(["prerequisite"]));
  if (!topo.isAcyclic) {
    issues.push({
      kind: "cycle_detected",
      severity: "error",
      detail: `Prerequisite cycle detected involving ${topo.cycleNodes.length} node(s)`,
      nodeIds: topo.cycleNodes,
    });
  }

  const rootNodeIds: string[] = [];
  const leafNodeIds: string[] = [];
  for (const node of graph.nodes) {
    if ((adj.incoming.get(node.id)?.length ?? 0) === 0) {
      rootNodeIds.push(node.id);
    }
    if ((adj.outgoing.get(node.id)?.length ?? 0) === 0) {
      leafNodeIds.push(node.id);
    }
  }

  const hasError = issues.some((i) => i.severity === "error");
  return {
    nodeCount: graph.nodes.length,
    edgeCount: graph.edges.length,
    rootNodeIds,
    leafNodeIds,
    issues,
    isValid: !hasError,
  };
}

/**
 * Compute a deterministic level-grouped topological sort using Kahn's algorithm.
 * Breaks ties by deadlineDay (earlier first), then examWeight (higher first),
 * then node id lexicographically.
 */
export function topologicalSort(
  graph: CurriculumGraph,
  edgeKinds: ReadonlySet<EdgeKind> = new Set(["prerequisite"]),
): TopologicalOrderResult {
  const adj = buildAdjacency(graph, edgeKinds);
  const inDegree = new Map<string, number>();

  for (const node of graph.nodes) {
    inDegree.set(node.id, adj.incoming.get(node.id)?.length ?? 0);
  }

  const compareNodes = (aId: string, bId: string): number => {
    const a = adj.nodeMap.get(aId);
    const b = adj.nodeMap.get(bId);
    const ad = a?.deadlineDay ?? Number.POSITIVE_INFINITY;
    const bd = b?.deadlineDay ?? Number.POSITIVE_INFINITY;
    if (ad !== bd) return ad - bd;
    const aw = a?.examWeight ?? 0;
    const bw = b?.examWeight ?? 0;
    if (aw !== bw) return bw - aw;
    return aId.localeCompare(bId);
  };

  let frontier: string[] = [];
  for (const [id, deg] of inDegree.entries()) {
    if (deg === 0) frontier.push(id);
  }
  frontier.sort(compareNodes);

  const order: string[] = [];
  const levels: string[][] = [];

  while (frontier.length > 0) {
    const level = [...frontier];
    levels.push(level);
    const nextFrontier: string[] = [];

    for (const u of level) {
      order.push(u);
      const outs = adj.outgoing.get(u) ?? [];
      for (const edge of outs) {
        const nextDeg = (inDegree.get(edge.to) ?? 0) - 1;
        inDegree.set(edge.to, nextDeg);
        if (nextDeg === 0) {
          nextFrontier.push(edge.to);
        }
      }
    }

    nextFrontier.sort(compareNodes);
    frontier = nextFrontier;
  }

  const isAcyclic = order.length === graph.nodes.length;
  const cycleNodes: string[] = [];
  if (!isAcyclic) {
    const placed = new Set(order);
    for (const node of graph.nodes) {
      if (!placed.has(node.id)) cycleNodes.push(node.id);
    }
    cycleNodes.sort();
  }

  return { order, levels, isAcyclic, cycleNodes };
}

/**
 * Find all strongly connected components using Tarjan's algorithm.
 * Useful for detecting mutually dependent corequisite clusters or illegal cycles.
 */
export function findStronglyConnectedComponents(
  graph: CurriculumGraph,
  edgeKinds: ReadonlySet<EdgeKind> = DEFAULT_HARD_KINDS,
): StronglyConnectedComponent[] {
  const adj = buildAdjacency(graph, edgeKinds);
  const indexMap = new Map<string, number>();
  const lowLink = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const components: StronglyConnectedComponent[] = [];
  let currentIndex = 0;

  const visit = (v: string): void => {
    indexMap.set(v, currentIndex);
    lowLink.set(v, currentIndex);
    currentIndex += 1;
    stack.push(v);
    onStack.add(v);

    const outs = adj.outgoing.get(v) ?? [];
    for (const edge of outs) {
      const w = edge.to;
      if (!indexMap.has(w)) {
        visit(w);
        const lv = lowLink.get(v) ?? 0;
        const lw = lowLink.get(w) ?? 0;
        if (lw < lv) lowLink.set(v, lw);
      } else if (onStack.has(w)) {
        const lv = lowLink.get(v) ?? 0;
        const iw = indexMap.get(w) ?? 0;
        if (iw < lv) lowLink.set(v, iw);
      }
    }

    if (lowLink.get(v) === indexMap.get(v)) {
      const members: string[] = [];
      while (true) {
        const w = stack.pop();
        if (w === undefined) break;
        onStack.delete(w);
        members.push(w);
        if (w === v) break;
      }
      members.sort();
      const hasSelfLoop =
        members.length === 1 &&
        (adj.outgoing.get(v) ?? []).some((edge) => edge.to === v);
      components.push({
        id: components.length,
        members,
        isCyclic: members.length > 1 || hasSelfLoop,
      });
    }
  };

  const sortedIds = graph.nodes.map((n) => n.id).sort();
  for (const id of sortedIds) {
    if (!indexMap.has(id)) {
      visit(id);
    }
  }

  return components;
}

/**
 * Return all transitive prerequisite ancestors of a target topic id.
 */
export function collectPrerequisites(
  graph: CurriculumGraph,
  targetId: string,
  edgeKinds: ReadonlySet<EdgeKind> = new Set(["prerequisite"]),
): string[] {
  const adj = buildAdjacency(graph, edgeKinds);
  if (!adj.nodeMap.has(targetId)) return [];

  const visited = new Set<string>();
  const queue: string[] = [targetId];

  while (queue.length > 0) {
    const current = queue.shift();
    if (current === undefined) break;
    for (const edge of adj.incoming.get(current) ?? []) {
      if (!visited.has(edge.from)) {
        visited.add(edge.from);
        queue.push(edge.from);
      }
    }
  }

  return [...visited].sort();
}

/**
 * Return all transitive dependent topics unlocked by completing `sourceId`.
 */
export function collectDependents(
  graph: CurriculumGraph,
  sourceId: string,
  edgeKinds: ReadonlySet<EdgeKind> = new Set(["prerequisite"]),
): string[] {
  const adj = buildAdjacency(graph, edgeKinds);
  if (!adj.nodeMap.has(sourceId)) return [];

  const visited = new Set<string>();
  const queue: string[] = [sourceId];

  while (queue.length > 0) {
    const current = queue.shift();
    if (current === undefined) break;
    for (const edge of adj.outgoing.get(current) ?? []) {
      if (!visited.has(edge.to)) {
        visited.add(edge.to);
        queue.push(edge.to);
      }
    }
  }

  return [...visited].sort();
}

/**
 * Extract an induced subgraph containing only the selected node ids.
 */
export function inducedSubgraph(
  graph: CurriculumGraph,
  nodeIds: ReadonlySet<string>,
  nameSuffix = "subgraph",
): CurriculumGraph {
  const nodes = graph.nodes.filter((n) => nodeIds.has(n.id));
  const edges = graph.edges.filter((e) => nodeIds.has(e.from) && nodeIds.has(e.to));
  return {
    name: `${graph.name}:${nameSuffix}`,
    nodes,
    edges,
    metadata: graph.metadata,
  };
}
