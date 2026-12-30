import assert from "node:assert/strict";
import test from "node:test";
import { MockStudyForgeServer } from "../src/api/mock_server.js";
import { StudyForgeClient, StudyForgeApiError } from "../src/api/client.js";
import { parseQueryString } from "../src/api/router.js";
import { renderPrintableAgendaHtml, renderTextAgenda } from "../src/io/agenda.js";
import { exportAnkiTsv, importAnkiTsv } from "../src/io/anki.js";
import {
  exportBlocksCsv,
  exportCardsCsv,
  exportReviewLogsCsv,
  importBlocksCsv,
  importCardsCsv,
  parseCsv,
} from "../src/io/csv.js";
import { decodeBundle, encodeBundle } from "../src/io/json_codec.js";
import { exportDiagnosticsMarkdown, exportStudyGuideMarkdown } from "../src/io/markdown.js";
import { checkCardSchema, checkScenarioSchema, checkScheduledBlockSchema } from "../src/io/schema.js";
import { STUDYFORGE_DEFAULT_SCENARIO } from "../src/presets/studyforge_default.js";
import { scheduleGreedy } from "../src/scheduler/greedy.js";
import { createSrsCard, reviewCard } from "../src/srs/deck.js";
import {
  buildBlockAriaLabel,
  checkWcagContrast,
  contrastRatio,
  formatLiveAnnouncement,
} from "../src/ui/accessibility.js";
import { searchPaletteCommands } from "../src/ui/command_palette.js";
import {
  renderForecastTableHtml,
  renderFsrsSimulatorCardHtml,
  renderScenarioComparisonHtml,
} from "../src/ui/demo_views.js";
import {
  loadPersistedState,
  MemoryStorageAdapter,
  savePersistedState,
} from "../src/ui/persistence.js";
import {
  DEFAULT_SHORTCUTS,
  findShortcutConflicts,
  matchShortcut,
  renderShortcutHelpHtml,
} from "../src/ui/shortcuts.js";
import { createInitialUiState } from "../src/ui/actions.js";

test("CSV, JSON bundle checksum, Markdown, Anki TSV, and agenda round-trips", () => {
  const plan = scheduleGreedy(STUDYFORGE_DEFAULT_SCENARIO);
  const blocksCsv = exportBlocksCsv(plan.blocks);
  const importedBlocks = importBlocksCsv(blocksCsv);
  assert.equal(importedBlocks.length, plan.blocks.length);
  assert.equal(importedBlocks[0]?.blockId, plan.blocks[0]?.blockId);

  assert.deepEqual(parseCsv('a,"b,c","d""e"\n1,2,3'), [
    ["a", "b,c", 'd"e'],
    ["1", "2", "3"],
  ]);

  const card = createSrsCard({
    id: "k1",
    deckId: "d1",
    topicId: "calc",
    front: "Define gradient\nvector",
    back: "Vector of partial derivatives",
    tags: ["calc3", "vectors"],
  });
  const cardCsv = exportCardsCsv([card]);
  assert.equal(importCardsCsv(cardCsv)[0]?.id, "k1");

  const rev = reviewCard(card, 3, 0);
  assert.ok(exportReviewLogsCsv([rev.log]).includes("k1"));

  const encoded = encodeBundle({ scenario: STUDYFORGE_DEFAULT_SCENARIO, blocks: plan.blocks, cards: [card], exportedAt: "2026-10-01T00:00:00Z" });
  const decoded = decodeBundle(encoded);
  assert.equal(decoded.ok, true);
  const tampered = encoded.replace("Psychology Midterm", "Tampered Midterm");
  assert.equal(decodeBundle(tampered).ok, false);

  const md = exportStudyGuideMarkdown(STUDYFORGE_DEFAULT_SCENARIO, plan.blocks);
  assert.ok(md.includes("## Daily Study Checklist"));
  assert.ok(exportDiagnosticsMarkdown(plan.blocks).includes("Schedule Diagnostics"));

  const tsv = exportAnkiTsv([card], { deckName: "Calc III" });
  const ankiIn = importAnkiTsv(tsv, { deckId: "d1" });
  assert.equal(ankiIn.deckName, "Calc III");
  assert.equal(ankiIn.cards.length, 1);
  assert.ok(ankiIn.cards[0]!.front.includes("\n"));

  assert.ok(renderTextAgenda(plan.blocks).includes("Day 0"));
  assert.ok(renderPrintableAgendaHtml(plan.blocks).includes("@media print"));

  assert.equal(checkScheduledBlockSchema(plan.blocks[0]).ok, true);
  assert.equal(checkScheduledBlockSchema({ bad: true }).ok, false);
  assert.equal(checkScenarioSchema(STUDYFORGE_DEFAULT_SCENARIO).ok, true);
  assert.equal(checkCardSchema(card).ok, true);
});

