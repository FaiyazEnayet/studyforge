/**
 * Heuristic question difficulty estimator and Flesch-Kincaid readability
 * scorer for study quizzes and practice problem banks.
 */

export interface QuestionDifficultyInput {
  readonly prompt: string;
  readonly expectedSteps?: number;
  readonly hasFormula?: boolean;
  readonly prerequisiteCount?: number;
  readonly bloomRank?: number; // 1..6
}

export interface QuestionDifficultyEstimate {
  readonly score: number; // 0..1
  readonly tier: "foundational" | "intermediate" | "advanced" | "expert";
  readonly readabilityGrade: number;
  readonly wordCount: number;
  readonly estimatedMinutes: number;
  readonly factors: Readonly<Record<string, number>>;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Rough syllable estimator for English words.
 */
export function estimateWordSyllables(word: string): number {
  const clean = word.toLowerCase().replace(/[^a-z]/g, "");
  if (clean.length <= 3) return clean.length > 0 ? 1 : 0;
  const trimmed = clean.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, "").replace(/^y/, "");
  const matches = trimmed.match(/[aeiouy]{1,2}/g);
  return Math.max(1, matches ? matches.length : 1);
}

/**
 * Compute Flesch-Kincaid grade level readability estimate.
 */
export function computeFleschKincaidGrade(text: string): number {
  const sentences = text.split(/[.!?]+/).filter((s) => s.trim().length > 0);
  const words = text.split(/\s+/).filter((w) => /[a-zA-Z]/.test(w));
  if (words.length === 0 || sentences.length === 0) return 0;
  const syllables = words.reduce((s, w) => s + estimateWordSyllables(w), 0);
  const grade = 0.39 * (words.length / sentences.length) + 11.8 * (syllables / words.length) - 15.59;
  return round2(Math.max(0, Math.min(20, grade)));
}

/**
 * Estimate question difficulty in [0, 1] from linguistic and structural signals.
 */
export function estimateQuestionDifficulty(
  input: QuestionDifficultyInput,
): QuestionDifficultyEstimate {
  const words = input.prompt.trim().split(/\s+/).filter(Boolean);
  const wordCount = words.length;
  const readabilityGrade = computeFleschKincaidGrade(input.prompt);

  const lengthFactor = Math.min(1, wordCount / 80);
  const readabilityFactor = Math.min(1, readabilityGrade / 16);
  const stepsFactor = Math.min(1, Math.max(0, (input.expectedSteps ?? 1) - 1) / 5);
  const formulaFactor = input.hasFormula || /[=+\-*/^∑∫√]/.test(input.prompt) ? 0.8 : 0.1;
  const prereqFactor = Math.min(1, (input.prerequisiteCount ?? 0) / 4);
  const bloomFactor = Math.min(1, Math.max(1, input.bloomRank ?? 2) / 6);

  const raw =
    lengthFactor * 0.1 +
    readabilityFactor * 0.15 +
    stepsFactor * 0.25 +
    formulaFactor * 0.15 +
    prereqFactor * 0.15 +
    bloomFactor * 0.2;
  const score = round2(Math.max(0.05, Math.min(0.99, raw)));

  let tier: QuestionDifficultyEstimate["tier"] = "foundational";
  if (score >= 0.75) tier = "expert";
  else if (score >= 0.55) tier = "advanced";
  else if (score >= 0.32) tier = "intermediate";

  const estimatedMinutes = Math.max(
    1,
    Math.round(1 + (input.expectedSteps ?? 1) * 1.8 + score * 4),
  );

  return {
    score,
    tier,
    readabilityGrade,
    wordCount,
    estimatedMinutes,
    factors: {
      length: round2(lengthFactor),
      readability: round2(readabilityFactor),
      steps: round2(stepsFactor),
      formula: round2(formulaFactor),
      prerequisites: round2(prereqFactor),
      bloom: round2(bloomFactor),
    },
  };
}
