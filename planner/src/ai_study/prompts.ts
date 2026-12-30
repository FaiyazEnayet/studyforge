/**
 * Spaced-prompt scheduler that cycles learners through active recall,
 * elaboration, compare/contrast, and application prompts based on mastery.
 */

export type StudyPromptKind =
  | "active_recall"
  | "elaboration"
  | "compare_contrast"
  | "application"
  | "error_check";

export interface ScheduledStudyPrompt {
  readonly promptId: string;
  readonly topic: string;
  readonly kind: StudyPromptKind;
  readonly dayIndex: number;
  readonly template: string;
}

const PROMPT_TEMPLATES: Readonly<Record<StudyPromptKind, (topic: string) => string>> = {
  active_recall: (t) => `Without notes, state the core definition and 2 key invariants of ${t}.`,
  elaboration: (t) => `Explain why ${t} works in plain language as if teaching a newcomer.`,
  compare_contrast: (t) => `Contrast ${t} with a related alternative: when does each excel?`,
  application: (t) => `Work one novel problem using ${t} under a 10-minute timer.`,
  error_check: (t) => `List the most common misconception or edge case in ${t} and disprove it.`,
};

/**
 * Select the most appropriate prompt modality given current mastery in [0, 1].
 */
export function selectPromptKindForMastery(mastery: number, repIndex: number): StudyPromptKind {
  const m = Math.max(0, Math.min(1, mastery));
  if (m < 0.35) return repIndex % 2 === 0 ? "active_recall" : "elaboration";
  if (m < 0.65) return repIndex % 2 === 0 ? "elaboration" : "compare_contrast";
  if (m < 0.85) return repIndex % 2 === 0 ? "application" : "error_check";
  return repIndex % 2 === 0 ? "error_check" : "compare_contrast";
}

/**
 * Build a spaced sequence of reflection/practice prompts for a topic.
 */
export function buildSpacedPromptSchedule(
  topic: string,
  initialMastery: number,
  startDay: number,
  intervalsDays: readonly number[] = [0, 1, 3, 7, 14],
): readonly ScheduledStudyPrompt[] {
  let day = startDay;
  return intervalsDays.map((gap, idx) => {
    day += idx === 0 ? gap : gap;
    const projectedMastery = Math.min(0.95, initialMastery + idx * 0.14);
    const kind = selectPromptKindForMastery(projectedMastery, idx);
    return {
      promptId: `${topic.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-p${idx + 1}`,
      topic,
      kind,
      dayIndex: day,
      template: PROMPT_TEMPLATES[kind](topic),
    };
  });
}
