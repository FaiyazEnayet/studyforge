import test from "node:test";
import assert from "node:assert/strict";

import {
  parseExpression,
  evaluateExpression,
  differentiateExpression,
  simplifyExpression,
  formatExpressionLatex,
  evalPolynomial,
  addPolynomials,
  multiplyPolynomials,
  derivativePolynomial,
  integratePolynomial,
  solveQuadraticRoots,
  findRootNewton,
  DIM_LENGTH,
  DIM_TIME,
  DIM_VELOCITY,
  DIM_MASS,
  DIM_ACCELERATION,
  DIM_FORCE,
  addQuantities,
  divideQuantities,
  multiplyQuantities,
  dimensionsEqual,
  formatDimension,
  findCampusShortestRoute,
  rankStudySpots,
  matchTransitDepartures,
  moveKanbanCard,
  computeAverageCycleTimeDays,
  auditRaciMatrix,
  aggregateRetrospective,
  forecastSprintVelocity,
  analyzeReadability,
  countSyllables,
  auditStyle,
  scoreOutlineCoherence,
  checkCitationDensity,
  planWordCountPacing,
  analyzeResumeBullet,
  auditResumeBullets,
  ApplicationPipeline,
  StarStoryBank,
  compareCompensationOffers,
  parseSrt,
  serializeSrt,
  parseWebVtt,
  serializeWebVtt,
  alignTextToTimestamps,
  segmentTranscriptChapters,
  extractTranscriptKeywords,
  estimatePlaybackTime,
  WhiteboardScene,
  snapCoordToGrid,
  findAlignmentGuides,
  applyForceDirectedLayout,
  exportSceneToSvg,
  CommandStack,
  createAddNodeCommand,
  createMoveNodeCommand,
} from "../src/index.js";

test("math_symbolic: expression AST parse, differentiate, simplify, evaluate, LaTeX", () => {
  const ast = parseExpression("3 * x^2 + 2 * x + 1");
  assert.equal(evaluateExpression(ast, { x: 2 }), 17);

  const deriv = simplifyExpression(differentiateExpression(ast, "x"));
  assert.equal(evaluateExpression(deriv, { x: 2 }), 14);
  const latex = formatExpressionLatex(ast);
  assert.ok(latex.includes("x"));
});

test("math_symbolic: polynomials and root finding", () => {
  assert.equal(evalPolynomial([1, 2, 3], 2), 17);
  assert.deepEqual(addPolynomials([1, 2], [3, 4, 5]), [4, 6, 5]);
  assert.deepEqual(multiplyPolynomials([1, 1], [1, -1]), [1, 0, -1]);
  assert.deepEqual(derivativePolynomial([5, 3, 2]), [3, 4]);
  assert.deepEqual(integratePolynomial([3, 4], 1), [1, 3, 2]);
  const roots = solveQuadraticRoots(2, -3, 1);
  assert.equal(roots.length, 2);
  assert.ok(Math.abs((roots[0] ?? 0) - 1) < 1e-9);
  assert.ok(Math.abs((roots[1] ?? 0) - 2) < 1e-9);

  const sqrt2 = findRootNewton([-2, 0, 1], 1.5);
  assert.ok(sqrt2.converged && Math.abs(sqrt2.root - Math.SQRT2) < 1e-7);
});

test("math_symbolic: physical unit dimensions", () => {
  const dist = { value: 100, dim: DIM_LENGTH };
  const time = { value: 10, dim: DIM_TIME };
  const vel = divideQuantities(dist, time);
  assert.equal(vel.value, 10);
  assert.ok(dimensionsEqual(vel.dim, DIM_VELOCITY));

  const sum = addQuantities(dist, { value: 50, dim: DIM_LENGTH });
  assert.equal(sum.value, 150);
  assert.throws(() => addQuantities(dist, time));

  const force = multiplyQuantities({ value: 5, dim: DIM_MASS }, { value: 2, dim: DIM_ACCELERATION });
  assert.ok(dimensionsEqual(force.dim, DIM_FORCE));
  assert.ok(formatDimension(force.dim).includes("kg"));
});

