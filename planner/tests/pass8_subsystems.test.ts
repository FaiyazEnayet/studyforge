import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  computeCohensKappa,
  computeWeightedKappa,
  computeFleissKappa,
  computeIcc21,
  calibratePeerReviews,
} from "../src/peer_learning/calibration.js";
import {
  scoreLearnerCompatibility,
  runGaleShapleyMatching,
  matchStudyCohort,
} from "../src/peer_learning/matching.js";
import {
  TutoringLedger,
  auditAccountabilityContract,
} from "../src/peer_learning/ledger.js";
import {
  buildRoleRotationSchedule,
  computeWorkloadGini,
  summarizeGroupWorkload,
  buildGroupStudyAgenda,
} from "../src/peer_learning/group_dynamics.js";
import {
  estimateSpokenDurationSec,
  planAudioStudySession,
} from "../src/flashcards_adv/timing.js";
import {
  validateOcclusionRegions,
  hitTestOcclusionRegion,
  findOcclusionOverlaps,
  orderOcclusionReveal,
  renderOcclusionOverlaySvg,
} from "../src/flashcards_adv/occlusion.js";
import {
  validateClozeTemplate,
  expandClozeVariants,
  computeSiblingBurialOffsets,
} from "../src/flashcards_adv/cloze.js";
import {
  predictHlrRecall,
  updateHybridMemoryState,
  diagnoseDeckHealth,
} from "../src/flashcards_adv/health_hlr.js";
import {
  scoreDesirableDifficulty,
  buildInterleavedPracticeQueue,
} from "../src/flashcards_adv/interleaving.js";
import {
  diffCalendarSnapshots,
  threeWaySyncCalendars,
  type SyncCalendarEvent,
} from "../src/calendar_sync/diff_sync.js";
import {
  parseRfc5545DurationMs,
  formatRfc5545DurationMs,
  expandAlarmTriggers,
  serializeValarm,
} from "../src/calendar_sync/alarms.js";
import {
  buildTimezoneOffsetTable,
  lookupOffsetMinutes,
} from "../src/calendar_sync/tz_offsets.js";
import { resolveMultiCalendarConflicts } from "../src/calendar_sync/conflict_resolver.js";
import {
  sanitizeIcsPayload,
  deduplicateCalendarEvents,
} from "../src/calendar_sync/ical_sanitizer.js";
import { analyzeErrorTaxonomy } from "../src/exams/error_taxonomy.js";
import {
  empiricalPercentile,
  applyScoreCurve,
} from "../src/exams/curve_fitter.js";
import { buildExamPacingPlan } from "../src/exams/exam_day.js";
import {
  optimizeFormulaSheetLayout,
  generatePostMortemActions,
} from "../src/exams/formula_sheet.js";
import {
  solveRequiredExamScore,
  buildGradeBoundaryTable,
  simulateGpaWhatIf,
} from "../src/exams/rubric_generator.js";
import {
  xpRequiredForLevel,
  computeLevelProgress,
  calculateSessionXp,
} from "../src/gamification/progression.js";
import { evaluateSeasonalChallenge } from "../src/gamification/quests.js";
import { buildPrivacyCohortLeaderboard } from "../src/gamification/cohorts.js";
import {
  renderUnicodeSparkline,
  renderTerminalTable,
  renderMonthCalendarGrid,
} from "../src/cli_adv/tui.js";
import {
  generateBashCompletion,
  generateZshCompletion,
  generateFishCompletion,
} from "../src/cli_adv/completions.js";
import {
  resolveConfigProfile,
  redactProfileValues,
  diffProfiles,
  CommandJournal,
} from "../src/cli_adv/profiles.js";
import { validateJsonSchema } from "../src/validation/json_schema.js";
import {
  checkScheduleInvariants,
  checkProbabilityInvariants,
  checkDagAcyclic,
  checkMonotonicTimestamps,
} from "../src/validation/invariants.js";
import {
  generateFuzzScheduleBlocks,
  generateEdgeCaseStrings,
  auditMigrationCompatibility,
} from "../src/validation/fuzz_migration.js";

