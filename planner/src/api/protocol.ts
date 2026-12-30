/**
 * Typed REST/RPC protocol definitions for the StudyForge planner API.
 */

import type {
  DiagnoseOptions,
  ScheduledBlock,
  ScheduledPlanResult,
  ScheduleDiagnosticsReport,
  SchedulerOptions,
  StudyScenario,
} from "../core/types.js";
import type {
  DeckHealthSummary,
  ReviewRating,
  SrsAnalyticsReport,
  SrsCard,
  SrsDeck,
  SrsForecastPoint,
  SrsReviewLog,
} from "../srs/types.js";

export const API_VERSION = "v1";

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface ApiErrorEnvelope {
  readonly code: string;
  readonly message: string;
  readonly details?: readonly string[];
}

export interface ApiRequest {
  readonly method: HttpMethod;
  readonly path: string;
  readonly query?: Readonly<Record<string, string>>;
  readonly body?: unknown;
  readonly headers?: Readonly<Record<string, string>>;
}

export interface ApiResponse<T = unknown> {
  readonly status: number;
  readonly data?: T;
  readonly error?: ApiErrorEnvelope;
  readonly headers?: Readonly<Record<string, string>>;
}

export interface DiagnoseRequestDto {
  readonly blocks: readonly ScheduledBlock[];
  readonly options?: DiagnoseOptions;
}

export interface PlanRequestDto {
  readonly scenarioId?: string;
  readonly scenario?: StudyScenario;
  readonly options?: SchedulerOptions;
  readonly optimize?: boolean;
}

export interface ExportIcsRequestDto {
  readonly scenarioId?: string;
  readonly blocks?: readonly ScheduledBlock[];
  readonly day0: string;
  readonly startTime?: string;
  readonly breakMinutes?: number;
  readonly calendarName?: string;
}

export interface SubmitReviewDto {
  readonly cardId: string;
  readonly rating: ReviewRating;
  readonly reviewDay: number;
  readonly responseTimeMs?: number;
  readonly reviewHour?: number;
}

export interface DeckSummaryResponseDto {
  readonly deck: SrsDeck;
  readonly health: DeckHealthSummary;
  readonly forecast: readonly SrsForecastPoint[];
}

export interface ApiRouteMap {
  "GET /v1/health": { readonly status: "ok"; readonly version: string };
  "GET /v1/scenarios": readonly StudyScenario[];
  "GET /v1/scenarios/:id": StudyScenario;
  "POST /v1/scenarios": StudyScenario;
  "DELETE /v1/scenarios/:id": { readonly deleted: boolean; readonly id: string };
  "POST /v1/plan": ScheduledPlanResult;
  "POST /v1/diagnose": ScheduleDiagnosticsReport;
  "POST /v1/export/ics": { readonly contentType: "text/calendar"; readonly body: string };
  "GET /v1/decks": readonly SrsDeck[];
  "POST /v1/decks": SrsDeck;
  "GET /v1/decks/:id": DeckSummaryResponseDto;
  "GET /v1/decks/:id/cards": readonly SrsCard[];
  "POST /v1/decks/:id/cards": SrsCard;
  "POST /v1/reviews": { readonly card: SrsCard; readonly log: SrsReviewLog };
  "GET /v1/analytics": SrsAnalyticsReport;
}