test("spatial_study: shortest campus route, study spots, and transit matcher", () => {
  const nodes = [
    { id: "lib", name: "Library", x: 0, y: 0 },
    { id: "hall", name: "Lecture Hall", x: 100, y: 0 },
    { id: "cafe", name: "Cafe", x: 50, y: 50 },
  ];
  const edges = [
    { from: "lib", to: "hall", walkMinutes: 6, stairs: true },
    { from: "lib", to: "cafe", walkMinutes: 4 },
    { from: "cafe", to: "hall", walkMinutes: 4 },
  ];
  const route = findCampusShortestRoute(nodes, edges, "lib", "hall", { stepFreeOnly: false });
  assert.equal(route.reachable, true);
  assert.equal(route.totalMinutes, 6);

  const stepFree = findCampusShortestRoute(nodes, edges, "lib", "hall", { stepFreeOnly: true });
  assert.equal(stepFree.reachable, true);
  assert.equal(stepFree.totalMinutes, 8);
  assert.deepEqual(stepFree.path, ["lib", "cafe", "hall"]);

  const ranked = rankStudySpots(
    [
      {
        id: "s1",
        name: "Quiet Stacks",
        building: "Library",
        noiseLevel: "silent",
        hasOutlets: true,
        wifiScore: 5,
        seatsAvailable: 12,
        walkMinutes: 4,
        openUntilMinute: 1320,
      },
      {
        id: "s2",
        name: "Student Union",
        building: "Union",
        noiseLevel: "lively",
        hasOutlets: false,
        wifiScore: 3,
        seatsAvailable: 4,
        walkMinutes: 10,
        openUntilMinute: 1200,
      },
    ],
    { desiredNoise: "silent", requireOutlets: true, minSeats: 2, maxWalkMinutes: 15 },
  );
  assert.equal(ranked.length, 1);
  assert.equal(ranked[0]?.spot.id, "s1");

  const departures = matchTransitDepartures(
    [
      { line: "Blue", departureMinute: 500, arrivalMinute: 515, stopName: "North" },
      { line: "Red", departureMinute: 510, arrivalMinute: 522, stopName: "North" },
      { line: "Green", departureMinute: 530, arrivalMinute: 545, stopName: "North" },
    ],
    498,
    525,
    3,
  );
  assert.equal(departures.length, 1);
  assert.equal(departures[0]?.line, "Red");
});

test("project_mgmt: kanban WIP, cycle time, RACI, retro, velocity", () => {
  const config = { wipLimits: { in_progress: 1 } };
  let board: Array<{ id: string; title: string; column: "backlog" | "todo" | "in_progress" | "review" | "done" }> = [
    { id: "c1", title: "Task 1", column: "todo" },
    { id: "c2", title: "Task 2", column: "todo" },
  ];

  const r1 = moveKanbanCard(board, "c1", "in_progress", config, 1);
  assert.equal(r1.ok, true);
  board = r1.board.map((c) => ({ ...c }));

  const r2 = moveKanbanCard(board, "c2", "in_progress", config, 1);
  assert.equal(r2.ok, false);

  const r3 = moveKanbanCard(board, "c1", "done", config, 4);
  assert.equal(r3.ok, true);
  assert.equal(computeAverageCycleTimeDays(r3.board), 3);

  const raciIssues = auditRaciMatrix([
    { taskId: "t1", taskTitle: "Good", roles: { alice: "A", bob: "R" } },
    { taskId: "t2", taskTitle: "Missing A", roles: { alice: "C", bob: "I" } },
  ]);
  assert.equal(raciIssues.length, 2);

  const retro = aggregateRetrospective([
    { id: "a1", category: "action", theme: "CI", text: "Speed up tests", votes: 5 },
    { id: "w1", category: "went_well", theme: "ci", text: "Zero flakes", votes: 2 },
  ]);
  assert.equal(retro.totalVotes, 7);
  assert.equal(retro.themeCounts.get("ci"), 2);
  assert.equal(retro.topActions[0]?.id, "a1");

  const forecast = forecastSprintVelocity(
    [
      { dayIndex: 0, remainingPoints: 20, completedPoints: 0 },
      { dayIndex: 3, remainingPoints: 8, completedPoints: 12 },
    ],
    7,
  );
  assert.equal(forecast.averageDailyVelocity, 3);
  assert.equal(forecast.onScheduleForDeadline, true);
});