describe("peer_learning", () => {
  it("computes Cohen, weighted, Fleiss kappa, ICC(2,1), and bias calibration", () => {
    const ck = computeCohensKappa(["A", "A", "B", "B"], ["A", "A", "B", "B"]);
    assert.equal(ck.value, 1);
    assert.equal(ck.interpretation, "almost_perfect");

    const wk = computeWeightedKappa([1, 2, 3, 4], [1, 2, 3, 4], "quadratic");
    assert.equal(wk.value, 1);

    const fk = computeFleissKappa([
      [3, 0, 0],
      [0, 3, 0],
      [0, 0, 3],
    ]);
    assert.equal(fk.value, 1);

    const icc = computeIcc21([
      [1, 1],
      [2, 2],
      [3, 3],
      [4, 4],
    ]);
    assert.equal(icc.value, 1);

    const cal = calibratePeerReviews([
      {
        reviewId: "r1",
        reviewerId: "revA",
        artifactId: "a1",
        submittedAtMs: 1,
        scores: [{ criterionId: "clarity", score: 9, maxScore: 10 }],
      },
      {
        reviewId: "r2",
        reviewerId: "revB",
        artifactId: "a1",
        submittedAtMs: 2,
        scores: [{ criterionId: "clarity", score: 5, maxScore: 10 }],
      },
    ]);
    assert.equal(cal.artifactScores[0]?.needsTiebreak, true);
    assert.equal(cal.reviewerBiases.get("revA"), 20);
    assert.equal(cal.reviewerBiases.get("revB"), -20);
  });

  it("matches study pairs stably with Gale-Shapley", () => {
    const gs = runGaleShapleyMatching(
      { a1: ["b1", "b2"], a2: ["b1", "b2"] },
      { b1: ["a2", "a1"], b2: ["a1", "a2"] },
    );
    assert.equal(gs.isStable, true);
    assert.equal(gs.pairs.length, 2);

    const cohort = matchStudyCohort([
      {
        id: "u1",
        timezoneOffsetMinutes: -300,
        availableHoursPerWeek: [18, 19, 20],
        strengths: ["dp"],
        needsHelpWith: ["graphs"],
        preferredPace: "steady",
      },
      {
        id: "u2",
        timezoneOffsetMinutes: -300,
        availableHoursPerWeek: [18, 19, 20],
        strengths: ["graphs"],
        needsHelpWith: ["dp"],
        preferredPace: "steady",
      },
    ]);
    assert.equal(cohort.isStable, true);
    assert.equal(cohort.matches.length, 1);
    assert.ok(cohort.matches[0]!.score >= 65);

    const bd = scoreLearnerCompatibility(
      {
        id: "x",
        timezoneOffsetMinutes: 0,
        availableHoursPerWeek: [10],
        strengths: ["sql"],
        needsHelpWith: ["math"],
        preferredPace: "fast",
      },
      {
        id: "y",
        timezoneOffsetMinutes: 480,
        availableHoursPerWeek: [20],
        strengths: ["rust"],
        needsHelpWith: ["go"],
        preferredPace: "slow",
      },
    );
    assert.ok(bd.timezonePenalty > 0);
  });

  it("reconciles tutoring ledger, accountability contracts, and group dynamics", () => {
    const ledger = new TutoringLedger();
    ledger.record({
      entryId: "e1",
      tutorId: "alice",
      learnerId: "bob",
      topic: "graphs",
      minutes: 45,
      recordedAtMs: 1,
      verified: false,
    });
    assert.equal(ledger.verify("e1"), true);
    const balances = ledger.computeBalances();
    assert.equal(balances.find((b) => b.memberId === "alice")?.netMinutes, 45);
    const settle = ledger.suggestReciprocalPairs();
    assert.deepEqual(settle, [
      { fromTutorId: "bob", toLearnerId: "alice", suggestedMinutes: 45 },
    ]);

    const audit = auditAccountabilityContract(
      {
        contractId: "c1",
        memberIds: ["alice", "bob"],
        milestones: [{ id: "m1", title: "Week 1", targetMinutes: 60, dueDayIndex: 7 }],
        graceMinutes: 10,
        minCheckInsPerMilestone: 2,
      },
      [
        { memberId: "alice", completedMinutesByMilestone: { m1: 60 }, checkInDays: [2, 5] },
        { memberId: "bob", completedMinutesByMilestone: { m1: 52 }, checkInDays: [3, 6] },
      ],
      7,
    );
    assert.equal(audit.groupCompletionRate, 1);
    assert.equal(audit.members[1]?.status, "grace_used");

    const roles = buildRoleRotationSchedule(["a", "b", "c"], 3);
    assert.equal(roles.length, 3);
    assert.equal(computeWorkloadGini([60, 60, 60]), 0);
    const workload = summarizeGroupWorkload({ a: 120, b: 60, c: 20 });
    assert.equal(workload.balanced, false);
    const agenda = buildGroupStudyAgenda(90, "Dynamic Programming");
    assert.equal(
      agenda.reduce((s, item) => s + item.durationMinutes, 0),
      90,
    );
  });
});

