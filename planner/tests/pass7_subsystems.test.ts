import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ScheduledBlock } from "../src/core/types.js";
import {
  gradeToPoints,
  computeWeightedGpa,
  runDegreeAudit,
  planGraduationTimeline,
  type DegreeProgram,
} from "../src/curriculum/degree_audit.js";
import { parseSyllabusText } from "../src/curriculum/syllabus.js";
import {
  classifyBloomOutcome,
  summarizeBloomDistribution,
} from "../src/curriculum/bloom.js";
import { solveRcpspSsgs } from "../src/scheduling_adv/rcpsp.js";
import { computeMpcPlan } from "../src/scheduling_adv/mpc.js";
import {
  auditCampusTravelBuffers,
  matchOfficeHours,
} from "../src/scheduling_adv/campus.js";
import {
  SpanRecorder,
  LatencyHistogram,
  redactPii,
  StructuredLogger,
} from "../src/telemetry/tracing.js";
import {
  evaluateAccessPolicy,
  TokenBucketRateLimiter,
  SlidingWindowLimiter,
  sanitizeHtmlSnippet,
  buildCspHeader,
} from "../src/security/access.js";
import {
  parseStudyNote,
  buildBacklinkIndex,
  renderCornellNoteHtml,
} from "../src/notebooks/notes.js";
import {
  simulateTaskQueue,
  latinHypercubeSample,
} from "../src/simulation/queue.js";
import {
  renderSparklineSvg,
  renderBoxPlotSvg,
  renderSankeySvg,
} from "../src/visualization/charts.js";

function makeBlock(
  blockId: string,
  dayIndex: number,
  startMinute: number,
  endMinute: number,
): ScheduledBlock {
  return {
    blockId,
    topicId: `topic-${blockId}`,
    label: `Block ${blockId}`,
    dayIndex,
    startMinute,
    endMinute,
    kind: "study",
    completed: false,
  };
}

describe("curriculum", () => {
  const program: DegreeProgram = {
    id: "bs-cs",
    name: "B.S. Computer Science",
    totalCreditsRequired: 12,
    minGpa: 3.0,
    courses: [
      { code: "CS101", title: "Intro CS", credits: 4, category: "core" },
      {
        code: "CS201",
        title: "Data Structures",
        credits: 4,
        category: "core",
        prerequisites: ["CS101"],
      },
      {
        code: "CS301",
        title: "Algorithms",
        credits: 4,
        category: "capstone",
        prerequisites: ["CS201"],
      },
    ],
    requirements: [
      {
        id: "core-seq",
        label: "Core Sequence",
        minCredits: 8,
        eligibleCodes: ["CS101", "CS201"],
      },
    ],
  };

  it("computes GPA, degree audit, and graduation timeline", () => {
    assert.equal(gradeToPoints("A"), 4.0);
    assert.equal(gradeToPoints("P"), null);
    assert.equal(
      computeWeightedGpa(program.courses, [{ code: "CS101", grade: "A", term: "F26" }]),
      4.0,
    );

    const audit = runDegreeAudit(program, [{ code: "CS101", grade: "A-", term: "F26" }]);
    assert.equal(audit.creditsEarned, 4);
    assert.equal(audit.creditsRemaining, 8);
    assert.equal(audit.meetsGpa, true);
    assert.deepEqual(audit.eligibleNextCourses, ["CS201"]);
    assert.equal(audit.isGraduationReady, false);

    const timeline = planGraduationTimeline(program, [{ code: "CS101", grade: "A", term: "F26" }], {
      maxCreditsPerTerm: 4,
    });
    assert.equal(timeline.length, 2);
    assert.deepEqual(timeline[0]?.courses, ["CS201"]);
    assert.deepEqual(timeline[1]?.courses, ["CS301"]);
  });

  it("parses syllabus weights and milestones", () => {
    const text = [
      "# CS 201 Data Structures",
      "Homework: 30%",
      "Midterm: 30%",
      "Final Exam: 40%",
      "Midterm Exam: 2026-10-15",
      "Final Exam: 2026-12-10",
    ].join("\n");
    const parsed = parseSyllabusText(text);
    assert.equal(parsed.totalWeightPercent, 100);
    assert.equal(parsed.weightsBalanced, true);
    assert.equal(parsed.milestones.length, 2);
  });

  it("classifies Bloom taxonomy levels", () => {
    assert.equal(classifyBloomOutcome("Design a distributed scheduler").level, "create");
    assert.equal(classifyBloomOutcome("Analyze cache misses").level, "analyze");
    const dist = summarizeBloomDistribution([
      "Define recursion",
      "Implement binary search",
      "Evaluate sort stability",
    ]);
    assert.equal(dist.remember, 1);
    assert.equal(dist.apply, 1);
    assert.equal(dist.evaluate, 1);
  });
});