test("writing_coach: readability, style audit, coherence, citations, pacing", () => {
  assert.ok(countSyllables("algorithm") >= 3);
  const stats = analyzeReadability(
    "Short sentences stay clear. Good writers remove clutter in order to communicate quickly.",
  );
  assert.ok(stats.wordCount > 10);
  assert.ok(stats.fleschReadingEase > 0);

  const audit = auditStyle(
    "The report was written by the team in order to show results. Perhaps studies show improvement.",
  );
  assert.ok(audit.passiveSentenceCount >= 1);
  assert.ok(audit.fillerCount >= 1);
  assert.ok(audit.hedgeCount >= 1);

  const coherence = scoreOutlineCoherence(
    "Distributed caching reduces database latency during traffic spikes",
    [
      { id: "s1", heading: "Caching Architecture", body: "Distributed caching shields the primary database." },
      { id: "s2", heading: "Latency Results", body: "Database latency drops during heavy traffic spikes." },
    ],
  );
  assert.ok(coherence.thesisCoverage > 0.7);

  const cites = checkCitationDensity(
    "Evidence shows a 20% gain in retention [1].\n\nStudies demonstrate faster recall with no source listed here.",
  );
  assert.equal(cites.citationCount, 1);
  assert.equal(cites.uncitedClaimParagraphs.length, 1);

  const pacing = planWordCountPacing(2000, 500, 6, 1);
  assert.equal(pacing.remainingWords, 1500);
  assert.equal(pacing.schedule.length, 5);
  assert.equal(pacing.schedule[4]?.cumulativeWords, 2000);
});

test("career_prep: resume analyzer, pipeline, STAR bank, offer comparison", () => {
  const strong = analyzeResumeBullet(
    "Engineered a caching layer serving 50,000 requests/s, reducing p99 latency by 42%.",
  );
  assert.equal(strong.startsWithStrongVerb, true);
  assert.equal(strong.hasMetric, true);
  assert.ok(strong.score >= 85);

  const summary = auditResumeBullets([
    "Built an automated test runner saving 10 hours per week across 12 engineers.",
    "Helped with meetings.",
  ]);
  assert.equal(summary.bulletCount, 2);
  assert.ok(summary.quantifiedRatio === 0.5);

  const pipeline = new ApplicationPipeline();
  pipeline.addApplication({
    id: "app1",
    company: "Acme",
    role: "SWE Intern",
    stage: "applied",
    location: "NYC",
    appliedDate: "2026-10-01",
  });
  pipeline.transitionStage("app1", "phone_screen", "2026-10-05");
  pipeline.transitionStage("app1", "technical", "2026-10-12");
  const s1 = pipeline.scheduleInterview({
    id: "i1",
    applicationId: "app1",
    roundName: "Tech Screen",
    dayIso: "2026-10-12",
    startMinute: 600,
    endMinute: 660,
  });
  assert.equal(s1.scheduled, true);
  const s2 = pipeline.scheduleInterview({
    id: "i2",
    applicationId: "app1",
    roundName: "Overlap",
    dayIso: "2026-10-12",
    startMinute: 650,
    endMinute: 700,
  });
  assert.equal(s2.scheduled, false);
  const metrics = pipeline.computeMetrics();
  assert.equal(metrics.responseRate, 1);

  const bank = new StarStoryBank();
  bank.add({
    id: "st1",
    title: "Database Migration",
    situation: "Legacy schema blocked weekly feature launches for three teams.",
    task: "Migrate 10M rows without downtime during peak traffic.",
    action: "Implemented dual-write backfill with automated shadow comparison checks.",
    result: "Cutover completed cleanly with zero dropped records.",
    tags: ["systems", "leadership"],
    impactMetric: "0s downtime",
  });
  assert.equal(bank.searchByTags(["systems"]).length, 1);
  assert.equal(bank.auditCompleteness("st1").complete, true);

  const ranked = compareCompensationOffers([
    {
      id: "o1",
      company: "HighCOLA",
      baseSalary: 140000,
      annualBonusTarget: 10000,
      equityTotalValue: 80000,
      equityVestYears: 4,
      signOnBonus: 10000,
      costOfLivingIndex: 140,
    },
    {
      id: "o2",
      company: "LowCOLA",
      baseSalary: 120000,
      annualBonusTarget: 10000,
      equityTotalValue: 40000,
      equityVestYears: 4,
      signOnBonus: 5000,
      costOfLivingIndex: 100,
    },
  ]);
  assert.equal(ranked[0]?.id, "o2");
});

