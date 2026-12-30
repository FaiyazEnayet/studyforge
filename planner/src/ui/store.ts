/**
 * Immutable planner state store with bounded undo/redo history and subscriptions.
 */

import type { PlannerUiState } from "../core/types.js";

export type StateListener = (state: PlannerUiState) => void;

export interface StoreSnapshotInfo {
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly pastCount: number;
  readonly futureCount: number;
}

/**
 * Lightweight, zero-dependency immutable store suitable for Node tests and browsers.
 */
export class PlannerStore {
  private current: PlannerUiState;
  private readonly past: PlannerUiState[] = [];
  private readonly future: PlannerUiState[] = [];
  private readonly listeners = new Set<StateListener>();
  private readonly maxHistory: number;

  constructor(initialState: PlannerUiState, maxHistory = 50) {
    this.current = initialState;
    this.maxHistory = Math.max(1, maxHistory);
  }

  /**
   * Read the current immutable state snapshot.
   */
  public getState(): PlannerUiState {
    return this.current;
  }

  /**
   * Commit a new state snapshot. When `recordHistory` is true, pushes the
   * previous state onto the undo stack and clears redo history.
   */
  public setState(next: PlannerUiState, recordHistory = true): void {
    if (next === this.current) return;
    if (recordHistory) {
      this.past.push(this.current);
      if (this.past.length > this.maxHistory) {
        this.past.shift();
      }
      this.future.length = 0;
    }
    this.current = next;
    this.notify();
  }

  /**
   * Apply a pure updater function to the current state.
   */
  public update(updater: (state: PlannerUiState) => PlannerUiState, recordHistory = true): void {
    this.setState(updater(this.current), recordHistory);
  }

  /**
   * Undo the most recent recorded state transition.
   */
  public undo(): boolean {
    const prev = this.past.pop();
    if (!prev) return false;
    this.future.push(this.current);
    this.current = prev;
    this.notify();
    return true;
  }

  /**
   * Redo the most recently undone state transition.
   */
  public redo(): boolean {
    const next = this.future.pop();
    if (!next) return false;
    this.past.push(this.current);
    this.current = next;
    this.notify();
    return true;
  }

  /**
   * Inspect undo/redo stack availability.
   */
  public historyInfo(): StoreSnapshotInfo {
    return {
      canUndo: this.past.length > 0,
      canRedo: this.future.length > 0,
      pastCount: this.past.length,
      futureCount: this.future.length,
    };
  }

  /**
   * Subscribe to state changes. Returns an unsubscribe function.
   */
  public subscribe(listener: StateListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Reset history stacks without changing the current state.
   */
  public clearHistory(): void {
    this.past.length = 0;
    this.future.length = 0;
  }

  private notify(): void {
    for (const listener of this.listeners) {
      listener(this.current);
    }
  }
}