test("API mock server and typed client end-to-end workflow", async () => {
  assert.deepEqual(parseQueryString("?day=3&mode=fast"), { day: "3", mode: "fast" });
  const server = new MockStudyForgeServer(true);
  const client = new StudyForgeClient((req) => server.handle(req));

  const health = await client.health();
  assert.equal(health.status, "ok");

  const scenarios = await client.listScenarios();
  assert.equal(scenarios.length, 4);

  const plan = await client.plan({ scenarioId: "studyforge-default", optimize: true });
  assert.equal(plan.feasible, true);

  const diag = await client.diagnose({ blocks: plan.blocks });
  assert.equal(diag.nBlocks, plan.blocks.length);

  const ics = await client.exportIcs({ scenarioId: "studyforge-default", day0: "2026-10-01" });
  assert.equal(ics.contentType, "text/calendar");
  assert.ok(ics.body.includes("BEGIN:VCALENDAR"));

  await client.createDeck({
    id: "deck-api",
    name: "API Deck",
    description: "End-to-end SRS test deck",
    algorithm: "fsrs",
    newCardsPerDay: 10,
    maxReviewsPerDay: 50,
    leechThreshold: 5,
    requestRetention: 0.9,
  });
  const added = await client.addCard("deck-api", {
    id: "card-1",
    topicId: "la-eigen",
    front: "Eigenvalue equation",
    back: "Av = lambda v",
  });
  assert.equal(added.id, "card-1");

  const rev = await client.submitReview({ cardId: "card-1", rating: 3, reviewDay: 0 });
  assert.equal(rev.card.phase, "review");

  const summary = await client.getDeckSummary("deck-api", 0);
  assert.equal(summary.health.totalCards, 1);

  const analytics = await client.getAnalytics(0);
  assert.equal(analytics.totalReviews, 1);

  await assert.rejects(
    () => client.getScenario("does-not-exist"),
    (err: unknown) => err instanceof StudyForgeApiError && err.status === 404,
  );
});

test("UI shortcuts, accessibility, persistence, command palette, and demo views", () => {
  assert.equal(findShortcutConflicts(DEFAULT_SHORTCUTS).length, 0);
  assert.equal(matchShortcut({ key: "z", ctrlKey: true })?.id, "undo");
  assert.equal(matchShortcut({ key: "z", ctrlKey: true, shiftKey: true })?.id, "redo");
  assert.ok(renderShortcutHelpHtml().includes("Ctrl+Z"));

  assert.equal(contrastRatio("#000000", "#ffffff"), 21);
  assert.equal(checkWcagContrast("#000000", "#ffffff").aaaNormal, true);
  assert.equal(checkWcagContrast("#777777", "#888888").aaNormal, false);

  const state = createInitialUiState(STUDYFORGE_DEFAULT_SCENARIO);
  assert.ok(buildBlockAriaLabel(state.blocks[0]!).includes("Day 0"));
  assert.ok(formatLiveAnnouncement("moved", "Day 1").includes("Moved"));

  const mem = new MemoryStorageAdapter();
  savePersistedState(mem, "sf", state, "2026-10-01T00:00:00Z");
  const loaded = loadPersistedState(mem, "sf");
  assert.ok(loaded !== null);
  assert.equal(loaded.state.blocks.length, state.blocks.length);

  const hits = searchPaletteCommands("ics");
  assert.equal(hits[0]?.command.id, "export.ics");

  const card = createSrsCard({ id: "demo1", deckId: "d1", topicId: "t1", front: "F", back: "B" });
  assert.ok(renderFsrsSimulatorCardHtml(card, 0).includes("sf-rate-4"));
  assert.ok(renderScenarioComparisonHtml([STUDYFORGE_DEFAULT_SCENARIO]).includes("Scenario Comparison"));
  assert.ok(
    renderForecastTableHtml([
      { dayOffset: 0, dueNew: 5, dueLearning: 0, dueReview: 2, totalDue: 7, estimatedMinutes: 1.2, projectedRetention: 0.91 },
    ]).includes("sf-forecast-table"),
  );
});
