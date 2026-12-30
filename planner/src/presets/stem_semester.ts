/**
 * Six-week STEM midterm cycle preset with prerequisite chains and lectures.
 */

import type { StudyScenario } from "../core/types.js";

export const STEM_SEMESTER_SCENARIO: StudyScenario = {
  id: "stem-semester",
  title: "STEM Midterm Cycle (28 Days)",
  description: "Four-week study block spanning Data Structures, Discrete Math, and Physics II with recurring lectures.",
  dailyBudgetMinutes: 150,
  sessionMinutes: 30,
  breakMinutes: 10,
  restDays: [6, 13, 20, 27],
  dayStartMinute: 8 * 60 + 30,
  dayEndMinute: 21 * 60 + 30,
  horizonDays: 29,
  energyProfile: "morning_lark",
  busyWindows: [
    { id: "lec-mon-1", dayIndex: 0, startMinute: 10 * 60, endMinute: 11 * 60 + 20, label: "Data Structures Lecture" },
    { id: "lec-wed-1", dayIndex: 2, startMinute: 10 * 60, endMinute: 11 * 60 + 20, label: "Data Structures Lecture" },
    { id: "lec-mon-2", dayIndex: 7, startMinute: 10 * 60, endMinute: 11 * 60 + 20, label: "Data Structures Lecture" },
    { id: "lec-wed-2", dayIndex: 9, startMinute: 10 * 60, endMinute: 11 * 60 + 20, label: "Data Structures Lecture" },
    { id: "lab-thu-1", dayIndex: 3, startMinute: 14 * 60, endMinute: 16 * 60 + 30, label: "Physics II Lab" },
    { id: "lab-thu-2", dayIndex: 10, startMinute: 14 * 60, endMinute: 16 * 60 + 30, label: "Physics II Lab" },
  ],
  exams: [
    {
      id: "discrete-math",
      name: "Discrete Math Midterm",
      day: 12,
      color: "#4f6549",
      weight: 1.0,
      topics: [
        { id: "dm-logic", name: "Propositional logic", examId: "discrete-math", examName: "Discrete Math Midterm", difficulty: 2, weight: 0.2, deadlineDay: 12, energyTag: "medium" },
        { id: "dm-induction", name: "Mathematical induction", examId: "discrete-math", examName: "Discrete Math Midterm", difficulty: 3, weight: 0.3, deadlineDay: 12, prerequisites: ["dm-logic"], energyTag: "high" },
        { id: "dm-combo", name: "Combinatorics", examId: "discrete-math", examName: "Discrete Math Midterm", difficulty: 3, weight: 0.25, deadlineDay: 12, energyTag: "high" },
        { id: "dm-graphs", name: "Graph theory basics", examId: "discrete-math", examName: "Discrete Math Midterm", difficulty: 3, weight: 0.25, deadlineDay: 12, energyTag: "medium" },
      ],
    },
    {
      id: "data-structures",
      name: "Data Structures Midterm",
      day: 19,
      color: "#2b5b84",
      weight: 1.3,
      topics: [
        { id: "ds-trees", name: "Balanced BSTs & AVL", examId: "data-structures", examName: "Data Structures Midterm", difficulty: 4, weight: 0.3, deadlineDay: 19, energyTag: "peak" },
        { id: "ds-heaps", name: "Binary heaps & priority queues", examId: "data-structures", examName: "Data Structures Midterm", difficulty: 3, weight: 0.25, deadlineDay: 19, energyTag: "high" },
        { id: "ds-hashing", name: "Hash tables & collisions", examId: "data-structures", examName: "Data Structures Midterm", difficulty: 2, weight: 0.2, deadlineDay: 19, energyTag: "medium" },
        { id: "ds-amortized", name: "Amortized analysis", examId: "data-structures", examName: "Data Structures Midterm", difficulty: 4, weight: 0.25, deadlineDay: 19, energyTag: "peak" },
      ],
    },
    {
      id: "physics-ii",
      name: "Physics II Exam",
      day: 26,
      color: "#9a4a2b",
      weight: 1.2,
      topics: [
        { id: "p2-gauss", name: "Gauss's law", examId: "physics-ii", examName: "Physics II Exam", difficulty: 4, weight: 0.25, deadlineDay: 26, energyTag: "peak" },
        { id: "p2-potential", name: "Electric potential", examId: "physics-ii", examName: "Physics II Exam", difficulty: 3, weight: 0.25, deadlineDay: 26, prerequisites: ["p2-gauss"], energyTag: "high" },
        { id: "p2-circuits", name: "RC & DC circuits", examId: "physics-ii", examName: "Physics II Exam", difficulty: 3, weight: 0.25, deadlineDay: 26, energyTag: "high" },
        { id: "p2-magnetic", name: "Magnetic flux & Faraday", examId: "physics-ii", examName: "Physics II Exam", difficulty: 4, weight: 0.25, deadlineDay: 26, prerequisites: ["p2-potential"], energyTag: "peak" },
      ],
    },
  ],
};
