/**
 * Zero-dependency YAML subset parser and serializer for StudyForge `exams.yaml`.
 *
 * Handles comments, top-level scalar fields, inline numeric arrays, exam list
 * entries, and inline object topic mappings `{ name: "...", difficulty: 2, weight: 0.20 }`.
 */

import type { ExamSpec, StudyScenario, TopicSpec } from "../core/types.js";
import { ValidationError } from "../core/validation.js";

function stripQuotes(s: string): string {
  const trimmed = s.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function parseInlineObject(raw: string): Record<string, string> {
  const inner = raw.trim().replace(/^\{/, "").replace(/\}$/, "");
  const map: Record<string, string> = {};
  let current = "";
  let inQuotes = false;
  let quoteChar = "";

  const flush = (entry: string): void => {
    const colon = entry.indexOf(":");
    if (colon <= 0) return;
    const key = entry.slice(0, colon).trim();
    const val = stripQuotes(entry.slice(colon + 1));
    map[key] = val;
  };

  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i] ?? "";
    if (inQuotes) {
      current += ch;
      if (ch === quoteChar) inQuotes = false;
    } else if (ch === '"' || ch === "'") {
      inQuotes = true;
      quoteChar = ch;
      current += ch;
    } else if (ch === ",") {
      flush(current);
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim()) flush(current);
  return map;
}

function parseInlineNumberArray(raw: string): number[] {
  const inner = raw.trim().replace(/^\[/, "").replace(/\]$/, "").trim();
  if (!inner) return [];
  return inner.split(",").map((part) => {
    const n = Number(part.trim());
    if (!Number.isFinite(n)) {
      throw new ValidationError("rest_days", `invalid number in array: ${part}`);
    }
    return n;
  });
}

/**
 * Parse a StudyForge `exams.yaml` string into a typed `StudyScenario`.
 */
export function parseExamsYaml(yamlText: string, scenarioId = "custom-yaml"): StudyScenario {
  const lines = yamlText.replaceAll("\r\n", "\n").split("\n");
  let dailyBudgetMinutes = 120;
  let sessionMinutes = 25;
  let restDays: number[] = [];

  const exams: { name: string; day: number; topics: { name: string; difficulty: number; weight: number }[] }[] = [];
  let currentExam: { name: string; day: number; topics: { name: string; difficulty: number; weight: number }[] } | null = null;
  let inTopics = false;

  for (const rawLine of lines) {
    const noComment = rawLine.replace(/#.*$/, "");
    if (!noComment.trim()) continue;
    const indent = noComment.search(/\S/);
    const line = noComment.trim();

    if (indent === 0) {
      inTopics = false;
      if (line.startsWith("daily_budget_minutes:")) {
        dailyBudgetMinutes = Number(line.split(":")[1]?.trim());
      } else if (line.startsWith("session_minutes:")) {
        sessionMinutes = Number(line.split(":")[1]?.trim());
      } else if (line.startsWith("rest_days:")) {
        restDays = parseInlineNumberArray(line.slice("rest_days:".length));
      } else if (line === "exams:") {
        continue;
      }
      continue;
    }

    if (line.startsWith("- name:")) {
      inTopics = false;
      currentExam = {
        name: stripQuotes(line.slice("- name:".length)),
        day: 7,
        topics: [],
      };
      exams.push(currentExam);
      continue;
    }

    if (currentExam && line.startsWith("day:")) {
      currentExam.day = Number(line.slice("day:".length).trim());
      continue;
    }

    if (currentExam && line === "topics:") {
      inTopics = true;
      continue;
    }

    if (currentExam && inTopics && line.startsWith("- {")) {
      const obj = parseInlineObject(line.slice(1));
      const name = obj.name ?? "";
      const difficulty = Number(obj.difficulty ?? "2");
      const weight = Number(obj.weight ?? "0.2");
      if (!name) {
        throw new ValidationError("topics", "topic entry is missing name");
      }
      currentExam.topics.push({ name, difficulty, weight });
    }
  }

  if (exams.length === 0) {
    throw new ValidationError("exams", "exams.yaml must contain at least one exam");
  }

  const maxDay = Math.max(...exams.map((e) => e.day), ...restDays, 7);
  const examSpecs: ExamSpec[] = exams.map((exam) => {
    const examId = slugify(exam.name);
    const topics: TopicSpec[] = exam.topics.map((t) => ({
      id: `${examId}--${slugify(t.name)}`,
      name: t.name,
      examId,
      examName: exam.name,
      difficulty: t.difficulty,
      weight: t.weight,
      deadlineDay: exam.day,
    }));
    return {
      id: examId,
      name: exam.name,
      day: exam.day,
      topics,
    };
  });

  return {
    id: scenarioId,
    title: "Imported StudyForge Plan",
    description: "Loaded from exams.yaml configuration.",
    dailyBudgetMinutes,
    sessionMinutes,
    breakMinutes: 5,
    restDays,
    dayStartMinute: 9 * 60,
    dayEndMinute: 21 * 60,
    horizonDays: maxDay + 1,
    exams: examSpecs,
    energyProfile: "balanced",
  };
}

/**
 * Serialize a `StudyScenario` back into StudyForge `exams.yaml` format.
 */
export function serializeExamsYaml(scenario: StudyScenario): string {
  const lines: string[] = [
    `daily_budget_minutes: ${scenario.dailyBudgetMinutes}`,
    `session_minutes: ${scenario.sessionMinutes}`,
    `rest_days: [${scenario.restDays.join(", ")}]`,
    "",
    "exams:",
  ];

  for (const exam of scenario.exams) {
    lines.push(`  - name: "${exam.name}"`);
    lines.push(`    day: ${exam.day}`);
    lines.push("    topics:");
    for (const topic of exam.topics) {
      lines.push(
        `      - { name: "${topic.name}", difficulty: ${topic.difficulty}, weight: ${topic.weight.toFixed(2)} }`,
      );
    }
    lines.push("");
  }

  return `${lines.join("\n").trimEnd()}\n`;
}
