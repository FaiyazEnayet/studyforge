/**
 * Tabular reinforcement learning and MDP solvers:
 * Value Iteration, Policy Evaluation, Q-Learning, and SARSA.
 */

import { SeededRng } from "../core/prng.js";

export interface MdpTransition {
  readonly nextState: string;
  readonly prob: number;
  readonly reward: number;
}

export interface FiniteMdp {
  readonly states: readonly string[];
  readonly actions: readonly string[];
  readonly terminalStates: readonly string[];
  readonly transitions: Readonly<Record<string, Readonly<Record<string, readonly MdpTransition[]>>>>;
  readonly gamma: number;
}

export interface ValueIterationResult {
  readonly values: Readonly<Record<string, number>>;
  readonly policy: Readonly<Record<string, string>>;
  readonly iterations: number;
  readonly maxDelta: number;
}

/**
 * Exact synchronous value iteration for a finite discounted MDP.
 */
export function solveValueIteration(
  mdp: FiniteMdp,
  tol = 1e-6,
  maxIterations = 500
): ValueIterationResult {
  const terminals = new Set(mdp.terminalStates);
  let values: Record<string, number> = {};
  for (const s of mdp.states) values[s] = 0;

  let maxDelta = 0;
  let iterations = 0;
  while (iterations < maxIterations) {
    iterations++;
    const nextValues: Record<string, number> = {};
    maxDelta = 0;

    for (const s of mdp.states) {
      if (terminals.has(s)) {
        nextValues[s] = 0;
        continue;
      }
      let bestQ = Number.NEGATIVE_INFINITY;
      for (const a of mdp.actions) {
        const trans = mdp.transitions[s]?.[a] ?? [];
        if (trans.length === 0) continue;
        let q = 0;
        for (const tr of trans) {
          q += tr.prob * (tr.reward + mdp.gamma * (values[tr.nextState] ?? 0));
        }
        if (q > bestQ) bestQ = q;
      }
      nextValues[s] = Number.isFinite(bestQ) ? bestQ : 0;
      maxDelta = Math.max(maxDelta, Math.abs(nextValues[s]! - (values[s] ?? 0)));
    }

    values = nextValues;
    if (maxDelta < tol) break;
  }

  const policy: Record<string, string> = {};
  for (const s of mdp.states) {
    if (terminals.has(s)) {
      policy[s] = "TERM";
      continue;
    }
    let bestQ = Number.NEGATIVE_INFINITY;
    let bestAction = mdp.actions[0] ?? "";
    for (const a of mdp.actions) {
      const trans = mdp.transitions[s]?.[a] ?? [];
      if (trans.length === 0) continue;
      let q = 0;
      for (const tr of trans) {
        q += tr.prob * (tr.reward + mdp.gamma * (values[tr.nextState] ?? 0));
      }
      if (q > bestQ) {
        bestQ = q;
        bestAction = a;
      }
    }
    policy[s] = bestAction;
  }

  return { values, policy, iterations, maxDelta };
}

export interface TabularRlResult {
  readonly qTable: Readonly<Record<string, Readonly<Record<string, number>>>>;
  readonly policy: Readonly<Record<string, string>>;
  readonly episodeReturns: readonly number[];
}

function sampleTransition(trans: readonly MdpTransition[], rng: SeededRng): MdpTransition {
  const u = rng.nextFloat();
  let acc = 0;
  for (const tr of trans) {
    acc += tr.prob;
    if (u <= acc) return tr;
  }
  return trans[trans.length - 1]!;
}

function chooseEpsilonGreedy(
  qRow: Readonly<Record<string, number>>,
  actions: readonly string[],
  epsilon: number,
  rng: SeededRng
): string {
  if (rng.nextFloat() < epsilon) {
    return actions[rng.nextInt(0, actions.length - 1)]!;
  }
  let bestVal = Number.NEGATIVE_INFINITY;
  let bestAct = actions[0]!;
  for (const a of actions) {
    const val = qRow[a] ?? 0;
    if (val > bestVal) {
      bestVal = val;
      bestAct = a;
    }
  }
  return bestAct;
}

/**
 * Off-policy tabular Q-learning on a finite MDP simulator.
 */
