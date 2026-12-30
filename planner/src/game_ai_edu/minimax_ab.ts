/**
 * Adversarial game search: Minimax with alpha-beta pruning, transposition
 * table (EXACT/LOWER/UPPER bounds), iterative deepening, and Tic-Tac-Toe helper.
 */

export interface GameState<TMove> {
  readonly currentPlayer: 1 | -1;
  getKey(): string;
  getLegalMoves(): readonly TMove[];
  applyMove(move: TMove): GameState<TMove>;
  isTerminal(): boolean;
  /** Terminal score from Player +1's perspective. */
  getTerminalValue(): number;
  /** Heuristic evaluation from Player +1's perspective. */
  evaluate(): number;
}

type TtFlag = "EXACT" | "LOWER" | "UPPER";

interface TtEntry<TMove> {
  readonly depth: number;
  readonly value: number;
  readonly flag: TtFlag;
  readonly bestMove?: TMove;
}

export interface SearchStats<TMove> {
  readonly bestMove?: TMove;
  readonly score: number;
  readonly depthReached: number;
  readonly nodesVisited: number;
  readonly betaCutoffs: number;
  readonly ttHits: number;
  readonly pvLine: readonly TMove[];
}

/**
 * Search a two-player zero-sum game tree using negamax with alpha-beta
 * pruning, transposition table lookups, and iterative deepening.
 */
export function searchAlphaBeta<TMove>(
  root: GameState<TMove>,
  maxDepth: number
): SearchStats<TMove> {
  const tt = new Map<string, TtEntry<TMove>>();
  let nodesVisited = 0;
  let betaCutoffs = 0;
  let ttHits = 0;

  const negamax = (
    state: GameState<TMove>,
    depth: number,
    alpha: number,
    beta: number
  ): { value: number; bestMove?: TMove } => {
    nodesVisited++;
    const origAlpha = alpha;
    const key = state.getKey();
    const cached = tt.get(key);
    if (cached && cached.depth >= depth) {
      ttHits++;
      if (cached.flag === "EXACT") {
        return { value: cached.value, bestMove: cached.bestMove };
      }
      if (cached.flag === "LOWER") {
        alpha = Math.max(alpha, cached.value);
      } else {
        beta = Math.min(beta, cached.value);
      }
      if (alpha >= beta) {
        return { value: cached.value, bestMove: cached.bestMove };
      }
    }

    if (state.isTerminal()) {
      return { value: state.currentPlayer * state.getTerminalValue() };
    }
    if (depth === 0) {
      return { value: state.currentPlayer * state.evaluate() };
    }

    const moves = state.getLegalMoves().slice();
    // Move ordering: try TT best move first.
    if (cached?.bestMove !== undefined) {
      const idx = moves.indexOf(cached.bestMove);
      if (idx > 0) {
        const first = moves[idx]!;
        moves.splice(idx, 1);
        moves.unshift(first);
      }
    }

    let bestValue = Number.NEGATIVE_INFINITY;
    let bestMove: TMove | undefined = moves[0];

    for (const move of moves) {
      const child = state.applyMove(move);
      const res = negamax(child, depth - 1, -beta, -alpha);
      const val = -res.value;
      if (val > bestValue) {
        bestValue = val;
        bestMove = move;
      }
      if (val > alpha) alpha = val;
      if (alpha >= beta) {
        betaCutoffs++;
        break;
      }
    }

    const flag: TtFlag =
      bestValue <= origAlpha ? "UPPER" : bestValue >= beta ? "LOWER" : "EXACT";
    tt.set(key, { depth, value: bestValue, flag, bestMove });
    return { value: bestValue, bestMove };
  };

  let finalScore = 0;
  let finalMove: TMove | undefined;
  for (let d = 1; d <= maxDepth; d++) {
    const res = negamax(root, d, -1e6, 1e6);
    finalScore = res.value;
    finalMove = res.bestMove;
  }

  // Extract principal variation from transposition table.
  const pvLine: TMove[] = [];
  let cursor = root;
  const seen = new Set<string>();
  for (let step = 0; step < maxDepth; step++) {
    const k = cursor.getKey();
    if (seen.has(k) || cursor.isTerminal()) break;
    seen.add(k);
    const entry = tt.get(k);
    if (!entry || entry.bestMove === undefined) break;
    pvLine.push(entry.bestMove);
    cursor = cursor.applyMove(entry.bestMove);
  }

  return {
    bestMove: finalMove,
    score: finalScore,
    depthReached: maxDepth,
    nodesVisited,
    betaCutoffs,
    ttHits,
    pvLine,
  };
}

const WIN_LINES = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6],
] as const;

/**
 * Immutable 3x3 Tic-Tac-Toe game state implementing GameState<number>.
 */
export class TicTacToeState implements GameState<number> {
  public readonly board: readonly number[];
  public readonly currentPlayer: 1 | -1;

  constructor(board?: readonly number[], currentPlayer: 1 | -1 = 1) {
    this.board = board ? board.slice() : new Array<number>(9).fill(0);
    this.currentPlayer = currentPlayer;
  }

  public getKey(): string {
    return `${this.currentPlayer}:${this.board.join(",")}`;
  }

  public getWinner(): 1 | -1 | 0 {
    for (const [a, b, c] of WIN_LINES) {
      const sum = (this.board[a] ?? 0) + (this.board[b] ?? 0) + (this.board[c] ?? 0);
      if (sum === 3) return 1;
      if (sum === -3) return -1;
    }
    return 0;
  }

  public getLegalMoves(): number[] {
    if (this.getWinner() !== 0) return [];
    const moves: number[] = [];
    for (let i = 0; i < 9; i++) {
      if (this.board[i] === 0) moves.push(i);
    }
    return moves;
  }

  public applyMove(move: number): TicTacToeState {
    if (this.board[move] !== 0) {
      throw new Error(`Cell ${move} is already occupied`);
    }
    const next = this.board.slice();
    next[move] = this.currentPlayer;
    return new TicTacToeState(next, this.currentPlayer === 1 ? -1 : 1);
  }

  public isTerminal(): boolean {
    return this.getWinner() !== 0 || this.board.every((cell) => cell !== 0);
  }

  public getTerminalValue(): number {
    return this.getWinner();
  }

  public evaluate(): number {
    const winner = this.getWinner();
    if (winner !== 0) return winner * 10;
    let score = 0;
    for (const [a, b, c] of WIN_LINES) {
      const vals = [this.board[a] ?? 0, this.board[b] ?? 0, this.board[c] ?? 0];
      const hasX = vals.includes(1);
      const hasO = vals.includes(-1);
      if (hasX && !hasO) score += 0.2 * vals.filter((v) => v === 1).length;
      if (hasO && !hasX) score -= 0.2 * vals.filter((v) => v === -1).length;
    }
    return score;
  }
}