describe("flashcards_adv", () => {
  it("plans audio sessions, validates occlusions, and expands cloze deletions", () => {
    assert.ok(estimateSpokenDurationSec("one two three four five") >= 1);
    const session = planAudioStudySession(
      [
        { cardId: "c1", promptText: "Explain Dijkstra", answerText: "Greedy shortest path" },
        { cardId: "c2", promptText: "Explain BFS", answerText: "Queue level traversal" },
      ],
      1,
    );
    assert.equal(session.selectedCount, 2);
    assert.equal(session.fitsBudget, true);

    const regions = [
      { id: "r1", label: "Nucleus", x: 0.1, y: 0.1, width: 0.3, height: 0.3 },
      { id: "r2", label: "Membrane", x: 0.3, y: 0.3, width: 0.4, height: 0.4 },
    ];
    assert.equal(validateOcclusionRegions(regions).length, 0);
    assert.equal(hitTestOcclusionRegion(regions[0]!, 0.2, 0.2), true);
    assert.equal(findOcclusionOverlaps(regions).length, 1);
    assert.equal(orderOcclusionReveal(regions, "largest_first")[0]?.id, "r2");
    assert.ok(renderOcclusionOverlaySvg(regions, "r1").includes("<svg"));

    const val = validateClozeTemplate("The {{c1::mitochondria::organelle}} makes {{c2::ATP}}.");
    assert.equal(val.valid, true);
    const variants = expandClozeVariants("The {{c1::mitochondria::organelle}} makes {{c2::ATP}}.");
    assert.equal(variants.length, 2);
    assert.ok(variants[0]!.prompt.includes("[organelle]"));
    assert.deepEqual(computeSiblingBurialOffsets(3, 10, 2), [10, 12, 14]);
  });

  it("simulates HLR recall, deck health, and interleaved practice queues", () => {
    const p0 = predictHlrRecall(0, 5);
    const p5 = predictHlrRecall(5, 5);
    assert.equal(p0, 1);
    assert.equal(p5, 0.5);

    const updated = updateHybridMemoryState(
      { halfLifeDays: 2, totalReviews: 3, successes: 2, failures: 1, difficulty: 0.4 },
      true,
      3,
    );
    assert.ok(updated.nextIntervalDays > 0);
    assert.ok(updated.nextState.halfLifeDays > 0);

    const health = diagnoseDeckHealth([
      { cardId: "a", easeFactor: 2.5, intervalDays: 30, lapses: 0, reviews: 10 },
      { cardId: "b", easeFactor: 1.3, intervalDays: 2, lapses: 6, reviews: 12 },
    ]);
    assert.deepEqual(health.leechCardIds, ["b"]);
    assert.deepEqual(health.lowEaseCardIds, ["b"]);

    assert.ok(scoreDesirableDifficulty(0.72) > scoreDesirableDifficulty(0.98));
    const iq = buildInterleavedPracticeQueue([
      { cardId: "1", topic: "math", estimatedRecall: 0.7, dueUrgency: 1 },
      { cardId: "2", topic: "math", estimatedRecall: 0.7, dueUrgency: 1 },
      { cardId: "3", topic: "cs", estimatedRecall: 0.72, dueUrgency: 1 },
    ]);
    assert.ok(iq.switchCount >= 1);
  });
});

