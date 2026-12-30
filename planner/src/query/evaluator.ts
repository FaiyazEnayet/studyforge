/**
 * Evaluator and aggregation helpers for parsed StudyForge query ASTs over
 * scheduled study blocks.
 */

import type { ScheduledBlock } from "../core/types.js";
import { parseQuery, type LiteralValue, type QueryAst } from "./parser.js";

function readField(block: ScheduledBlock, field: string): LiteralValue | null {
  switch (field) {
    case "id":
    case "blockid":
    case "block_id":
      return block.blockId;
    case "topic":
    case "topicid":
    case "topic_id":
      return block.topicId;
    case "day":
    case "dayindex":
    case "day_index":
      return block.dayIndex;
    case "start":
    case "startminute":
    case "start_minute":
      return block.startMinute;
    case "end":
    case "endminute":
    case "end_minute":
      return block.endMinute;
    case "duration":
    case "minutes":
      return block.endMinute - block.startMinute;
    case "deadline":
    case "deadlineday":
    case "deadline_day":
      return block.deadlineDay ?? null;
    case "exam":
    case "examid":
    case "exam_id":
      return block.examId ?? "";
    case "label":
      return block.label ?? "";
    case "kind":
      return block.kind ?? "study";
    case "difficulty":
      return block.difficulty ?? 0.5;
    case "energy":
    case "energytag":
      return block.energyTag ?? "";
    case "notes":
      return block.notes ?? "";
    case "completed":
      return block.completed ?? false;
    case "locked":
      return block.locked ?? false;
    default:
      return null;
  }
}

function compareValues(
  actual: LiteralValue | null,
  op: "=" | "!=" | "<" | "<=" | ">" | ">=" | "~",
  expected: LiteralValue,
): boolean {
  if (actual === null) return false;

  if (op === "~") {
    return String(actual).toLowerCase().includes(String(expected).toLowerCase());
  }

  if (typeof actual === "number" && typeof expected === "number") {
    switch (op) {
      case "=": return actual === expected;
      case "!=": return actual !== expected;
      case "<": return actual < expected;
      case "<=": return actual <= expected;
      case ">": return actual > expected;
      case ">=": return actual >= expected;
    }
  }

  if (typeof actual === "boolean" || typeof expected === "boolean") {
    const ab = Boolean(actual);
    const eb = Boolean(expected);
    return op === "=" ? ab === eb : op === "!=" ? ab !== eb : false;
  }

  const as = String(actual).toLowerCase();
  const es = String(expected).toLowerCase();
  switch (op) {
    case "=": return as === es;
    case "!=": return as !== es;
    case "<": return as < es;
    case "<=": return as <= es;
    case ">": return as > es;
    case ">=": return as >= es;
  }
}

/**
 * Evaluate a parsed AST predicate against a single scheduled block.
 */
export function evaluateQueryAst(ast: QueryAst, block: ScheduledBlock): boolean {
  switch (ast.type) {
    case "and":
      return evaluateQueryAst(ast.left, block) && evaluateQueryAst(ast.right, block);
    case "or":
      return evaluateQueryAst(ast.left, block) || evaluateQueryAst(ast.right, block);
    case "not":
      return !evaluateQueryAst(ast.operand, block);
    case "flag": {
      const value = readField(block, ast.field);
      return Boolean(value);
    }
    case "compare":
      return compareValues(readField(block, ast.field), ast.op, ast.value);
    case "in": {
      const actual = readField(block, ast.field);
      if (actual === null) return false;
      return ast.values.some((v) => compareValues(actual, "=", v));
    }
  }
}

/**
 * Filter a list of scheduled blocks using a query DSL string.
 */
export function filterBlocksByQuery(
  blocks: readonly ScheduledBlock[],
  query: string,
): ScheduledBlock[] {
  const ast = parseQuery(query);
  return blocks.filter((block) => evaluateQueryAst(ast, block));
}

export interface GroupSummary {
  readonly key: string;
  readonly count: number;
  readonly totalMinutes: number;
  readonly completedCount: number;
  readonly averageDurationMinutes: number;
}

/**
 * Aggregate scheduled blocks by a query field (e.g. `topic`, `day`, `kind`).
 */
export function groupBlocksByField(
  blocks: readonly ScheduledBlock[],
  field: string,
): GroupSummary[] {
  const buckets = new Map<string, { count: number; minutes: number; completed: number }>();

  for (const block of blocks) {
    const raw = readField(block, field.toLowerCase());
    const key = raw === null ? "(none)" : String(raw);
    const entry = buckets.get(key) ?? { count: 0, minutes: 0, completed: 0 };
    entry.count += 1;
    entry.minutes += Math.max(0, block.endMinute - block.startMinute);
    if (block.completed) entry.completed += 1;
    buckets.set(key, entry);
  }

  return [...buckets.entries()]
    .map(([key, stats]) => ({
      key,
      count: stats.count,
      totalMinutes: stats.minutes,
      completedCount: stats.completed,
      averageDurationMinutes: Math.round((stats.minutes / stats.count) * 100) / 100,
    }))
    .sort((a, b) => b.totalMinutes - a.totalMinutes || a.key.localeCompare(b.key));
}

export const PRESET_QUERIES: Readonly<Record<string, string>> = {
  upcoming_high_difficulty: "NOT completed AND difficulty >= 0.7",
  long_sessions: "duration >= 90 AND kind != 'break'",
  practice_and_mocks: "kind IN ('practice', 'mock_exam')",
  morning_blocks: "start >= 06:00 AND start < 12:00",
  late_evening_blocks: "end >= 20:00",
};
