/**
 * Monte Carlo Tree Search (MCTS) with UCB1 and PUCT selection rules
 * and deterministic seeded rollouts.
 */

import { SeededRng } from "../core/prng.js";
import type { GameState } from "./minimax_ab.js";

export interface MctsOptions {
  readonly iterations?: number;
  readonly explorationConstant?: number;
  readonly policy?: "ucb1" | "puct";
  readonly seed?: number;
  readonly priorFn?: <TMove>(state: GameState<TMove>, move: TMove) => number;
}

export interface MctsMoveStat<TMove> {
  readonly move: TMove;
  readonly visits: number;
  readonly totalValue: number;
  readonly meanValue: number;
}

export interface MctsResult<TMove> {
  readonly bestMove?: TMove;
  readonly totalSimulations: number;
  readonly rootValue: number;
  readonly stats: readonly MctsMoveStat<TMove>[];
}

class MctsNode<TMove> {
  public readonly state: GameState<TMove>;
  public readonly parent: MctsNode<TMove> | null;
  public readonly move: TMove | undefined;
  public readonly prior: number;
  public readonly untriedMoves: TMove[];
  public readonly children: MctsNode<TMove>[] = [];
  public visits = 0;
  public totalValue = 0;

  constructor(
    state: GameState<TMove>,
    parent: MctsNode<TMove> | null,
    move: TMove | undefined,
    prior: number
  ) {
    this.state = state;
    this.parent = parent;
    this.move = move;
    this.prior = prior;
    this.untriedMoves = state.getLegalMoves().slice();
  }

  public get qValue(): number {
    return this.visits > 0 ? this.totalValue / this.visits : 0;
  }

  public selectChild(c: number, policy: "ucb1" | "puct"): MctsNode<TMove> {
    let best = this.children[0]!;
    let bestScore = Number.NEGATIVE_INFINITY;
    const parentVisits = Math.max(1, this.visits);
    const logParent = Math.log(parentVisits);
    const sqrtParent = Math.sqrt(parentVisits);

    for (const child of this.children) {
      // Child stores value from parent's perspective (player who took the move).
      const exploit = child.visits > 0 ? child.totalValue / child.visits : 0;
      const explore =
        policy === "puct"
          ? c * child.prior * (sqrtParent / (1 + child.visits))
          : child.visits > 0
            ? c * Math.sqrt(logParent / child.visits)
            : Number.POSITIVE_INFINITY;
      const score = exploit + explore;
      if (score > bestScore) {
        bestScore = score;
        best = child;
      }
    }
    return best;
  }
}

/**
 * Run deterministic MCTS from the given root state and return visit statistics.
 */
export function runMcts<TMove>(
  rootState: GameState<TMove>,
  options: MctsOptions = {}
): MctsResult<TMove> {
  const iterations = options.iterations ?? 400;
  const c = options.explorationConstant ?? Math.SQRT2;
  const policy = options.policy ?? "ucb1";
  const rng = new SeededRng(options.seed ?? 1337);

  const root = new MctsNode<TMove>(rootState, null, undefined, 1);

  for (let i = 0; i < iterations; i++) {
    let node = root;

    // 1. Selection
    while (node.untriedMoves.length === 0 && node.children.length > 0 && !node.state.isTerminal()) {
      node = node.selectChild(c, policy);
    }

    // 2. Expansion
    if (node.untriedMoves.length > 0 && !node.state.isTerminal()) {
      const idx = rng.nextInt(0, node.untriedMoves.length - 1);
      const move = node.untriedMoves.splice(idx, 1)[0]!;
      const nextState = node.state.applyMove(move);
      const prior = options.priorFn
        ? options.priorFn(node.state, move)
        : 1 / Math.max(1, node.state.getLegalMoves().length);
      const child = new MctsNode<TMove>(nextState, node, move, prior);
      node.children.push(child);
      node = child;
    }

    // 3. Deterministic rollout
    let rolloutState = node.state;
    let rolloutDepth = 0;
    while (!rolloutState.isTerminal() && rolloutDepth < 64) {
      const legal = rolloutState.getLegalMoves();
      if (legal.length === 0) break;
      const move = legal[rng.nextInt(0, legal.length - 1)]!;
      rolloutState = rolloutState.applyMove(move);
      rolloutDepth++;
    }
    const terminalVal = rolloutState.isTerminal()
      ? rolloutState.getTerminalValue()
      : Math.tanh(rolloutState.evaluate());

    // 4. Backpropagation: each node stores cumulative value for the player who moved into it.
    let cursor: MctsNode<TMove> | null = node;
    while (cursor !== null) {
      cursor.visits++;
      if (cursor.parent !== null) {
        cursor.totalValue += cursor.parent.state.currentPlayer * terminalVal;
      } else {
        cursor.totalValue += rootState.currentPlayer * terminalVal;
      }
      cursor = cursor.parent;
    }
  }

  const stats: MctsMoveStat<TMove>[] = root.children
    .map((child) => ({
      move: child.move!,
      visits: child.visits,
      totalValue: child.totalValue,
      meanValue: child.qValue,
    }))
    .sort((a, b) => b.visits - a.visits || b.meanValue - a.meanValue);

  return {
    bestMove: stats[0]?.move,
    totalSimulations: root.visits,
    rootValue: root.qValue,
    stats,
  };
}