describe("calendar_sync", () => {
  it("diffs, three-way merges, sanitizes, and resolves multi-calendar conflicts", () => {
    const base: SyncCalendarEvent = {
      uid: "ev1",
      etag: "1",
      summary: "Lecture",
      startMs: 1000,
      endMs: 2000,
      updatedAtMs: 100,
    };
    const local: SyncCalendarEvent = { ...base, etag: "2", summary: "CS Lecture", updatedAtMs: 200 };
    const remote: SyncCalendarEvent = { ...base, etag: "3", location: "Hall A", updatedAtMs: 150 };

    const diff = diffCalendarSnapshots([base], [local]);
    assert.equal(diff.updated.length, 1);

    const sync = threeWaySyncCalendars([base], [local], [remote]);
    assert.equal(sync.conflicts.length, 0);
    assert.equal(sync.merged[0]?.summary, "CS Lecture");
    assert.equal(sync.merged[0]?.location, "Hall A");

    const durMs = parseRfc5545DurationMs("-PT15M");
    assert.equal(durMs, -900_000);
    assert.equal(formatRfc5545DurationMs(-900_000), "-PT15M");

    const fired = expandAlarmTriggers(
      { alarmId: "al1", eventUid: "ev1", action: "DISPLAY", triggerDuration: "-PT15M", repeatCount: 1, snoozeMinutes: 5 },
      1_800_000,
      3_600_000,
    );
    assert.equal(fired.length, 2);
    assert.ok(serializeValarm({ alarmId: "al1", eventUid: "ev1", action: "DISPLAY", triggerDuration: "-PT15M" }).includes("BEGIN:VALARM"));

    const table = buildTimezoneOffsetTable(
      {
        tzId: "America/New_York",
        standardOffsetMinutes: -300,
        dstStart: { month: 3, weekOfMonth: 2, weekday: 0, localHour: 2, offsetMinutesAfter: -240 },
        dstEnd: { month: 11, weekOfMonth: 1, weekday: 0, localHour: 2, offsetMinutesAfter: -300 },
      },
      2026,
      2026,
    );
    assert.equal(lookupOffsetMinutes(table, -300, Date.UTC(2026, 0, 15)).isDst, false);
    assert.equal(lookupOffsetMinutes(table, -300, Date.UTC(2026, 6, 15)).isDst, true);

    const res = resolveMultiCalendarConflicts([
      { id: "e1", calendarId: "work", priority: 10, locked: true, startMinute: 540, endMinute: 600, dayIndex: 0 },
      { id: "e2", calendarId: "study", priority: 5, locked: false, startMinute: 570, endMinute: 630, dayIndex: 0 },
    ]);
    assert.equal(res.unresolvedCount, 0);
    assert.equal(res.actions.find((a) => a.eventId === "e2")?.action, "shifted");

    const san = sanitizeIcsPayload("BEGIN:VCALENDAR\n\x07\nEND:VCALENDAR");
    assert.equal(san.stats.normalizedLineEndings, true);
    assert.equal(san.stats.removedControlChars, 1);
    const dedup = deduplicateCalendarEvents([base, local]);
    assert.equal(dedup.unique.length, 1);
    assert.equal(dedup.droppedDuplicates.length, 1);
  });
});

