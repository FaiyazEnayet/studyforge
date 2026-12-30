/**
 * Exact TypeScript port of StudyForge's default `exams.yaml` scenario.
 */

import type { StudyScenario } from "../core/types.js";

export const STUDYFORGE_DEFAULT_SCENARIO: StudyScenario = {
  id: "studyforge-default",
  title: "Three Exams Across Three Weeks",
  description: "Default StudyForge scenario matching exams.yaml: Psychology Midterm, Physics I Midterm, and Calculus III Final.",
  dailyBudgetMinutes: 120,
  sessionMinutes: 25,
  breakMinutes: 5,
  restDays: [6, 13, 20],
  dayStartMinute: 9 * 60,
  dayEndMinute: 21 * 60,
  horizonDays: 22,
  energyProfile: "balanced",
  exams: [
    {
      id: "psychology-midterm",
      name: "Psychology Midterm",
      day: 7,
      color: "#4f6549",
      weight: 1.0,
      topics: [
        { id: "psych-brain", name: "Brain anatomy", examId: "psychology-midterm", examName: "Psychology Midterm", difficulty: 2, weight: 0.2, deadlineDay: 7, energyTag: "medium" },
        { id: "psych-conditioning", name: "Classical conditioning", examId: "psychology-midterm", examName: "Psychology Midterm", difficulty: 2, weight: 0.2, deadlineDay: 7, energyTag: "medium" },
        { id: "psych-memory", name: "Memory models", examId: "psychology-midterm", examName: "Psychology Midterm", difficulty: 3, weight: 0.25, deadlineDay: 7, energyTag: "high" },
        { id: "psych-research", name: "Research methods", examId: "psychology-midterm", examName: "Psychology Midterm", difficulty: 2, weight: 0.2, deadlineDay: 7, energyTag: "medium" },
        { id: "psych-sleep", name: "Sleep and dreams", examId: "psychology-midterm", examName: "Psychology Midterm", difficulty: 1, weight: 0.15, deadlineDay: 7, energyTag: "low" },
      ],
    },
    {
      id: "physics-i-midterm",
      name: "Physics I Midterm",
      day: 14,
      color: "#2b5b84",
      weight: 1.2,
      topics: [
        { id: "phys-kinematics", name: "Kinematics", examId: "physics-i-midterm", examName: "Physics I Midterm", difficulty: 2, weight: 0.15, deadlineDay: 14, energyTag: "medium" },
        { id: "phys-newton", name: "Newton's laws", examId: "physics-i-midterm", examName: "Physics I Midterm", difficulty: 3, weight: 0.2, deadlineDay: 14, prerequisites: ["phys-kinematics"], energyTag: "high" },
        { id: "phys-energy", name: "Work and energy", examId: "physics-i-midterm", examName: "Physics I Midterm", difficulty: 3, weight: 0.25, deadlineDay: 14, prerequisites: ["phys-newton"], energyTag: "high" },
        { id: "phys-momentum", name: "Momentum", examId: "physics-i-midterm", examName: "Physics I Midterm", difficulty: 3, weight: 0.2, deadlineDay: 14, prerequisites: ["phys-newton"], energyTag: "high" },
        { id: "phys-rotation", name: "Rotation", examId: "physics-i-midterm", examName: "Physics I Midterm", difficulty: 4, weight: 0.2, deadlineDay: 14, prerequisites: ["phys-energy", "phys-momentum"], energyTag: "peak" },
      ],
    },
    {
      id: "calculus-iii-final",
      name: "Calculus III Final",
      day: 21,
      color: "#9a4a2b",
      weight: 1.4,
      topics: [
        { id: "calc-partials", name: "Partial derivatives", examId: "calculus-iii-final", examName: "Calculus III Final", difficulty: 3, weight: 0.2, deadlineDay: 21, energyTag: "high" },
        { id: "calc-integrals", name: "Multiple integrals", examId: "calculus-iii-final", examName: "Calculus III Final", difficulty: 4, weight: 0.25, deadlineDay: 21, prerequisites: ["calc-partials"], energyTag: "peak" },
        { id: "calc-series", name: "Series convergence", examId: "calculus-iii-final", examName: "Calculus III Final", difficulty: 4, weight: 0.25, deadlineDay: 21, energyTag: "peak" },
        { id: "calc-vectors", name: "Vector fields", examId: "calculus-iii-final", examName: "Calculus III Final", difficulty: 3, weight: 0.15, deadlineDay: 21, prerequisites: ["calc-integrals"], energyTag: "high" },
        { id: "calc-lagrange", name: "Lagrange multipliers", examId: "calculus-iii-final", examName: "Calculus III Final", difficulty: 3, weight: 0.15, deadlineDay: 21, prerequisites: ["calc-partials"], energyTag: "high" },
      ],
    },
  ],
};
