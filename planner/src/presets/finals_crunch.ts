/**
 * High-intensity 10-day finals week crunch preset with busy work shifts.
 */

import type { StudyScenario } from "../core/types.js";

export const FINALS_CRUNCH_SCENARIO: StudyScenario = {
  id: "finals-crunch",
  title: "Finals Week Crunch (10 Days, 4 Exams)",
  description: "Dense finals period with overlapping deadlines, lab shifts, and strict fatigue limits.",
  dailyBudgetMinutes: 200,
  sessionMinutes: 40,
  breakMinutes: 10,
  restDays: [4],
  dayStartMinute: 8 * 60,
  dayEndMinute: 22 * 60,
  horizonDays: 11,
  energyProfile: "split_shift",
  busyWindows: [
    { id: "shift-1", dayIndex: 1, startMinute: 13 * 60, endMinute: 17 * 60, label: "TA Office Hours" },
    { id: "shift-2", dayIndex: 3, startMinute: 13 * 60, endMinute: 17 * 60, label: "TA Office Hours" },
    { id: "shift-3", dayIndex: 6, startMinute: 10 * 60, endMinute: 12 * 60, label: "Lab Checkout" },
  ],
  exams: [
    {
      id: "linear-algebra",
      name: "Linear Algebra Final",
      day: 5,
      color: "#2b5b84",
      weight: 1.2,
      topics: [
        { id: "la-eigen", name: "Eigenvalues & eigenvectors", examId: "linear-algebra", examName: "Linear Algebra Final", difficulty: 4, weight: 0.3, deadlineDay: 5, energyTag: "peak" },
        { id: "la-svd", name: "SVD & orthogonality", examId: "linear-algebra", examName: "Linear Algebra Final", difficulty: 4, weight: 0.3, deadlineDay: 5, prerequisites: ["la-eigen"], energyTag: "peak" },
        { id: "la-spaces", name: "Vector spaces & rank", examId: "linear-algebra", examName: "Linear Algebra Final", difficulty: 3, weight: 0.2, deadlineDay: 5, energyTag: "high" },
        { id: "la-det", name: "Determinants & inverses", examId: "linear-algebra", examName: "Linear Algebra Final", difficulty: 2, weight: 0.2, deadlineDay: 5, energyTag: "medium" },
      ],
    },
    {
      id: "algorithms",
      name: "Algorithms Final",
      day: 7,
      color: "#9a4a2b",
      weight: 1.4,
      topics: [
        { id: "algo-dp", name: "Dynamic programming", examId: "algorithms", examName: "Algorithms Final", difficulty: 5, weight: 0.3, deadlineDay: 7, energyTag: "peak" },
        { id: "algo-graphs", name: "Shortest paths & MST", examId: "algorithms", examName: "Algorithms Final", difficulty: 4, weight: 0.25, deadlineDay: 7, energyTag: "high" },
        { id: "algo-greedy", name: "Greedy proofs", examId: "algorithms", examName: "Algorithms Final", difficulty: 3, weight: 0.2, deadlineDay: 7, energyTag: "high" },
        { id: "algo-np", name: "NP-completeness reductions", examId: "algorithms", examName: "Algorithms Final", difficulty: 4, weight: 0.25, deadlineDay: 7, energyTag: "peak" },
      ],
    },
    {
      id: "probability",
      name: "Probability Theory Final",
      day: 9,
      color: "#4f6549",
      weight: 1.1,
      topics: [
        { id: "prob-cond", name: "Conditional expectation", examId: "probability", examName: "Probability Theory Final", difficulty: 4, weight: 0.3, deadlineDay: 9, energyTag: "high" },
        { id: "prob-rv", name: "Joint distributions", examId: "probability", examName: "Probability Theory Final", difficulty: 3, weight: 0.35, deadlineDay: 9, energyTag: "high" },
        { id: "prob-clt", name: "LLN & Central Limit Theorem", examId: "probability", examName: "Probability Theory Final", difficulty: 3, weight: 0.35, deadlineDay: 9, energyTag: "medium" },
      ],
    },
    {
      id: "macro-econ",
      name: "Macroeconomics Final",
      day: 10,
      color: "#7a5c8a",
      weight: 0.8,
      topics: [
        { id: "econ-islm", name: "IS-LM equilibrium", examId: "macro-econ", examName: "Macroeconomics Final", difficulty: 2, weight: 0.35, deadlineDay: 10, energyTag: "medium" },
        { id: "econ-monetary", name: "Monetary policy rules", examId: "macro-econ", examName: "Macroeconomics Final", difficulty: 2, weight: 0.35, deadlineDay: 10, energyTag: "low" },
        { id: "econ-growth", name: "Solow growth model", examId: "macro-econ", examName: "Macroeconomics Final", difficulty: 3, weight: 0.3, deadlineDay: 10, energyTag: "medium" },
      ],
    },
  ],
};
