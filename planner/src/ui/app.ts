/**
 * Browser bootstrapper wiring PlannerStore, HTML components, event delegation,
 * localStorage persistence, and client-side `.ics` download.
 */

import type { PlannerUiState, StudyScenario, ThemeId } from "../core/types.js";
import { buildICalendarFromBlocks } from "../icalendar/export.js";
import {
  createInitialUiState,
  deleteBlock,
  runAutoPlan,
  setActiveTab,
  setTheme,
  toggleBlockCompleted,
  toggleBlockLocked,
} from "./actions.js";
import { renderPlannerViewHtml } from "./components.js";
import { PlannerStore } from "./store.js";

const DEFAULT_STORAGE_KEY = "studyforge-planner-state-v1";

/**
 * Trigger a browser file download for an exported `.ics` calendar string.
 */
export function triggerIcsDownload(icsContent: string, filename = "studyforge-plan.ics"): void {
  if (typeof document === "undefined" || typeof Blob === "undefined") return;
  const blob = new Blob([icsContent], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

/**
 * Save state JSON safely when `localStorage` is available.
 */
export function saveStateToStorage(state: PlannerUiState, key = DEFAULT_STORAGE_KEY): boolean {
  try {
    if (typeof localStorage === "undefined") return false;
    localStorage.setItem(key, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

/**
 * Load state JSON safely when `localStorage` is available.
 */
export function loadStateFromStorage(key = DEFAULT_STORAGE_KEY): PlannerUiState | null {
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as PlannerUiState;
  } catch {
    return null;
  }
}

/**
 * Mount the interactive StudyForge planner into a browser DOM container element.
 */
export function mountPlannerApp(
  container: HTMLElement,
  scenario: StudyScenario,
  options?: { readonly storageKey?: string; readonly day0?: string },
): { readonly store: PlannerStore; readonly destroy: () => void } {
  const storageKey = options?.storageKey ?? DEFAULT_STORAGE_KEY;
  const saved = loadStateFromStorage(storageKey);
  const initial =
    saved && saved.scenarioId === scenario.id
      ? saved
      : createInitialUiState(scenario, options?.day0 ?? "2026-10-01");

  const store = new PlannerStore(initial);

  const render = (state: PlannerUiState): void => {
    const info = store.historyInfo();
    container.innerHTML = renderPlannerViewHtml(state, scenario, info.canUndo, info.canRedo);
  };

  const unsubscribe = store.subscribe((state) => {
    render(state);
    saveStateToStorage(state, storageKey);
  });

  const handleClick = (event: Event): void => {
    const target = event.target as HTMLElement | null;
    const btn = target?.closest("[data-action]") as HTMLElement | null;
    if (!btn) return;
    const action = btn.dataset.action;
    const blockId = btn.dataset.blockId ?? "";

    switch (action) {
      case "tab": {
        const tab = btn.dataset.tab as PlannerUiState["activeTab"] | undefined;
        if (tab) store.update((s) => setActiveTab(s, tab), false);
        break;
      }
      case "undo":
        store.undo();
        break;
      case "redo":
        store.redo();
        break;
      case "autoplan":
        store.update((s) => runAutoPlan(s, scenario));
        break;
      case "export-ics": {
        const state = store.getState();
        const ics = buildICalendarFromBlocks(state.blocks, {
          day0: state.day0,
          calendarName: scenario.title,
        });
        triggerIcsDownload(ics, `${scenario.id}.ics`);
        break;
      }
      case "toggle-complete":
        if (blockId) store.update((s) => toggleBlockCompleted(s, blockId));
        break;
      case "toggle-lock":
        if (blockId) store.update((s) => toggleBlockLocked(s, blockId));
        break;
      case "delete-block":
        if (blockId) store.update((s) => deleteBlock(s, blockId));
        break;
      default:
        break;
    }
  };

  const handleChange = (event: Event): void => {
    const target = event.target as HTMLSelectElement | null;
    if (!target) return;
    if (target.dataset.action === "theme") {
      store.update((s) => setTheme(s, target.value as ThemeId), false);
    }
  };

  container.addEventListener("click", handleClick);
  container.addEventListener("change", handleChange);
  render(store.getState());

  return {
    store,
    destroy: () => {
      unsubscribe();
      container.removeEventListener("click", handleClick);
      container.removeEventListener("change", handleChange);
    },
  };
}
