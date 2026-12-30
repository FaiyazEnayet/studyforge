/**
 * Discrete Bayesian Network DAG inference:
 * - Conditional probability table (CPT) factor representation
 * - Exact inference via Variable Elimination (multiply + sum-out + normalize)
 * - Approximate inference via Likelihood Weighting with seeded PRNG
 */

import { SeededRng } from "../core/prng.js";

export interface BayesNode {
  readonly name: string;
  readonly states: readonly string[];
  readonly parents: readonly string[];
  /**
   * Conditional probabilities keyed by parent assignment joined with "|",
   * e.g. "" for root nodes, "T|F" for two parents.
   * Each array aligns 1-to-1 with `states`.
   */
  readonly cpt: Readonly<Record<string, readonly number[]>>;
}

interface Factor {
  vars: string[];
  stateMap: Map<string, readonly string[]>;
  table: Map<string, number>;
}

function makeKey(vars: readonly string[], assignment: Readonly<Record<string, string>>): string {
  return vars.map((v) => assignment[v] ?? "").join("|");
}

function forEachAssignment(
  vars: readonly string[],
  stateMap: Map<string, readonly string[]>,
  fn: (assignment: Record<string, string>) => void,
): void {
  const cur: Record<string, string> = {};
  function rec(idx: number): void {
    if (idx === vars.length) {
      fn(cur);
      return;
    }
    const v = vars[idx]!;
    for (const st of stateMap.get(v) ?? []) {
      cur[v] = st;
      rec(idx + 1);
    }
  }
  rec(0);
}

function restrictFactor(
  factor: Factor,
  evidence: Readonly<Record<string, string>>,
): Factor {
  const newVars = factor.vars.filter((v) => !(v in evidence));
  const table = new Map<string, number>();

  forEachAssignment(newVars, factor.stateMap, (asgn) => {
    const full: Record<string, string> = { ...asgn, ...evidence };
    const val = factor.table.get(makeKey(factor.vars, full)) ?? 0;
    table.set(makeKey(newVars, asgn), val);
  });

  return { vars: newVars, stateMap: factor.stateMap, table };
}

function multiplyFactors(a: Factor, b: Factor): Factor {
  const varSet = new Set<string>([...a.vars, ...b.vars]);
  const vars = Array.from(varSet);
  const table = new Map<string, number>();

  forEachAssignment(vars, a.stateMap, (asgn) => {
    const va = a.table.get(makeKey(a.vars, asgn)) ?? 0;
    const vb = b.table.get(makeKey(b.vars, asgn)) ?? 0;
    table.set(makeKey(vars, asgn), va * vb);
  });

  return { vars, stateMap: a.stateMap, table };
}

function sumOutVariable(factor: Factor, varName: string): Factor {
  const newVars = factor.vars.filter((v) => v !== varName);
  const table = new Map<string, number>();
  const states = factor.stateMap.get(varName) ?? [];

  forEachAssignment(newVars, factor.stateMap, (asgn) => {
    let sum = 0;
    for (const st of states) {
      const full: Record<string, string> = { ...asgn, [varName]: st };
      sum += factor.table.get(makeKey(factor.vars, full)) ?? 0;
    }
    table.set(makeKey(newVars, asgn), sum);
  });

  return { vars: newVars, stateMap: factor.stateMap, table };
}

/**
 * Computes topological ordering of Bayesian Network nodes (parents before children).
 */
export function topologicalOrderBayesNet(nodes: readonly BayesNode[]): BayesNode[] {
  const nodeMap = new Map<string, BayesNode>();
  for (const n of nodes) nodeMap.set(n.name, n);
  const visited = new Set<string>();
  const order: BayesNode[] = [];

  function visit(name: string): void {
    if (visited.has(name)) return;
    visited.add(name);
    const node = nodeMap.get(name);
    if (!node) return;
    for (const p of node.parents) visit(p);
    order.push(node);
  }
  for (const n of nodes) visit(n.name);
  return order;
}

