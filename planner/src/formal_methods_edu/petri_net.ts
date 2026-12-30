/**
 * Petri net simulator, reachability graph builder, and deadlock/liveness analyzer.
 */

export interface PetriTransition {
  readonly id: string;
  readonly pre: Readonly<Record<string, number>>;
  readonly post: Readonly<Record<string, number>>;
}

export interface PetriNet {
  readonly places: readonly string[];
  readonly transitions: readonly PetriTransition[];
  readonly initialMarking: Readonly<Record<string, number>>;
}

export interface ReachabilityEdge {
  readonly from: string;
  readonly transition: string;
  readonly to: string;
}

export interface ReachabilityAnalysis {
  readonly bounded: boolean;
  readonly reachableMarkings: readonly Readonly<Record<string, number>>[];
  readonly markingKeys: readonly string[];
  readonly edges: readonly ReachabilityEdge[];
  readonly deadlockMarkings: readonly string[];
  readonly liveTransitions: readonly string[];
  readonly deadTransitions: readonly string[];
  readonly maxTokensPerPlace: Readonly<Record<string, number>>;
  readonly isSafe: boolean;
}

export function markingKey(places: readonly string[], marking: Readonly<Record<string, number>>): string {
  return places.map((p) => `${p}:${marking[p] ?? 0}`).join(",");
}

export function isTransitionEnabled(
  marking: Readonly<Record<string, number>>,
  transition: PetriTransition
): boolean {
  for (const [place, needed] of Object.entries(transition.pre)) {
    if ((marking[place] ?? 0) < needed) return false;
  }
  return true;
}

export function getEnabledTransitions(
  net: PetriNet,
  marking: Readonly<Record<string, number>>
): PetriTransition[] {
  return net.transitions.filter((t) => isTransitionEnabled(marking, t));
}

export function fireTransition(
  net: PetriNet,
  marking: Readonly<Record<string, number>>,
  transitionId: string
): Record<string, number> {
  const tr = net.transitions.find((t) => t.id === transitionId);
  if (!tr) {
    throw new Error(`Unknown transition: ${transitionId}`);
  }
  if (!isTransitionEnabled(marking, tr)) {
    throw new Error(`Transition ${transitionId} is not enabled in current marking`);
  }
  const next: Record<string, number> = {};
  for (const p of net.places) {
    next[p] = (marking[p] ?? 0) - (tr.pre[p] ?? 0) + (tr.post[p] ?? 0);
  }
  return next;
}

/**
 * Execute a sequence of transition firings and return the resulting marking trace.
 */
export function simulateFiringSequence(
  net: PetriNet,
  sequence: readonly string[]
): Record<string, number>[] {
  const trace: Record<string, number>[] = [];
  let current: Record<string, number> = {};
  for (const p of net.places) {
    current[p] = net.initialMarking[p] ?? 0;
  }
  trace.push({ ...current });

  for (const trId of sequence) {
    current = fireTransition(net, current, trId);
    trace.push({ ...current });
  }
  return trace;
}

/**
 * Build the incidence matrix C = Post - Pre with rows = places, cols = transitions.
 */
export function buildIncidenceMatrix(net: PetriNet): number[][] {
  return net.places.map((p) =>
    net.transitions.map((t) => (t.post[p] ?? 0) - (t.pre[p] ?? 0))
  );
}

/**
 * Verify whether a place weight vector y is a P-invariant (y^T * C = 0),
 * meaning sum_p y[p] * M[p] is conserved across all reachable markings.
 */
export function verifyPInvariant(net: PetriNet, weights: Readonly<Record<string, number>>): boolean {
  for (const t of net.transitions) {
    let delta = 0;
    for (const p of net.places) {
      delta += (weights[p] ?? 0) * ((t.post[p] ?? 0) - (t.pre[p] ?? 0));
    }
    if (delta !== 0) return false;
  }
  return true;
}

/**
 * Explore the Petri net reachability graph up to maxMarkings states.
 * Computes deadlocks, 1-safety, dead transitions, and L1-live transitions.
 */
export function analyzePetriReachability(
  net: PetriNet,
  maxMarkings = 500
): ReachabilityAnalysis {
  const start: Record<string, number> = {};
  for (const p of net.places) {
    start[p] = net.initialMarking[p] ?? 0;
  }
  const startKey = markingKey(net.places, start);

  const visited = new Map<string, Record<string, number>>();
  visited.set(startKey, start);
  const queue: Array<{ key: string; marking: Record<string, number> }> = [
    { key: startKey, marking: start },
  ];

  const edges: ReachabilityEdge[] = [];
  const deadlockMarkings: string[] = [];
  const firedSet = new Set<string>();
  const maxTokensPerPlace: Record<string, number> = {};
  for (const p of net.places) {
    maxTokensPerPlace[p] = start[p] ?? 0;
  }

  let bounded = true;
  while (queue.length > 0) {
    const { key, marking } = queue.shift()!;
    const enabled = getEnabledTransitions(net, marking);
    if (enabled.length === 0) {
      deadlockMarkings.push(key);
      continue;
    }

    for (const tr of enabled) {
      firedSet.add(tr.id);
      const next = fireTransition(net, marking, tr.id);
      const nextKey = markingKey(net.places, next);
      edges.push({ from: key, transition: tr.id, to: nextKey });

      if (!visited.has(nextKey)) {
        if (visited.size >= maxMarkings) {
          bounded = false;
          continue;
        }
        visited.set(nextKey, next);
        for (const p of net.places) {
          const val = next[p] ?? 0;
          if (val > (maxTokensPerPlace[p] ?? 0)) {
            maxTokensPerPlace[p] = val;
          }
        }
        queue.push({ key: nextKey, marking: next });
      }
    }
  }

  const liveTransitions = net.transitions
    .map((t) => t.id)
    .filter((id) => firedSet.has(id))
    .sort();
  const deadTransitions = net.transitions
    .map((t) => t.id)
    .filter((id) => !firedSet.has(id))
    .sort();
  const isSafe = net.places.every((p) => (maxTokensPerPlace[p] ?? 0) <= 1);

  return {
    bounded,
    reachableMarkings: Array.from(visited.values()),
    markingKeys: Array.from(visited.keys()).sort(),
    edges,
    deadlockMarkings: deadlockMarkings.sort(),
    liveTransitions,
    deadTransitions,
    maxTokensPerPlace,
    isSafe,
  };
}

/**
 * Classic bounded producer-consumer Petri net with buffer capacity N.
 */
export function buildProducerConsumerNet(bufferCapacity = 2): PetriNet {
  return {
    places: ["prod_ready", "item_ready", "buf_full", "buf_empty", "cons_ready"],
    transitions: [
      {
        id: "produce",
        pre: { prod_ready: 1 },
        post: { item_ready: 1 },
      },
      {
        id: "put",
        pre: { item_ready: 1, buf_empty: 1 },
        post: { prod_ready: 1, buf_full: 1 },
      },
      {
        id: "take",
        pre: { buf_full: 1, cons_ready: 1 },
        post: { buf_empty: 1, cons_ready: 1 },
      },
    ],
    initialMarking: {
      prod_ready: 1,
      item_ready: 0,
      buf_full: 0,
      buf_empty: bufferCapacity,
      cons_ready: 1,
    },
  };
}
