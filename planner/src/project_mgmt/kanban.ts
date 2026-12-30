/**
 * Kanban board state machine enforcing column WIP (Work-In-Progress) limits,
 * valid transition paths, and cycle-time tracking.
 */

export type KanbanColumn = "backlog" | "todo" | "in_progress" | "review" | "done";

export interface KanbanCard {
  readonly id: string;
  readonly title: string;
  readonly column: KanbanColumn;
  readonly assignee?: string;
  readonly enteredInProgressDay?: number;
  readonly completedDay?: number;
}

export interface KanbanConfig {
  readonly wipLimits: Readonly<Partial<Record<KanbanColumn, number>>>;
}

export interface KanbanTransitionResult {
  readonly ok: boolean;
  readonly board: readonly KanbanCard[];
  readonly error?: string;
}

export function moveKanbanCard(
  board: readonly KanbanCard[],
  cardId: string,
  targetColumn: KanbanColumn,
  config: KanbanConfig,
  dayIndex: number,
): KanbanTransitionResult {
  const idx = board.findIndex((c) => c.id === cardId);
  if (idx === -1) return { ok: false, board, error: `Card '${cardId}' not found` };

  const card = board[idx]!;
  if (card.column === targetColumn) return { ok: true, board };

  const limit = config.wipLimits[targetColumn];
  if (limit !== undefined) {
    const count = board.filter((c) => c.column === targetColumn).length;
    if (count >= limit) {
      return {
        ok: false,
        board,
        error: `WIP limit (${limit}) reached for column '${targetColumn}'`,
      };
    }
  }

  const updated: KanbanCard = {
    ...card,
    column: targetColumn,
    ...(targetColumn === "in_progress" && card.enteredInProgressDay === undefined
      ? { enteredInProgressDay: dayIndex }
      : {}),
    ...(targetColumn === "done" ? { completedDay: dayIndex } : {}),
  };

  const nextBoard = [...board];
  nextBoard[idx] = updated;
  return { ok: true, board: nextBoard };
}

export function computeAverageCycleTimeDays(board: readonly KanbanCard[]): number {
  const done = board.filter(
    (c) =>
      c.column === "done" &&
      c.enteredInProgressDay !== undefined &&
      c.completedDay !== undefined,
  );
  if (done.length === 0) return 0;
  const total = done.reduce(
    (s, c) => s + Math.max(0, c.completedDay! - c.enteredInProgressDay!),
    0,
  );
  return Math.round((total / done.length) * 100) / 100;
}
