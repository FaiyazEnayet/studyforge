/**
 * Curated catalog of realistic semester and standardized-exam templates.
 */

import type { StudyTemplate } from "./types.js";

export const STUDY_TEMPLATES: readonly StudyTemplate[] = [
  {
    id: "stem_core_12wk",
    name: "STEM Core Semester (12 Weeks)",
    category: "stem",
    description: "Balanced quantitative load pairing calculus, physics, data structures, and weekly spaced review.",
    durationWeeks: 12,
    restDayOfWeek: 6,
    dailyStartMinute: 9 * 60,
    minBreakMinutes: 15,
    maxSessionMinutes: 90,
    topics: [
      { topicId: "multivariable_calc", label: "Multivariable Calculus", weeklyMinutes: 270, difficulty: 0.78, kind: "study", preferredPartOfDay: "morning" },
      { topicId: "classical_physics", label: "Classical Mechanics & Lab", weeklyMinutes: 240, difficulty: 0.75, kind: "practice", preferredPartOfDay: "morning" },
      { topicId: "systems_prog", label: "Systems & Data Structures", weeklyMinutes: 300, difficulty: 0.82, kind: "study", preferredPartOfDay: "afternoon" },
      { topicId: "intro_psych", label: "Cognitive Psychology", weeklyMinutes: 150, difficulty: 0.45, kind: "review", preferredPartOfDay: "evening" },
    ],
  },
  {
    id: "mcat_intensive_10wk",
    name: "MCAT Intensive (10 Weeks)",
    category: "medical",
    description: "High-retention spaced plan rotating bio/biochem, chem/phys, psych/soc, CARS, and full-length mocks.",
    durationWeeks: 10,
    restDayOfWeek: 6,
    dailyStartMinute: 8 * 60 + 30,
    minBreakMinutes: 20,
    maxSessionMinutes: 90,
    topics: [
      { topicId: "bio_biochem", label: "Biology & Biochemistry", weeklyMinutes: 360, difficulty: 0.85, kind: "study", preferredPartOfDay: "morning" },
      { topicId: "chem_phys", label: "Chemistry & Physics", weeklyMinutes: 300, difficulty: 0.82, kind: "practice", preferredPartOfDay: "afternoon" },
      { topicId: "cars", label: "CARS Critical Analysis", weeklyMinutes: 180, difficulty: 0.72, kind: "practice", preferredPartOfDay: "morning" },
      { topicId: "psych_soc", label: "Psychology & Sociology", weeklyMinutes: 180, difficulty: 0.55, kind: "review", preferredPartOfDay: "evening" },
      { topicId: "full_length_mock", label: "Full-Length Section Review", weeklyMinutes: 180, difficulty: 0.9, kind: "mock_exam", preferredPartOfDay: "afternoon" },
    ],
  },
  {
    id: "gre_quant_verbal_6wk",
    name: "GRE Quant & Verbal Sprint (6 Weeks)",
    category: "grad_exam",
    description: "Six-week sprint balancing timed quant drills, analytical writing, and vocabulary spaced repetition.",
    durationWeeks: 6,
    restDayOfWeek: 6,
    dailyStartMinute: 9 * 60,
    minBreakMinutes: 15,
    maxSessionMinutes: 60,
    topics: [
      { topicId: "gre_quant", label: "Quantitative Reasoning", weeklyMinutes: 300, difficulty: 0.75, kind: "practice", preferredPartOfDay: "morning" },
      { topicId: "gre_verbal", label: "Verbal & Reading Comp", weeklyMinutes: 240, difficulty: 0.7, kind: "study", preferredPartOfDay: "afternoon" },
      { topicId: "gre_vocab", label: "High-Frequency Vocab SRS", weeklyMinutes: 120, difficulty: 0.5, kind: "review", preferredPartOfDay: "evening" },
      { topicId: "gre_awa", label: "Analytical Writing Essay", weeklyMinutes: 90, difficulty: 0.6, kind: "practice", preferredPartOfDay: "afternoon" },
    ],
  },
  {
    id: "language_immersion_8wk",
    name: "Language Immersion (8 Weeks)",
    category: "language",
    description: "Daily balanced input/output cycle covering listening, speaking, reading, and SRS flashcards.",
    durationWeeks: 8,
    restDayOfWeek: 6,
    dailyStartMinute: 8 * 60,
    minBreakMinutes: 10,
    maxSessionMinutes: 45,
    topics: [
      { topicId: "srs_vocab", label: "Flashcard SRS Drills", weeklyMinutes: 180, difficulty: 0.45, kind: "review", preferredPartOfDay: "morning" },
      { topicId: "listening", label: "Active Listening", weeklyMinutes: 210, difficulty: 0.6, kind: "study", preferredPartOfDay: "afternoon" },
      { topicId: "speaking", label: "Shadowing & Speaking", weeklyMinutes: 180, difficulty: 0.72, kind: "practice", preferredPartOfDay: "afternoon" },
      { topicId: "reading", label: "Graded Reading", weeklyMinutes: 150, difficulty: 0.55, kind: "study", preferredPartOfDay: "evening" },
    ],
  },
  {
    id: "ml_interview_4wk",
    name: "ML Engineering Interview Prep (4 Weeks)",
    category: "stem",
    description: "Compact four-week schedule pairing algorithms, probability/statistics, ML systems, and mock interviews.",
    durationWeeks: 4,
    restDayOfWeek: 6,
    dailyStartMinute: 9 * 60,
    minBreakMinutes: 15,
    maxSessionMinutes: 75,
    topics: [
      { topicId: "dsa_coding", label: "Algorithms & Coding", weeklyMinutes: 360, difficulty: 0.85, kind: "practice", preferredPartOfDay: "morning" },
      { topicId: "prob_stats", label: "Probability & Statistics", weeklyMinutes: 210, difficulty: 0.78, kind: "study", preferredPartOfDay: "afternoon" },
      { topicId: "ml_systems", label: "ML System Design", weeklyMinutes: 240, difficulty: 0.82, kind: "study", preferredPartOfDay: "afternoon" },
      { topicId: "mock_interviews", label: "Timed Mock Interviews", weeklyMinutes: 150, difficulty: 0.9, kind: "mock_exam", preferredPartOfDay: "evening" },
    ],
  },
];

/**
 * Look up a template preset by id.
 */
export function getStudyTemplateById(id: string): StudyTemplate | undefined {
  return STUDY_TEMPLATES.find((t) => t.id === id);
}

/**
 * Filter templates by category.
 */
export function listTemplatesByCategory(
  category: StudyTemplate["category"],
): StudyTemplate[] {
  return STUDY_TEMPLATES.filter((t) => t.category === category);
}
