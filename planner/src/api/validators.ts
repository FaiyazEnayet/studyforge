/**
 * Strict runtime validators for API request payloads.
 */

import {
  checkCardSchema,
  checkDeckSchema,
  checkScenarioSchema,
  checkScheduledBlockSchema,
  type SchemaResult,
} from "../io/schema.js";
import type { DiagnoseRequestDto, PlanRequestDto, SubmitReviewDto } from "./protocol.js";

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/**
 * Validate `POST /v1/diagnose` request body.
 */
export function validateDiagnoseRequest(input: unknown): SchemaResult<DiagnoseRequestDto> {
  if (!isObject(input)) {
    return { ok: false, errors: ["Request body must be a JSON object."] };
  }
  if (!Array.isArray(input.blocks)) {
    return { ok: false, errors: ["blocks must be an array."] };
  }
  const errors: string[] = [];
  for (let i = 0; i < input.blocks.length; i += 1) {
    const res = checkScheduledBlockSchema(input.blocks[i]);
    if (!res.ok) {
      errors.push(...res.errors.map((e) => `blocks[${i}]: ${e}`));
    }
  }
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, value: input as unknown as DiagnoseRequestDto };
}

/**
 * Validate `POST /v1/plan` request body.
 */
export function validatePlanRequest(input: unknown): SchemaResult<PlanRequestDto> {
  if (!isObject(input)) {
    return { ok: false, errors: ["Request body must be a JSON object."] };
  }
  if (!input.scenarioId && !input.scenario) {
    return { ok: false, errors: ["Either scenarioId or scenario must be provided."] };
  }
  if (input.scenario !== undefined) {
    const res = checkScenarioSchema(input.scenario);
    if (!res.ok) return res;
  }
  return { ok: true, value: input as unknown as PlanRequestDto };
}

/**
 * Validate `POST /v1/reviews` request body.
 */
export function validateSubmitReview(input: unknown): SchemaResult<SubmitReviewDto> {
  if (!isObject(input)) {
    return { ok: false, errors: ["Request body must be a JSON object."] };
  }
  const errors: string[] = [];
  if (typeof input.cardId !== "string" || !input.cardId.trim()) {
    errors.push("cardId must be a non-empty string.");
  }
  if (
    input.rating !== 1 &&
    input.rating !== 2 &&
    input.rating !== 3 &&
    input.rating !== 4
  ) {
    errors.push("rating must be 1, 2, 3, or 4.");
  }
  if (typeof input.reviewDay !== "number" || !Number.isInteger(input.reviewDay) || input.reviewDay < 0) {
    errors.push("reviewDay must be a non-negative integer.");
  }
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, value: input as unknown as SubmitReviewDto };
}

export { checkCardSchema, checkDeckSchema, checkScenarioSchema };