describe("exams & gamification", () => {
  it("analyzes exam errors, curves, pacing, formula sheets, and GPA what-ifs", () => {
    const tax = analyzeErrorTaxonomy([
      { questionId: "q1", topic: "graphs", category: "conceptual", pointsLost: 10, maxPoints: 10 },
      { questionId: "q2", topic: "graphs", category: "calculation", pointsLost: 4, maxPoints: 10 },
      { questionId: "q3", topic: "dp", category: "time_pressure", pointsLost: 6, maxPoints: 10 },
    ]);
    assert.equal(tax.totalPointsLost, 20);
    assert.equal(tax.byCategory[0]?.category, "conceptual");
    assert.ok(generatePostMortemActions(tax).length >= 2);

    const curved = applyScoreCurve([40, 50, 60, 70], { method: "sqrt_scale" });
    assert.ok(curved.meanAfter > curved.meanBefore);
    assert.equal(empiricalPercentile([40, 50, 60, 70], 60), 75);

    const pace = buildExamPacingPlan(120, [
      { id: "s1", title: "MCQ", points: 40, questionCount: 20 },
      { id: "s2", title: "Proofs", points: 60, questionCount: 3 },
    ]);
    assert.equal(pace.allocations.length, 2);
    assert.ok(pace.checkpoints.length >= 4);

    const pack = optimizeFormulaSheetLayout(
      [
        { id: "f1", label: "Bayes", widthUnits: 40, heightUnits: 20, utilityScore: 9 },
        { id: "f2", label: "FFT", widthUnits: 50, heightUnits: 20, utilityScore: 7 },
      ],
      100,
      100,
    );
    assert.equal(pack.placed.length, 2);

    const req = solveRequiredExamScore(
      [
        { id: "hw", label: "Homework", weightPercent: 40, scorePercent: 95 },
        { id: "final", label: "Final", weightPercent: 60 },
      ],
      90,
      "A-",
    );
    assert.equal(req.achievable, true);
    assert.ok(buildGradeBoundaryTable([{ id: "final", label: "Final", weightPercent: 100 }]).length >= 5);

    const whatIf = simulateGpaWhatIf(3.5, 60, [{ code: "CS301", credits: 4, gradePoints: 4.0 }]);
    assert.ok(whatIf.projectedGpa > 3.5);
  });

  it("computes XP curves, quests, rest bonuses, and privacy-preserving cohorts", () => {
    assert.ok(xpRequiredForLevel(5) > xpRequiredForLevel(2));
    const lv = computeLevelProgress(1200);
    assert.ok(lv.level >= 2);
    const xpNormal = calculateSessionXp({ minutesStudied: 60, completedPriorMinutesToday: 0, spacedReviewCount: 5 });
    const xpFatigued = calculateSessionXp({ minutesStudied: 60, completedPriorMinutesToday: 320 });
    assert.ok(xpNormal.totalXp > xpFatigued.totalXp);

    const season = evaluateSeasonalChallenge("Fall 2026", {
      totalMinutesStudied: 700,
      completedSessions: 14,
      spacedReviewsCompleted: 120,
      distinctCoursesCovered: 4,
      activeDays: 10,
      intentionalRestDays: 2,
      maxConsecutiveStudyDays: 5,
    });
    assert.equal(season.completedQuests, 4);
    assert.equal(season.restBonusUnlocked, true);

    const suppressed = buildPrivacyCohortLeaderboard(
      [{ userId: "u1", optedIn: true, weeklyScore: 100, bracket: "gold" }],
      "gold",
      "salt1",
      5,
    );
    assert.equal(suppressed.suppressedForPrivacy, true);

    const cohort = buildPrivacyCohortLeaderboard(
      Array.from({ length: 6 }, (_, i) => ({
        userId: `u${i}`,
        optedIn: true,
        weeklyScore: 100 + i * 25,
        bracket: "gold" as const,
      })),
      "gold",
      "salt1",
      5,
    );
    assert.equal(cohort.suppressedForPrivacy, false);
    assert.equal(cohort.rows.length, 6);
    assert.ok(cohort.rows[0]!.alias.startsWith("learner-"));
  });
});

