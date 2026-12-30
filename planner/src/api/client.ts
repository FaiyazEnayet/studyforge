/**
 * Typed REST/RPC client compatible with both `fetch` and `MockStudyForgeServer`.
 */

import type {
  ScheduledPlanResult,
  ScheduleDiagnosticsReport,
  StudyScenario,
} from "../core/types.js";
import type { SrsAnalyticsReport, SrsCard, SrsDeck, SrsReviewLog } from "../srs/types.js";
import type {
  ApiRequest,
  ApiResponse,
  DeckSummaryResponseDto,
  DiagnoseRequestDto,
  ExportIcsRequestDto,
  PlanRequestDto,
  SubmitReviewDto,
} from "./protocol.js";

export type ApiTransport = (req: ApiRequest) => Promise<ApiResponse>;

/**
 * Error thrown by `StudyForgeClient` when a server responds with non-2xx status.
 */
export class StudyForgeApiError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details?: readonly string[];

  constructor(status: number, code: string, message: string, details?: readonly string[]) {
    super(message);
    this.name = "StudyForgeApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/**
 * Build a transport wrapping the standard `fetch` API.
 */
export function createFetchTransport(baseUrl: string, headers?: Readonly<Record<string, string>>): ApiTransport {
  const root = baseUrl.replace(/\/+$/, "");
  return async (req: ApiRequest): Promise<ApiResponse> => {
    const query = req.query && Object.keys(req.query).length > 0
      ? `?${new URLSearchParams(req.query).toString()}`
      : "";
    const url = `${root}${req.path}${query}`;
    const res = await fetch(url, {
      method: req.method,
      headers: {
        "Content-Type": "application/json",
        ...headers,
        ...req.headers,
      },
      body: req.body !== undefined ? JSON.stringify(req.body) : undefined,
    });
    const json = (await res.json()) as { data?: unknown; error?: { code: string; message: string; details?: string[] } };
    if (!res.ok) {
      return {
        status: res.status,
        error: json.error ?? { code: "HTTP_ERROR", message: `HTTP ${res.status}` },
      };
    }
    return { status: res.status, data: json.data ?? json };
  };
}

/**
 * Typed client for scenarios, planning, diagnostics, iCalendar export, and SRS decks.
 */
export class StudyForgeClient {
  private readonly transport: ApiTransport;

  constructor(transport: ApiTransport) {
    this.transport = transport;
  }

  private async request<T>(req: ApiRequest): Promise<T> {
    const res = await this.transport(req);
    if (res.status < 200 || res.status >= 300 || res.error) {
      throw new StudyForgeApiError(
        res.status,
        res.error?.code ?? "REQUEST_FAILED",
        res.error?.message ?? `Request failed with status ${res.status}`,
        res.error?.details,
      );
    }
    return res.data as T;
  }

  public health(): Promise<{ status: "ok"; version: string }> {
    return this.request({ method: "GET", path: "/v1/health" });
  }

  public listScenarios(): Promise<readonly StudyScenario[]> {
    return this.request({ method: "GET", path: "/v1/scenarios" });
  }

  public getScenario(id: string): Promise<StudyScenario> {
    return this.request({ method: "GET", path: `/v1/scenarios/${encodeURIComponent(id)}` });
  }

  public upsertScenario(scenario: StudyScenario): Promise<StudyScenario> {
    return this.request({ method: "POST", path: "/v1/scenarios", body: scenario });
  }

  public deleteScenario(id: string): Promise<{ deleted: boolean; id: string }> {
    return this.request({ method: "DELETE", path: `/v1/scenarios/${encodeURIComponent(id)}` });
  }

  public diagnose(payload: DiagnoseRequestDto): Promise<ScheduleDiagnosticsReport> {
    return this.request({ method: "POST", path: "/v1/diagnose", body: payload });
  }

  public plan(payload: PlanRequestDto): Promise<ScheduledPlanResult> {
    return this.request({ method: "POST", path: "/v1/plan", body: payload });
  }

  public exportIcs(payload: ExportIcsRequestDto): Promise<{ contentType: "text/calendar"; body: string }> {
    return this.request({ method: "POST", path: "/v1/export/ics", body: payload });
  }

  public listDecks(): Promise<readonly SrsDeck[]> {
    return this.request({ method: "GET", path: "/v1/decks" });
  }

  public createDeck(deck: SrsDeck): Promise<SrsDeck> {
    return this.request({ method: "POST", path: "/v1/decks", body: deck });
  }

  public getDeckSummary(deckId: string, day = 0): Promise<DeckSummaryResponseDto> {
    return this.request({
      method: "GET",
      path: `/v1/decks/${encodeURIComponent(deckId)}`,
      query: { day: String(day) },
    });
  }

  public listDeckCards(deckId: string): Promise<readonly SrsCard[]> {
    return this.request({ method: "GET", path: `/v1/decks/${encodeURIComponent(deckId)}/cards` });
  }

  public addCard(
    deckId: string,
    card: { readonly id: string; readonly topicId: string; readonly front: string; readonly back: string; readonly tags?: readonly string[] },
  ): Promise<SrsCard> {
    return this.request({
      method: "POST",
      path: `/v1/decks/${encodeURIComponent(deckId)}/cards`,
      body: card,
    });
  }

  public submitReview(payload: SubmitReviewDto): Promise<{ card: SrsCard; log: SrsReviewLog }> {
    return this.request({ method: "POST", path: "/v1/reviews", body: payload });
  }

  public getAnalytics(today?: number): Promise<SrsAnalyticsReport> {
    return this.request({
      method: "GET",
      path: "/v1/analytics",
      query: today !== undefined ? { today: String(today) } : undefined,
    });
  }
}
