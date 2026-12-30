/**
 * Runtime structural validators returning typed `{ ok, value } | { ok: false, errors }`.
 */

import type { ScheduledBlock, StudyScenario } from "../core/types.js";
import type { SrsCard, SrsDeck } from "../srs/types.js";

export type SchemaResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly errors: readonly string[] };

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/**
 * Validate an unknown value as a `ScheduledBlock`.
 */
export function checkScheduledBlockSchema(input: unknown): SchemaResult<ScheduledBlock> {
  const errors: string[] = [];
  if (!isRecord(input)) {
    return { ok: false, errors: ["Expected object for ScheduledBlock."] };
  }
  if (typeof input.blockId !== "string" || !input.blockId.trim()) errors.push("blockId must be a non-empty string.");
  if (typeof input.topicId !== "string" || !input.topicId.trim()) errors.push("topicId must be a non-empty string.");
  if (typeof input.dayIndex !== "number" || !Number.isInteger(input.dayIndex) || input.dayIndex < 0) {
    errors.push("dayIndex must be a non-negative integer.");
  }
  if (typeof input.startMinute !== "number" || !Number.isInteger(input.startMinute) || input.startMinute < 0) {
    errors.push("startMinute must be a non-negative integer.");
  }
  if (typeof input.endMinute !== "number" || !Number.isInteger(input.endMinute) || input.endMinute <= (Number(input.startMinute) || 0)) {
    errors.push("endMinute must be an integer greater than startMinute.");
  }
  if (input.deadlineDay !== undefined && input.deadlineDay !== null) {
    if (typeof input.deadlineDay !== "number" || !Number.isInteger(input.deadlineDay) || input.deadlineDay < 0) {
      errors.push("deadlineDay must be a non-negative integer or null.");
    }
  }
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, value: input as unknown as ScheduledBlock };
}

/**
 * Validate an unknown value as a `StudyScenario`.
 */
export function checkScenarioSchema(input: unknown): SchemaResult<StudyScenario> {
  const errors: string[] = [];
  if (!isRecord(input)) {
    return { ok: false, errors: ["Expected object for StudyScenario."] };
  }
  if (typeof input.id !== "string" || !input.id.trim()) errors.push("id must be non-empty.");
  if (typeof input.title !== "string" || !input.title.trim()) errors.push("title must be non-empty.");
  if (typeof input.dailyBudgetMinutes !== "number" || input.dailyBudgetMinutes <= 0) {
    errors.push("dailyBudgetMinutes must be > 0.");
  }
  if (typeof input.sessionMinutes !== "number" || input.sessionMinutes <= 0) {
    errors.push("sessionMinutes must be > 0.");
  }
  if (typeof input.horizonDays !== "number" || input.horizonDays <= 0) {
    errors.push("horizonDays must be > 0.");
  }
  if (!Array.isArray(input.exams) || input.exams.length === 0) {
    errors.push("exams must be a non-empty array.");
  }
  if (!Array.isArray(input.restDays)) {
    errors.push("restDays must be an array.");
  }
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, value: input as unknown as StudyScenario };
}

/**
 * Validate an unknown value as an `SrsDeck`.
 */
export function checkDeckSchema(input: unknown): SchemaResult<SrsDeck> {
  const errors: string[] = [];
  if (!isRecord(input)) {
    return { ok: false, errors: ["Expected object for SrsDeck."] };
  }
  if (typeof input.id !== "string" || !input.id.trim()) errors.push("id must be non-empty.");
  if (typeof input.name !== "string" || !input.name.trim()) errors.push("name must be non-empty.");
  if (input.algorithm !== "fsrs" && input.algorithm !== "sm2" && input.algorithm !== "leitner") {
    errors.push("algorithm must be fsrs, sm2, or leitner.");
  }
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, value: input as unknown as SrsDeck };
}

/**
 * Validate an unknown value as an `SrsCard`.
 */
export function checkCardSchema(input: unknown): SchemaResult<SrsCard> {
  const errors: string[] = [];
  if (!isRecord(input)) {
    return { ok: false, errors: ["Expected object for SrsCard."] };
  }
  if (typeof input.id !== "string" || !input.id.trim()) errors.push("id must be non-empty.");
  if (typeof input.deckId !== "string" || !input.deckId.trim()) errors.push("deckId must be non-empty.");
  if (typeof input.front !== "string") errors.push("front must be a string.");
  if (typeof input.back !== "string") errors.push("back must be a string.");
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, value: input as unknown as SrsCard };
}