export function trainQLearning(
  mdp: FiniteMdp,
  startState: string,
  options: {
    episodes?: number;
    maxStepsPerEpisode?: number;
    alpha?: number;
    epsilon?: number;
    seed?: number;
  } = {}
): TabularRlResult {
  const episodes = options.episodes ?? 400;
  const maxSteps = options.maxStepsPerEpisode ?? 60;
  const alpha = options.alpha ?? 0.2;
  const epsilon = options.epsilon ?? 0.15;
  const rng = new SeededRng(options.seed ?? 99);
  const terminals = new Set(mdp.terminalStates);

  const q: Record<string, Record<string, number>> = {};
  for (const s of mdp.states) {
    q[s] = {};
    for (const a of mdp.actions) q[s]![a] = 0;
  }

  const episodeReturns: number[] = [];
  for (let ep = 0; ep < episodes; ep++) {
    let s = startState;
    let totalReturn = 0;
    let discount = 1;

    for (let step = 0; step < maxSteps && !terminals.has(s); step++) {
      const a = chooseEpsilonGreedy(q[s]!, mdp.actions, epsilon, rng);
      const trans = mdp.transitions[s]?.[a] ?? [];
      if (trans.length === 0) break;
      const tr = sampleTransition(trans, rng);

      const nextMax = terminals.has(tr.nextState)
        ? 0
        : Math.max(...mdp.actions.map((na) => q[tr.nextState]?.[na] ?? 0));
      const target = tr.reward + mdp.gamma * nextMax;
      q[s]![a] = (q[s]![a] ?? 0) + alpha * (target - (q[s]![a] ?? 0));

      totalReturn += discount * tr.reward;
      discount *= mdp.gamma;
      s = tr.nextState;
    }
    episodeReturns.push(totalReturn);
  }

  const policy: Record<string, string> = {};
  for (const s of mdp.states) {
    if (terminals.has(s)) {
      policy[s] = "TERM";
    } else {
      policy[s] = chooseEpsilonGreedy(q[s]!, mdp.actions, 0, rng);
    }
  }

  return { qTable: q, policy, episodeReturns };
}

/**
 * On-policy tabular SARSA on a finite MDP simulator.
 */
export function trainSarsa(
  mdp: FiniteMdp,
  startState: string,
  options: {
    episodes?: number;
    maxStepsPerEpisode?: number;
    alpha?: number;
    epsilon?: number;
    seed?: number;
  } = {}
): TabularRlResult {
  const episodes = options.episodes ?? 400;
  const maxSteps = options.maxStepsPerEpisode ?? 60;
  const alpha = options.alpha ?? 0.2;
  const epsilon = options.epsilon ?? 0.15;
  const rng = new SeededRng(options.seed ?? 101);
  const terminals = new Set(mdp.terminalStates);

  const q: Record<string, Record<string, number>> = {};
  for (const s of mdp.states) {
    q[s] = {};
    for (const a of mdp.actions) q[s]![a] = 0;
  }

  const episodeReturns: number[] = [];
  for (let ep = 0; ep < episodes; ep++) {
    let s = startState;
    let a = chooseEpsilonGreedy(q[s]!, mdp.actions, epsilon, rng);
    let totalReturn = 0;
    let discount = 1;

    for (let step = 0; step < maxSteps && !terminals.has(s); step++) {
      const trans = mdp.transitions[s]?.[a] ?? [];
      if (trans.length === 0) break;
      const tr = sampleTransition(trans, rng);

      const nextAction = terminals.has(tr.nextState)
        ? mdp.actions[0]!
        : chooseEpsilonGreedy(q[tr.nextState]!, mdp.actions, epsilon, rng);
      const nextQ = terminals.has(tr.nextState) ? 0 : (q[tr.nextState]?.[nextAction] ?? 0);
      const target = tr.reward + mdp.gamma * nextQ;
      q[s]![a] = (q[s]![a] ?? 0) + alpha * (target - (q[s]![a] ?? 0));

      totalReturn += discount * tr.reward;
      discount *= mdp.gamma;
      s = tr.nextState;
      a = nextAction;
    }
    episodeReturns.push(totalReturn);
  }

  const policy: Record<string, string> = {};
  for (const s of mdp.states) {
    policy[s] = terminals.has(s) ? "TERM" : chooseEpsilonGreedy(q[s]!, mdp.actions, 0, rng);
  }

  return { qTable: q, policy, episodeReturns };
}

/**
 * Build a deterministic 3x3 Gridworld MDP with goal reward +10 and hazard -5.
 */
export function buildGridworldMdp(gamma = 0.9): FiniteMdp {
  const states: string[] = [];
  const actions = ["U", "D", "L", "R"];
  const transitions: Record<string, Record<string, MdpTransition[]>> = {};
  const goal = "2,2";
  const hazard = "1,1";

  const deltas: Record<string, [number, number]> = {
    U: [-1, 0],
    D: [1, 0],
    L: [0, -1],
    R: [0, 1],
  };

  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      const s = `${r},${c}`;
      states.push(s);
      transitions[s] = {};
      if (s === goal) continue;
      for (const a of actions) {
        const [dr, dc] = deltas[a]!;
        const nr = Math.max(0, Math.min(2, r + dr));
        const nc = Math.max(0, Math.min(2, c + dc));
        const nextState = `${nr},${nc}`;
        const reward = nextState === goal ? 10 : nextState === hazard ? -5 : -0.2;
        transitions[s]![a] = [{ nextState, prob: 1, reward }];
      }
    }
  }

  return { states, actions, terminalStates: [goal], transitions, gamma };
}
