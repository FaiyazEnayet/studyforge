/**
 * Spaced-repetition language certification sprint preset.
 */

import type { StudyScenario } from "../core/types.js";

export const LANGUAGE_SPRINT_SCENARIO: StudyScenario = {
  id: "language-sprint",
  title: "Language Exam Sprint (14 Days)",
  description: "Short daily retrieval-practice blocks balancing vocabulary, grammar, listening, and speaking.",
  dailyBudgetMinutes: 90,
  sessionMinutes: 15,
  breakMinutes: 5,
  restDays: [6, 13],
  dayStartMinute: 18 * 60,
  dayEndMinute: 22 * 60,
  horizonDays: 15,
  energyProfile: "night_owl",
  exams: [
    {
      id: "lang-written",
      name: "Written & Reading Exam",
      day: 14,
      color: "#3f7d58",
      weight: 1.0,
      topics: [
        { id: "lang-vocab-core", name: "Core vocabulary decks", examId: "lang-written", examName: "Written & Reading Exam", difficulty: 2, weight: 0.3, deadlineDay: 14, energyTag: "low" },
        { id: "lang-grammar", name: "Verb tense & grammar drills", examId: "lang-written", examName: "Written & Reading Exam", difficulty: 3, weight: 0.35, deadlineDay: 14, energyTag: "high" },
        { id: "lang-reading", name: "Timed reading passages", examId: "lang-written", examName: "Written & Reading Exam", difficulty: 3, weight: 0.2, deadlineDay: 14, energyTag: "medium" },
        { id: "lang-essay", name: "Short essay outlines", examId: "lang-written", examName: "Written & Reading Exam", difficulty: 4, weight: 0.15, deadlineDay: 14, energyTag: "high" },
      ],
    },
    {
      id: "lang-oral",
      name: "Listening & Oral Check",
      day: 12,
      color: "#b36b2c",
      weight: 0.9,
      topics: [
        { id: "lang-listen", name: "Audio comprehension sets", examId: "lang-oral", examName: "Listening & Oral Check", difficulty: 3, weight: 0.5, deadlineDay: 12, energyTag: "medium" },
        { id: "lang-speak", name: "Shadowing & mock prompts", examId: "lang-oral", examName: "Listening & Oral Check", difficulty: 3, weight: 0.5, deadlineDay: 12, energyTag: "high" },
      ],
    },
  ],
};
