import assert from "node:assert/strict";
import test from "node:test";
import { analyzeReviewLogs, computeReviewStreaks } from "../src/srs/analytics.js";
import {
  buildDueQueue,
  buryCard,
  createSrsCard,
  findLeeches,
  reviewCard,
  summarizeDeckHealth,
  suspendCard,
  unburyCard,
  unsuspendCard,
} from "../src/srs/deck.js";
import { forecastDeckWorkload, summarizeForecast } from "../src/srs/forecast.js";
import {
  DEFAULT_FSRS_PARAMS,
  fsrsInitialDifficulty,
  fsrsInitialStability,
  fsrsNextInterval,
  fsrsRetrievability,
  previewFsrsRatings,
  reviewCardFsrs,
} from "../src/srs/fsrs.js";
import { leitnerBoxDistribution, reviewCardLeitner } from "../src/srs/leitner.js";
import { previewSm2Ratings, reviewCardSm2 } from "../src/srs/sm2.js";
import type { SrsDeck, SrsReviewLog } from "../src/srs/types.js";

test("FSRS retrievability, initial state, fuzzing, and multi-review progression", () => {
  assert.equal(fsrsRetrievability(0, 5), 1);
  assert.ok(fsrsRetrievability(5, 5) < 1 && fsrsRetrievability(5, 5) > 0.7);
  assert.ok(fsrsInitialStability(4) > fsrsInitialStability(3));
  assert.ok(fsrsInitialStability(3) > fsrsInitialStability(2));
  assert.ok(fsrsInitialDifficulty(1) > fsrsInitialDifficulty(4));

  const card = createSrsCard({
    id: "f1",
    deckId: "d1",
    topicId: "calc-series",
    front: "State the Ratio Test condition for convergence.",
    back: "lim |a_{n+1}/a_n| < 1",
    tags: ["calc3", "series"],
  });

  const previews = previewFsrsRatings(card, 0);
  assert.equal(previews.length, 4);
  assert.ok(previews[3]!.intervalDays >= previews[2]!.intervalDays);

  const r1 = reviewCardFsrs(card, 3, 0);
  assert.equal(r1.card.phase, "review");
  assert.ok(r1.intervalDays >= 1);

  const r2 = reviewCardFsrs(r1.card, 3, r1.card.dueDay);
  assert.ok(r2.card.fsrs.stabilityDays > r1.card.fsrs.stabilityDays);

  const lapse = reviewCardFsrs(r2.card, 1, r2.card.dueDay);
  assert.equal(lapse.card.phase, "relearning");
  assert.equal(lapse.card.fsrs.lapses, 1);

  const fuzzed = fsrsNextInterval(20, { ...DEFAULT_FSRS_PARAMS, enableFuzz: true }, 99);
  assert.ok(fuzzed >= 1);
});

test("SM-2 progression, lapse reset, and ease factor floor", () => {
  const card = createSrsCard({
    id: "s1",
    deckId: "d1",
    topicId: "phys",
    front: "Work-energy theorem",
    back: "W_net = delta KE",
    algorithm: "sm2",
  });
  const previews = previewSm2Ratings(card, 0);
  assert.equal(previews.length, 4);

  const g1 = reviewCardSm2(card, 3, 0);
  assert.equal(g1.intervalDays, 1);
  const g2 = reviewCardSm2(g1.card, 3, 1);
  assert.equal(g2.intervalDays, 6);
  const g3 = reviewCardSm2(g2.card, 4, 7);
  assert.ok(g3.intervalDays > 6);

  const lapse = reviewCardSm2(g3.card, 1, g3.card.dueDay);
  assert.equal(lapse.card.sm2.repetitions, 0);
  assert.equal(lapse.card.sm2.lapses, 1);
  assert.ok(lapse.card.sm2.easeFactor >= 1.3);
});

test("Leitner box promotion, demotion, and distribution", () => {
  const card = createSrsCard({
    id: "l1",
    deckId: "d1",
    topicId: "psych",
    front: "Short-term memory capacity",
    back: "7 +/- 2 chunks",
    algorithm: "leitner",
    maxBoxes: 5,
  });
  const r1 = reviewCardLeitner(card, 3, 0);
  assert.equal(r1.card.leitner.box, 2);
  const r2 = reviewCardLeitner(r1.card, 4, 2);
  assert.equal(r2.card.leitner.box, 4);
  const r3 = reviewCardLeitner(r2.card, 1, 10);
  assert.equal(r3.card.leitner.box, 1);
  assert.equal(r3.card.leitner.lapses, 1);

  const dist = leitnerBoxDistribution([r1.card, r2.card, r3.card]);
  assert.equal(dist.get(1), 1);
  assert.equal(dist.get(2), 1);
  assert.equal(dist.get(4), 1);
});

test("deck queue, suspend/bury, leeches, forecast, and review analytics", () => {
  const deck: SrsDeck = {
    id: "d1",
    name: "STEM Core",
    description: "Mixed math and physics deck",
    algorithm: "fsrs",
    newCardsPerDay: 2,
    maxReviewsPerDay: 10,
    leechThreshold: 2,
    requestRetention: 0.9,
  };
  const cards = [
    createSrsCard({ id: "c1", deckId: "d1", topicId: "t1", front: "Q1", back: "A1", tags: ["exam1"] }),
    createSrsCard({ id: "c2", deckId: "d1", topicId: "t1", front: "Q2", back: "A2", tags: ["exam1"] }),
    createSrsCard({ id: "c3", deckId: "d1", topicId: "t2", front: "Q3", back: "A3", tags: ["exam2"] }),
  ];

  const queue = buildDueQueue(cards, deck, 0);
  assert.equal(queue.length, 2);
  assert.equal(buildDueQueue(cards, deck, 0, { tagFilter: "exam2" }).length, 1);

  const s = suspendCard(cards[0]!);
  assert.equal(s.suspended, true);
  assert.equal(unsuspendCard(s).suspended, false);
  const b = buryCard(cards[0]!, 3);
  assert.equal(b.buriedUntilDay, 3);
  assert.equal(unburyCard(b).buriedUntilDay, null);

  let lapsed = cards[0]!;
  const logs: SrsReviewLog[] = [];
  const ratings = [3, 1, 3, 1] as const;
  for (let d = 0; d < ratings.length; d += 1) {
    const res = reviewCard(lapsed, ratings[d]!, d, { reviewHour: 10 + d, responseTimeMs: 4000 });
    lapsed = res.card;
    logs.push(res.log);
  }
  assert.equal(findLeeches([lapsed], 2).length, 1);

  const health = summarizeDeckHealth([lapsed, cards[1]!, cards[2]!], deck, 3);
  assert.equal(health.totalCards, 3);
  assert.equal(health.leechCount, 1);

  const forecast = forecastDeckWorkload(cards, deck, { startDay: 0, horizonDays: 14 });
  assert.equal(forecast.length, 14);
  assert.ok(summarizeForecast(forecast).totalReviews > 0);

  const streaks = computeReviewStreaks([0, 1, 2, 5, 6], 6);
  assert.equal(streaks.longestStreakDays, 3);
  assert.equal(streaks.currentStreakDays, 2);

  const report = analyzeReviewLogs(logs, 3);
  assert.equal(report.totalReviews, 4);
  assert.equal(report.currentStreakDays, 4);
  assert.ok(report.retentionByHour.length === 4);
});