/**
 * Exact posterior distribution P(query | evidence) using Variable Elimination.
 */
export function bayesNetVariableElimination(
  nodes: readonly BayesNode[],
  queryVar: string,
  evidence: Readonly<Record<string, string>> = {},
): Record<string, number> {
  const stateMap = new Map<string, readonly string[]>();
  for (const n of nodes) stateMap.set(n.name, n.states);

  let factors: Factor[] = nodes.map((node) => {
    const vars = [...node.parents, node.name];
    const table = new Map<string, number>();
    forEachAssignment(node.parents, stateMap, (pAsgn) => {
      const pKey = makeKey(node.parents, pAsgn);
      const probs = node.cpt[pKey];
      if (!probs) return;
      node.states.forEach((st, idx) => {
        const full = { ...pAsgn, [node.name]: st };
        table.set(makeKey(vars, full), probs[idx] ?? 0);
      });
    });
    const raw: Factor = { vars, stateMap, table };
    return restrictFactor(raw, evidence);
  });

  const hiddenVars = nodes
    .map((n) => n.name)
    .filter((name) => name !== queryVar && !(name in evidence));

  for (const h of hiddenVars) {
    const containing = factors.filter((f) => f.vars.includes(h));
    if (containing.length === 0) continue;
    const remaining = factors.filter((f) => !f.vars.includes(h));
    let prod = containing[0]!;
    for (let i = 1; i < containing.length; i++) {
      prod = multiplyFactors(prod, containing[i]!);
    }
    remaining.push(sumOutVariable(prod, h));
    factors = remaining;
  }

  let result = factors[0]!;
  for (let i = 1; i < factors.length; i++) {
    result = multiplyFactors(result, factors[i]!);
  }

  const dist: Record<string, number> = {};
  let total = 0;
  for (const st of stateMap.get(queryVar) ?? []) {
    const val = result.table.get(makeKey(result.vars, { [queryVar]: st })) ?? 0;
    dist[st] = val;
    total += val;
  }
  if (total > 0) {
    for (const k of Object.keys(dist)) dist[k] = dist[k]! / total;
  }
  return dist;
}

/**
 * Approximate posterior P(query | evidence) using Likelihood Weighting.
 */
export function bayesNetLikelihoodWeighting(
  nodes: readonly BayesNode[],
  queryVar: string,
  evidence: Readonly<Record<string, string>>,
  samples = 5000,
  seed = 42,
): Record<string, number> {
  const rng = new SeededRng(seed);
  const topo = topologicalOrderBayesNet(nodes);
  const weights: Record<string, number> = {};
  const queryNode = nodes.find((n) => n.name === queryVar);
  if (!queryNode) throw new Error(`Unknown query variable: ${queryVar}`);
  for (const st of queryNode.states) weights[st] = 0;

  for (let s = 0; s < samples; s++) {
    const sample: Record<string, string> = {};
    let w = 1.0;
    for (const node of topo) {
      const pKey = makeKey(node.parents, sample);
      const probs = node.cpt[pKey] ?? [];
      if (node.name in evidence) {
        const evVal = evidence[node.name]!;
        sample[node.name] = evVal;
        const idx = node.states.indexOf(evVal);
        w *= idx >= 0 ? (probs[idx] ?? 0) : 0;
      } else {
        const u = rng.nextFloat();
        let cdf = 0;
        let chosen = node.states[node.states.length - 1]!;
        for (let i = 0; i < node.states.length; i++) {
          cdf += probs[i] ?? 0;
          if (u <= cdf) {
            chosen = node.states[i]!;
            break;
          }
        }
        sample[node.name] = chosen;
      }
    }
    const qVal = sample[queryVar]!;
    weights[qVal] = (weights[qVal] ?? 0) + w;
  }

  const total = Object.values(weights).reduce((a, b) => a + b, 0);
  const out: Record<string, number> = {};
  for (const st of queryNode.states) {
    out[st] = total > 0 ? (weights[st] ?? 0) / total : 1 / queryNode.states.length;
  }
  return out;
}
