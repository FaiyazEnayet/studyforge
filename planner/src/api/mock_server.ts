/**
 * Stateful in-memory mock backend implementing the full StudyForge planner API.
 */

import type { StudyScenario } from "../core/types.js";
import { diagnoseSchedule } from "../diagnostics/diagnostics.js";
import { blocksToCalendarSessions, buildICalendar } from "../icalendar/export.js";
import { PRESET_SCENARIOS } from "../presets/index.js";
import { scheduleGreedy } from "../scheduler/greedy.js";
import { optimizeLocalSearch } from "../scheduler/localsearch.js";
import { analyzeReviewLogs } from "../srs/analytics.js";
import { createSrsCard, reviewCard, summarizeDeckHealth } from "../srs/deck.js";
import { forecastDeckWorkload } from "../srs/forecast.js";
import type { SrsCard, SrsDeck, SrsReviewLog } from "../srs/types.js";
import { API_VERSION, type ApiRequest, type ApiResponse, type ExportIcsRequestDto } from "./protocol.js";
import { ApiRouter } from "./router.js";
import {
  checkCardSchema,
  checkDeckSchema,
  checkScenarioSchema,
  validateDiagnoseRequest,
  validatePlanRequest,
  validateSubmitReview,
} from "./validators.js";

/**
 * In-memory StudyForge API server useful for tests, offline demos, and local UI dev.
 */
export class MockStudyForgeServer {
  private readonly router = new ApiRouter();
  private readonly scenarios = new Map<string, StudyScenario>();
  private readonly decks = new Map<string, SrsDeck>();
  private readonly cards = new Map<string, SrsCard>();
  private readonly logs: SrsReviewLog[] = [];

  constructor(seedPresets = true) {
    if (seedPresets) {
      for (const preset of PRESET_SCENARIOS) {
        this.scenarios.set(preset.id, preset);
      }
    }
    this.registerRoutes();
  }

  /**
   * Handle an `ApiRequest` and return a typed `ApiResponse`.
   */
  public handle(req: ApiRequest): Promise<ApiResponse> {
    return this.router.dispatch(req);
  }