test("audio_notes: SRT/WebVTT roundtrip, alignment, chapters, keywords, playback", () => {
  const cues = [
    { index: 1, startMs: 0, endMs: 4000, text: "Binary search reduces complexity.", speaker: "Prof" },
    { index: 2, startMs: 4500, endMs: 9000, text: "Binary search requires sorted input.", speaker: "Prof" },
    { index: 3, startMs: 18000, endMs: 22000, text: "Hash tables offer constant lookup.", speaker: "Prof" },
  ];
  const srt = serializeSrt(cues);
  assert.equal(parseSrt(srt).length, 3);

  const vtt = serializeWebVtt(cues);
  const parsedVtt = parseWebVtt(vtt);
  assert.equal(parsedVtt.length, 3);
  assert.equal(parsedVtt[0]?.speaker, "Prof");

  const aligned = alignTextToTimestamps(["Intro sentence here", "Second longer explanation line"], 10000);
  assert.equal(aligned.length, 2);
  assert.equal(aligned[1]?.endMs, 10000);

  const chapters = segmentTranscriptChapters(cues, 5000, 2);
  assert.equal(chapters.length, 2);

  const kws = extractTranscriptKeywords("binary search binary search hash tables", 3);
  assert.equal(kws[0]?.term, "binary");

  const est = estimatePlaybackTime(60, 1.5, 0.1);
  assert.equal(est.timeSavedMinutes, 20);
  assert.equal(est.effectiveDurationMinutes, 46);
});

test("whiteboard: scene graph, guides, layout, SVG export, and undo/redo commands", () => {
  const scene = new WhiteboardScene();
  const stack = new CommandStack();
  stack.execute(
    createAddNodeCommand(scene, {
      id: "n1",
      kind: "rect",
      x: 10,
      y: 20,
      width: 120,
      height: 60,
      label: "Start",
      fill: "#dbeafe",
      stroke: "#2563eb",
      zIndex: 1,
    }),
  );
  stack.execute(
    createAddNodeCommand(scene, {
      id: "n2",
      kind: "ellipse",
      x: 12,
      y: 120,
      width: 120,
      height: 60,
      label: "Next",
      fill: "#dcfce7",
      stroke: "#16a34a",
      zIndex: 2,
    }),
  );
  scene.addEdge({ id: "e1", fromId: "n1", toId: "n2", directed: true, label: "flow" });

  assert.equal(snapCoordToGrid(23, 10), 20);
  const guides = findAlignmentGuides(scene.getNode("n2")!, scene.listNodes(), 4);
  assert.ok(guides.some((g) => g.axis === "x"));

  stack.execute(createMoveNodeCommand(scene, "n1", 50, 40));
  assert.equal(scene.getNode("n1")?.x, 50);
  assert.equal(stack.undo(), "move-node:n1");
  assert.equal(scene.getNode("n1")?.x, 10);
  assert.equal(stack.redo(), "move-node:n1");
  assert.equal(scene.getNode("n1")?.x, 50);

  applyForceDirectedLayout(scene, { iterations: 10 });
  const svg = exportSceneToSvg(scene);
  assert.ok(svg.startsWith("<svg"));
  assert.ok(svg.includes("Start"));
  assert.ok(svg.includes("wb-arrow"));
});
