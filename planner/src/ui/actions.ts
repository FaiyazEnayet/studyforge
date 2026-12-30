/**
 * Pure state reducer actions for interactive schedule editing.
 */

import type {
  PlannerUiState,
  ScheduledBlock,
  ScheduleFilterState,
  StudyScenario,
  ThemeId,
} from "../core/types.js";
import { scheduleGreedy } from "../scheduler/greedy.js";
import { replanSchedule } from "../scheduler/replan.js";

export const DEFAULT_FILTERS: ScheduleFilterState = {
  query: "",
  examIds: [],
  severities: [],
  dayStart: null,
  dayEnd: null,
  showCompleted: true,
  showLockedOnly: false,
  sortBy: "chronological",
};

/**
 * Create an initial UI state from a scenario preset and optional day0 anchor.
 */
export function createInitialUiState(
  scenario: StudyScenario,
  day0 = "2026-10-01",
): PlannerUiState {
  const plan = scheduleGreedy(scenario);
  return {
    scenarioId: scenario.id,
    blocks: plan.blocks,
    busyWindows: scenario.busyWindows ?? [],
    restDays: scenario.restDays,
    selectedBlockId: null,
    day0,
    dailyBudgetMinutes: scenario.dailyBudgetMinutes,
    maxConsecutiveMinutes: 120,
    minBreakMinutes: Math.max(5, scenario.breakMinutes),
    minDeadlineBufferDays: 1,
    theme: "light",
    activeTab: "calendar",
    filters: DEFAULT_FILTERS,
    dirty: false,
  };
}

/**
 * Add a new block if its ID is unique.
 */
export function addBlock(state: PlannerUiState, block: ScheduledBlock): PlannerUiState {
  if (state.blocks.some((b) => b.blockId === block.blockId)) {
    return state;
  }
  return {
    ...state,
    blocks: [...state.blocks, block],
    selectedBlockId: block.blockId,
    dirty: true,
  };
}

/**
 * Remove a block by ID.
 */
export function deleteBlock(state: PlannerUiState, blockId: string): PlannerUiState {
  const filtered = state.blocks.filter((b) => b.blockId !== blockId);
  if (filtered.length === state.blocks.length) return state;
  return {
    ...state,
    blocks: filtered,
    selectedBlockId: state.selectedBlockId === blockId ? null : state.selectedBlockId,
    dirty: true,
  };
}

/**
 * Move a block to a new day/start minute preserving its duration.
 */
export function moveBlock(
  state: PlannerUiState,
  blockId: string,
  targetDay: number,
  targetStartMinute: number,
): PlannerUiState {
  let changed = false;
  const blocks = state.blocks.map((b) => {
    if (b.blockId !== blockId || b.locked) return b;
    const duration = b.endMinute - b.startMinute;
    const clampedStart = Math.max(0, Math.min(1440 - duration, Math.round(targetStartMinute)));
    const clampedDay = Math.max(0, Math.round(targetDay));
    if (clampedDay === b.dayIndex && clampedStart === b.startMinute) return b;
    changed = true;
    return {
      ...b,
      dayIndex: clampedDay,
      startMinute: clampedStart,
      endMinute: clampedStart + duration,
    };
  });
  return changed ? { ...state, blocks, dirty: true } : state;
}

/**
 * Resize a block's duration within [5, 360] minutes clamped to midnight.
 */
export function resizeBlock(
  state: PlannerUiState,
  blockId: string,
  newDurationMinutes: number,
): PlannerUiState {
  let changed = false;
  const blocks = state.blocks.map((b) => {
    if (b.blockId !== blockId || b.locked) return b;
    const maxAllowed = 1440 - b.startMinute;
    const dur = Math.max(5, Math.min(Math.min(360, maxAllowed), Math.round(newDurationMinutes)));
    if (dur === b.endMinute - b.startMinute) return b;
    changed = true;
    return {
      ...b,
      endMinute: b.startMinute + dur,
    };
  });
  return changed ? { ...state, blocks, dirty: true } : state;
}

/**
 * Toggle completion flag for a block.
 */
export function toggleBlockCompleted(state: PlannerUiState, blockId: string): PlannerUiState {
  return {
    ...state,
    blocks: state.blocks.map((b) =>
      b.blockId === blockId ? { ...b, completed: !b.completed } : b,
    ),
    dirty: true,
  };
}

/**
 * Toggle lock flag for a block.
 */
export function toggleBlockLocked(state: PlannerUiState, blockId: string): PlannerUiState {
  return {
    ...state,
    blocks: state.blocks.map((b) =>
      b.blockId === blockId ? { ...b, locked: !b.locked } : b,
    ),
    dirty: true,
  };
}

/**
 * Toggle a day offset in the rest-day list.
 */
export function toggleRestDay(state: PlannerUiState, dayIndex: number): PlannerUiState {
  const exists = state.restDays.includes(dayIndex);
  const next = exists
    ? state.restDays.filter((d) => d !== dayIndex)
    : [...state.restDays, dayIndex].sort((a, b) => a - b);
  return { ...state, restDays: next, dirty: true };
}

/**
 * Update active UI filter state partially.
 */
export function patchFilters(
  state: PlannerUiState,
  patch: Partial<ScheduleFilterState>,
): PlannerUiState {
  return {
    ...state,
    filters: { ...state.filters, ...patch },
  };
}

/**
 * Switch active visual theme.
 */
export function setTheme(state: PlannerUiState, theme: ThemeId): PlannerUiState {
  return state.theme === theme ? state : { ...state, theme };
}

/**
 * Switch active main tab.
 */
export function setActiveTab(
  state: PlannerUiState,
  activeTab: PlannerUiState["activeTab"],
): PlannerUiState {
  return state.activeTab === activeTab ? state : { ...state, activeTab };
}

/**
 * Select or deselect a block in the inspector drawer.
 */
export function selectBlock(state: PlannerUiState, blockId: string | null): PlannerUiState {
  return state.selectedBlockId === blockId ? state : { ...state, selectedBlockId: blockId };
}

/**
 * Re-run greedy scheduling on the given scenario using the UI's budget/rest settings.
 */
export function runAutoPlan(state: PlannerUiState, scenario: StudyScenario): PlannerUiState {
  const custom: StudyScenario = {
    ...scenario,
    dailyBudgetMinutes: state.dailyBudgetMinutes,
    restDays: state.restDays,
    busyWindows: state.busyWindows,
  };
  const plan = scheduleGreedy(custom, {
    maxConsecutiveMinutes: state.maxConsecutiveMinutes,
    minBreakMinutes: state.minBreakMinutes,
    minDeadlineBufferDays: state.minDeadlineBufferDays,
  });
  return {
    ...state,
    scenarioId: scenario.id,
    blocks: plan.blocks,
    selectedBlockId: null,
    dirty: true,
  };
}

/**
 * Replan missed sessions starting from `currentDay`.
 */
export function runReplanMissed(
  state: PlannerUiState,
  scenario: StudyScenario,
  currentDay: number,
  missedBlockIds: readonly string[],
): PlannerUiState {
  const custom: StudyScenario = {
    ...scenario,
    dailyBudgetMinutes: state.dailyBudgetMinutes,
    restDays: state.restDays,
    busyWindows: state.busyWindows,
  };
  const result = replanSchedule(custom, state.blocks, {
    currentDay,
    missedBlockIds,
    maxConsecutiveMinutes: state.maxConsecutiveMinutes,
    minBreakMinutes: state.minBreakMinutes,
    minDeadlineBufferDays: state.minDeadlineBufferDays,
  });
  return {
    ...state,
    blocks: result.blocks,
    dirty: true,
  };
}
