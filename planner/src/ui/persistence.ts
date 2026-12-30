/**
 * Pluggable state persistence adapters with schema versioning and migration.
 */

import type { PlannerUiState } from "../core/types.js";

export const UI_STATE_SCHEMA_VERSION = 1;

export interface StorageAdapter {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface PersistedEnvelope {
  readonly schemaVersion: number;
  readonly savedAt: string;
  readonly state: PlannerUiState;
}

/**
 * In-memory storage adapter for Node tests and private browsing contexts.
 */
export class MemoryStorageAdapter implements StorageAdapter {
  private readonly store = new Map<string, string>();

  public getItem(key: string): string | null {
    return this.store.get(key) ?? null;
  }

  public setItem(key: string, value: string): void {
    this.store.set(key, value);
  }

  public removeItem(key: string): void {
    this.store.delete(key);
  }

  public clear(): void {
    this.store.clear();
  }

  public size(): number {
    return this.store.size;
  }
}

/**
 * Browser `localStorage` wrapper that fails gracefully when quota is full.
 */
export class SafeLocalStorageAdapter implements StorageAdapter {
  public getItem(key: string): string | null {
    try {
      return typeof localStorage !== "undefined" ? localStorage.getItem(key) : null;
    } catch {
      return null;
    }
  }

  public setItem(key: string, value: string): void {
    try {
      if (typeof localStorage !== "undefined") localStorage.setItem(key, value);
    } catch {
      // Ignore quota or privacy mode errors.
    }
  }

  public removeItem(key: string): void {
    try {
      if (typeof localStorage !== "undefined") localStorage.removeItem(key);
    } catch {
      // Ignore errors.
    }
  }
}

/**
 * Persist planner UI state inside a versioned JSON envelope.
 */
export function savePersistedState(
  adapter: StorageAdapter,
  key: string,
  state: PlannerUiState,
  savedAt = new Date().toISOString(),
): void {
  const envelope: PersistedEnvelope = {
    schemaVersion: UI_STATE_SCHEMA_VERSION,
    savedAt,
    state,
  };
  adapter.setItem(key, JSON.stringify(envelope));
}

/**
 * Load and validate a persisted planner UI state envelope.
 */
export function loadPersistedState(
  adapter: StorageAdapter,
  key: string,
): { readonly state: PlannerUiState; readonly savedAt: string } | null {
  const raw = adapter.getItem(key);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<PersistedEnvelope>;
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      parsed.schemaVersion !== UI_STATE_SCHEMA_VERSION ||
      !parsed.state ||
      !Array.isArray(parsed.state.blocks)
    ) {
      return null;
    }
    return {
      state: parsed.state,
      savedAt: typeof parsed.savedAt === "string" ? parsed.savedAt : "",
    };
  } catch {
    return null;
  }
}
