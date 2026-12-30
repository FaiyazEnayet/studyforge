/**
 * Built-in scenario preset registry.
 */

import type { StudyScenario } from "../core/types.js";
import { FINALS_CRUNCH_SCENARIO } from "./finals_crunch.js";
import { LANGUAGE_SPRINT_SCENARIO } from "./language_sprint.js";
import { STEM_SEMESTER_SCENARIO } from "./stem_semester.js";
import { STUDYFORGE_DEFAULT_SCENARIO } from "./studyforge_default.js";

export const PRESET_SCENARIOS: readonly StudyScenario[] = [
  STUDYFORGE_DEFAULT_SCENARIO,
  FINALS_CRUNCH_SCENARIO,
  STEM_SEMESTER_SCENARIO,
  LANGUAGE_SPRINT_SCENARIO,
];

/**
 * Retrieve a preset scenario by ID, returning null if unknown.
 */
export function getPresetScenario(id: string): StudyScenario | null {
  for (const preset of PRESET_SCENARIOS) {
    if (preset.id === id) return preset;
  }
  return null;
}

/**
 * List preset metadata for CLI and UI dropdown selectors.
 */
export function listPresetSummaries(): readonly {
  readonly id: string;
  readonly title: string;
  readonly examCount: number;
  readonly horizonDays: number;
  readonly dailyBudgetMinutes: number;
}[] {
  return PRESET_SCENARIOS.map((p) => ({
    id: p.id,
    title: p.title,
    examCount: p.exams.length,
    horizonDays: p.horizonDays,
    dailyBudgetMinutes: p.dailyBudgetMinutes,
  }));
}