describe("cli_adv & validation", () => {
  it("renders terminal tables, sparklines, calendars, completions, profiles, and journals", () => {
    assert.equal(renderUnicodeSparkline([1, 2, 3, 4]).length, 4);
    const table = renderTerminalTable(
      [
        { key: "course", header: "Course" },
        { key: "mins", header: "Mins", align: "right" },
      ],
      [{ course: "CS101", mins: 90 }],
    );
    assert.ok(table.includes("CS101"));
    assert.ok(renderMonthCalendarGrid(2026, 9, [1, 15]).includes("2026-09"));

    const spec = {
      program: "studyforge",
      commands: [
        {
          name: "plan",
          description: "Generate schedule",
          flags: [{ long: "--days", short: "-d", description: "Days count" }],
        },
      ],
    };
    assert.ok(generateBashCompletion(spec).includes("complete -F"));
    assert.ok(generateZshCompletion(spec).includes("#compdef studyforge"));
    assert.ok(generateFishCompletion(spec).includes("__fish_use_subcommand"));

    const resolved = resolveConfigProfile(
      [
        { name: "base", values: { days: 7, apiToken: "secret" } },
        { name: "exam", extends: "base", values: { days: 14 } },
      ],
      "exam",
    );
    assert.equal(resolved.days, 14);
    assert.equal(redactProfileValues(resolved).apiToken, "[REDACTED]");
    assert.equal(diffProfiles({ a: 1 }, { a: 2 }).length, 1);

    const journal = new CommandJournal();
    journal.record("plan", { days: 7 }, { days: 14 }, false, 1);
    journal.record("preview", { days: 14 }, { days: 14 }, true, 2);
    const undone = journal.undoLast();
    assert.equal(undone?.command, "plan");
    assert.equal(undone?.undone, true);
  });

  it("validates JSON schemas, invariants, fuzz schedules, and migration compatibility", () => {
    const schema = {
      type: "object" as const,
      required: ["id", "email"],
      additionalProperties: false,
      properties: {
        id: { type: "integer" as const, minimum: 1 },
        email: { type: "string" as const, format: "email" as const },
        tags: { type: "array" as const, items: { type: "string" as const }, uniqueItems: true },
      },
    };
    assert.equal(
      validateJsonSchema({ id: 1, email: "a@b.com", tags: ["cs"] }, schema).valid,
      true,
    );
    assert.equal(
      validateJsonSchema({ id: 0, email: "bad", extra: true }, schema).valid,
      false,
    );

    const fuzzBlocks = generateFuzzScheduleBlocks(77, 4, 3);
    assert.equal(checkScheduleInvariants(fuzzBlocks).length, 0);
    assert.ok(generateEdgeCaseStrings().length >= 5);
    assert.equal(checkProbabilityInvariants([0.2, 0.3, 0.5], { requireUnitSum: true }).length, 0);
    assert.equal(checkDagAcyclic(["a", "b", "c"], [["a", "b"], ["b", "c"]]).length, 0);
    assert.equal(checkDagAcyclic(["a", "b"], [["a", "b"], ["b", "a"]]).length, 1);
    assert.equal(checkMonotonicTimestamps([1, 2, 2, 5], false).length, 0);
    assert.equal(checkMonotonicTimestamps([1, 2, 2, 5], true).length, 1);

    const compat = auditMigrationCompatibility(
      [
        { name: "id", type: "string", required: true },
        { name: "legacy", type: "string", required: false },
      ],
      [
        { name: "id", type: "string", required: true },
        { name: "notes", type: "string", required: false },
      ],
    );
    assert.equal(compat.compatible, false);
    assert.equal(compat.additiveChanges.length, 1);
    assert.equal(compat.breakingChanges.length, 1);
  });
});