describe("scheduling_adv", () => {
  it("solves RCPSP with precedence and resource capacities", () => {
    const res = solveRcpspSsgs(
      [
        { id: "A", duration: 30, predecessors: [], resourceDemand: { lab: 1 } },
        { id: "B", duration: 40, predecessors: [], resourceDemand: { lab: 1 } },
        { id: "C", duration: 20, predecessors: ["A", "B"], resourceDemand: { lab: 1 } },
      ],
      { lab: 1 },
    );
    assert.equal(res.makespan, 90);
    assert.ok((res.startTimes.get("C") ?? 0) >= 70);
    assert.equal(res.scheduledOrder.length, 3);
  });

  it("computes rolling-horizon MPC replanning under disruption", () => {
    const plan = computeMpcPlan(
      0,
      180,
      { horizonDays: 4, dailyCapacityMinutes: 60, targetRemainingMinutes: 0 },
      { 0: 0 },
    );
    assert.equal(plan.length, 4);
    assert.equal(plan[0]?.plannedMinutes, 0);
    const total = plan.reduce((s, p) => s + p.plannedMinutes, 0);
    assert.equal(total, 180);
  });

  it("audits campus travel buffers and matches office hours", () => {
    const b1 = makeBlock("b1", 0, 540, 600);
    const b2 = makeBlock("b2", 0, 605, 660);
    const conflicts = auditCampusTravelBuffers(
      [
        { block: b1, locationId: "north" },
        { block: b2, locationId: "south" },
      ],
      { north: { south: 15 } },
    );
    assert.equal(conflicts.length, 1);
    assert.equal(conflicts[0]?.shortfallMinutes, 10);

    const matched = matchOfficeHours(
      [b1],
      [
        {
          id: "oh1",
          instructor: "Prof. Lee",
          dayIndex: 0,
          startMinute: 550,
          endMinute: 590,
          topicTags: ["graphs"],
        },
        {
          id: "oh2",
          instructor: "Prof. Chen",
          dayIndex: 0,
          startMinute: 660,
          endMinute: 720,
          topicTags: ["graphs"],
        },
      ],
      "graphs",
    );
    assert.deepEqual(
      matched.map((m) => m.id),
      ["oh2"],
    );
  });
});

describe("telemetry & security", () => {
  it("records spans, latency percentiles, and redacted structured logs", () => {
    const recorder = new SpanRecorder();
    const finish = recorder.startSpan("solve", "t1", 100);
    finish("ok", 145);
    const spans = recorder.getSpans("t1");
    assert.equal(spans.length, 1);
    assert.equal(spans[0]?.durationMs, 45);

    const hist = new LatencyHistogram();
    for (const v of [10, 20, 30, 40, 50]) hist.record(v);
    const sum = hist.summary();
    assert.equal(sum.count, 5);
    assert.equal(sum.p50, 30);

    assert.equal(redactPii("email user@example.com").includes("user@example.com"), false);
    const logger = new StructuredLogger();
    logger.log("info", "contact user@example.com");
    assert.equal(logger.getEntries("info")[0]?.message.includes("user@example.com"), false);
  });

  it("enforces RBAC, rate limits, sanitization, and CSP headers", () => {
    assert.equal(evaluateAccessPolicy({ role: "owner", resource: "audit", action: "read" }), true);
    assert.equal(evaluateAccessPolicy({ role: "viewer", resource: "audit", action: "read" }), false);
    assert.equal(
      evaluateAccessPolicy({ role: "guest", resource: "schedule", action: "read", isPublic: true }),
      true,
    );
    assert.equal(
      evaluateAccessPolicy({ role: "guest", resource: "schedule", action: "write", isPublic: true }),
      false,
    );

    const bucket = new TokenBucketRateLimiter(2, 1);
    assert.equal(bucket.allow("u1", 1, 0), true);
    assert.equal(bucket.allow("u1", 1, 0), true);
    assert.equal(bucket.allow("u1", 1, 0), false);
    assert.equal(bucket.allow("u1", 1, 1000), true);

    const win = new SlidingWindowLimiter(2, 1000);
    assert.equal(win.allow("u1", 0), true);
    assert.equal(win.allow("u1", 100), true);
    assert.equal(win.allow("u1", 200), false);
    assert.equal(win.allow("u1", 1100), true);

    const clean = sanitizeHtmlSnippet("<p>ok</p><script>alert(1)</script>");
    assert.equal(clean.includes("<script"), false);
    const csp = buildCspHeader();
    assert.ok(csp.includes("default-src 'self'"));
  });
});

describe("notebooks, simulation & visualization", () => {
  it("parses notes, builds backlinks, and renders Cornell HTML", () => {
    const n1 = parseStudyNote("n1", "# Graphs\nSee [[Trees]] and #cs {{c1::BFS}}");
    const n2 = parseStudyNote("n2", "# Trees\nRooted acyclic [[Graphs]]");
    assert.equal(n1.clozeCards.length, 1);
    assert.deepEqual(n1.tags, ["cs"]);
    const backlinks = buildBacklinkIndex([n1, n2]);
    assert.ok(backlinks.get("Trees")?.includes("n1") || backlinks.get("trees")?.includes("n1"));

    const html = renderCornellNoteHtml("Graphs", ["BFS"], ["Level order traversal"], "Shortest paths");
    assert.ok(html.includes("Graphs"));
    assert.ok(html.includes("Shortest paths"));
  });

  it("simulates task queues and generates Latin hypercube samples", () => {
    const report = simulateTaskQueue(
      [
        { id: "j1", arrivalMinute: 0, serviceMinutes: 20 },
        { id: "j2", arrivalMinute: 5, serviceMinutes: 20 },
      ],
      1,
    );
    assert.equal(report.completedJobs, 2);
    assert.ok(report.maxWaitMinutes >= 15);

    const lhs = latinHypercubeSample(8, 3, 42);
    assert.equal(lhs.length, 8);
    assert.equal(lhs[0]?.length, 3);
  });

  it("renders sparkline, box plot, and sankey SVGs", () => {
    const spark = renderSparklineSvg([10, 25, 18, 32]);
    assert.ok(spark.includes("<svg"));
    const box = renderBoxPlotSvg([
      { label: "Week 1", values: [10, 20, 30, 45, 60] },
    ]);
    assert.ok(box.includes("Week 1"));
    const sankey = renderSankeySvg([
      { source: "Plan", target: "Done", value: 80 },
      { source: "Plan", target: "Deferred", value: 20 },
    ]);
    assert.ok(sankey.includes("Plan"));
    assert.ok(sankey.includes("Done"));
  });
});