  private registerRoutes(): void {
    this.router.get("/v1/health", () => ({
      status: 200,
      data: { status: "ok", version: API_VERSION },
    }));

    this.router.get("/v1/scenarios", () => ({
      status: 200,
      data: [...this.scenarios.values()],
    }));

    this.router.get("/v1/scenarios/:id", (_req, params) => {
      const s = this.scenarios.get(params.id ?? "");
      if (!s) {
        return { status: 404, error: { code: "NOT_FOUND", message: `Unknown scenario: ${params.id}` } };
      }
      return { status: 200, data: s };
    });

    this.router.post("/v1/scenarios", (req) => {
      const check = checkScenarioSchema(req.body);
      if (!check.ok) {
        return { status: 400, error: { code: "VALIDATION_ERROR", message: "Invalid scenario.", details: check.errors } };
      }
      this.scenarios.set(check.value.id, check.value);
      return { status: 201, data: check.value };
    });

    this.router.delete("/v1/scenarios/:id", (_req, params) => {
      const id = params.id ?? "";
      const existed = this.scenarios.delete(id);
      if (!existed) {
        return { status: 404, error: { code: "NOT_FOUND", message: `Unknown scenario: ${id}` } };
      }
      return { status: 200, data: { deleted: true, id } };
    });

    this.router.post("/v1/diagnose", (req) => {
      const check = validateDiagnoseRequest(req.body);
      if (!check.ok) {
        return { status: 400, error: { code: "VALIDATION_ERROR", message: "Invalid diagnose payload.", details: check.errors } };
      }
      const report = diagnoseSchedule(check.value.blocks, check.value.options);
      return { status: 200, data: report };
    });

    this.router.post("/v1/plan", (req) => {
      const check = validatePlanRequest(req.body);
      if (!check.ok) {
        return { status: 400, error: { code: "VALIDATION_ERROR", message: "Invalid plan request.", details: check.errors } };
      }
      const scenario =
        check.value.scenario ?? this.scenarios.get(check.value.scenarioId ?? "");
      if (!scenario) {
        return { status: 404, error: { code: "NOT_FOUND", message: `Unknown scenarioId: ${check.value.scenarioId}` } };
      }
      const base = scheduleGreedy(scenario, check.value.options);
      const result = check.value.optimize
        ? optimizeLocalSearch(scenario, base.blocks, check.value.options)
        : base;
      return { status: 200, data: result };
    });

    this.router.post("/v1/export/ics", (req) => {
      const dto = req.body as Partial<ExportIcsRequestDto> | undefined;
      if (!dto?.day0) {
        return { status: 400, error: { code: "VALIDATION_ERROR", message: "day0 is required." } };
      }
      let blocks = dto.blocks;
      let calendarName = dto.calendarName;
      if (!blocks && dto.scenarioId) {
        const scenario = this.scenarios.get(dto.scenarioId);
        if (!scenario) {
          return { status: 404, error: { code: "NOT_FOUND", message: `Unknown scenarioId: ${dto.scenarioId}` } };
        }
        blocks = scheduleGreedy(scenario).blocks;
        calendarName = calendarName ?? scenario.title;
      }
      if (!blocks) {
        return { status: 400, error: { code: "VALIDATION_ERROR", message: "Either blocks or scenarioId is required." } };
      }
      const ics = buildICalendar(blocksToCalendarSessions(blocks), {
        day0: dto.day0,
        startTime: dto.startTime,
        breakMinutes: dto.breakMinutes,
        calendarName,
      });
      return { status: 200, data: { contentType: "text/calendar", body: ics } };
    });

    this.router.get("/v1/decks", () => ({
      status: 200,
      data: [...this.decks.values()],
    }));

    this.router.post("/v1/decks", (req) => {
      const check = checkDeckSchema(req.body);
      if (!check.ok) {
        return { status: 400, error: { code: "VALIDATION_ERROR", message: "Invalid deck.", details: check.errors } };
      }
      this.decks.set(check.value.id, check.value);
      return { status: 201, data: check.value };
    });

    this.router.get("/v1/decks/:id", (req, params) => {
      const deck = this.decks.get(params.id ?? "");
      if (!deck) {
        return { status: 404, error: { code: "NOT_FOUND", message: `Unknown deck: ${params.id}` } };
      }
      const day = Number.parseInt(req.query?.day ?? "0", 10) || 0;
      const deckCards = [...this.cards.values()].filter((c) => c.deckId === deck.id);
      const health = summarizeDeckHealth(deckCards, deck, day);
      const forecast = forecastDeckWorkload(deckCards, deck, { startDay: day, horizonDays: 14 });
      return { status: 200, data: { deck, health, forecast } };
    });

    this.router.get("/v1/decks/:id/cards", (_req, params) => {
      const id = params.id ?? "";
      if (!this.decks.has(id)) {
        return { status: 404, error: { code: "NOT_FOUND", message: `Unknown deck: ${id}` } };
      }
      const cards = [...this.cards.values()].filter((c) => c.deckId === id);
      return { status: 200, data: cards };
    });

    this.router.post("/v1/decks/:id/cards", (req, params) => {
      const deck = this.decks.get(params.id ?? "");
      if (!deck) {
        return { status: 404, error: { code: "NOT_FOUND", message: `Unknown deck: ${params.id}` } };
      }
      const raw = req.body as Record<string, unknown> | null;
      const check = checkCardSchema(raw ? { ...raw, deckId: deck.id } : raw);
      if (!check.ok) {
        return { status: 400, error: { code: "VALIDATION_ERROR", message: "Invalid card.", details: check.errors } };
      }
      const fullCard = createSrsCard({
        id: check.value.id,
        deckId: deck.id,
        topicId: check.value.topicId || "general",
        front: check.value.front,
        back: check.value.back,
        tags: check.value.tags,
        algorithm: deck.algorithm,
      });
      this.cards.set(fullCard.id, fullCard);
      return { status: 201, data: fullCard };
    });

    this.router.post("/v1/reviews", (req) => {
      const check = validateSubmitReview(req.body);
      if (!check.ok) {
        return { status: 400, error: { code: "VALIDATION_ERROR", message: "Invalid review.", details: check.errors } };
      }
      const card = this.cards.get(check.value.cardId);
      if (!card) {
        return { status: 404, error: { code: "NOT_FOUND", message: `Unknown card: ${check.value.cardId}` } };
      }
      const result = reviewCard(card, check.value.rating, check.value.reviewDay, {
        responseTimeMs: check.value.responseTimeMs,
        reviewHour: check.value.reviewHour,
      });
      this.cards.set(card.id, result.card);
      this.logs.push(result.log);
      return { status: 200, data: { card: result.card, log: result.log } };
    });

    this.router.get("/v1/analytics", (req) => {
      const today = req.query?.today ? Number.parseInt(req.query.today, 10) : undefined;
      return { status: 200, data: analyzeReviewLogs(this.logs, today) };
    });
  }
}
