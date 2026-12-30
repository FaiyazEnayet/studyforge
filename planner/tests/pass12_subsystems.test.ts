import test from "node:test";
import assert from "node:assert/strict";

import {
  parseChemicalFormula,
  computeMolarMass,
  verifyBalancedEquation,
  computeLimitingReagent,
  computeEmpiricalFormula,
  solveIdealGas,
  vanDerWaalsPressure,
  computeThermalEquilibriumTemp,
  computeCarnotEfficiency,
  computeIsothermalWorkJ,
  solveProjectileMotion,
  solveKinematics1D,
  equivalentParallelResistance,
  analyzeVoltageDivider,
  solveKirchhoffTwoLoop,
  analyzeRcTransient,
  computeMonthlyLoanPayment,
  buildAmortizationSchedule,
  simulateIncomeDrivenRepayment,
  summarizeTuitionFunding,
  forecastCompoundSavings,
  summarizeSemesterCashflow,
  estimateTwoSampleMeanSize,
  estimateTwoProportionSize,
  generateRandomizedBlockDesign,
  generateFullFactorialDesign,
  analyzeLikertSurvey,
  summarizePrismaFlow,
  evalRelationalAlgebra,
  formatRelationAscii,
  executeSqlSubset,
  parseSqlSubset,
  explainSqlPlan,
  computeAttributeClosure,
  findCandidateKeys,
  checkBcnfViolations,
  decomposeBcnf,
  BPlusTree,
  traceInsertionSort,
  traceQuickSort,
  traceMergeSort,
  traceHeapSort,
  traceBfs,
  traceDfs,
  traceDijkstra,
  traceLcsTable,
  traceKnapsack01,
  traceEditDistanceTable,
  AvlTree,
  simulateDfa,
  nfaToDfa,
  minimizeDfa,
  matchRegexThompson,
  computeFirstSets,
  computeFollowSets,
  cykParse,
  noteToMidi,
  midiToNote,
  midiToFrequencyHz,
  identifyInterval,
  buildScale,
  buildChord,
  getKeySignature,
  buildRhythmGrid,
  generateIntervalQuiz,
  transposePitchClass,
} from "../src/index.js";

test("chemistry_physics: stoichiometry, thermodynamics, kinematics, and circuits", () => {
  assert.deepEqual(parseChemicalFormula("Ca(OH)2"), { Ca: 1, O: 2, H: 2 });
  assert.ok(Math.abs(computeMolarMass("H2O") - 18.015) < 0.01);

  const balanced = verifyBalancedEquation(
    [
      { formula: "H2", coefficient: 2 },
      { formula: "O2", coefficient: 1 },
    ],
    [{ formula: "H2O", coefficient: 2 }],
  );
  assert.equal(balanced.balanced, true);

  const limiting = computeLimitingReagent(
    [
      { formula: "H2", coefficient: 2, availableGrams: 4 },
      { formula: "O2", coefficient: 1, availableGrams: 64 },
    ],
    [{ formula: "H2O", coefficient: 2 }],
  );
  assert.equal(limiting.limitingFormula, "H2");
  assert.ok((limiting.theoreticalYields[0]?.grams ?? 0) > 35);

  assert.deepEqual(computeEmpiricalFormula({ C: 40, H: 6.7, O: 53.3 }), { C: 1, H: 2, O: 1 });

  const gas = solveIdealGas({ volumeLiters: 22.414, moles: 1, temperatureK: 273.15 });
  assert.ok(Math.abs(gas.pressureAtm - 1) < 0.01);
  assert.ok(vanDerWaalsPressure(1, 22.4, 273.15, 1.36, 0.0318) > 0);
  assert.equal(
    computeThermalEquilibriumTemp([
      { massGrams: 100, specificHeatJPerGC: 4.184, initialTempC: 20 },
      { massGrams: 100, specificHeatJPerGC: 4.184, initialTempC: 60 },
    ]),
    40,
  );
  assert.equal(computeCarnotEfficiency(300, 600), 0.5);
  assert.ok(computeIsothermalWorkJ(1, 300, 1, 2) > 1700);

  const proj = solveProjectileMotion({ initialSpeed: 20, launchAngleDeg: 45 });
  assert.ok(proj.horizontalRange > 40);
  assert.ok(proj.maxHeight > 10);
  assert.equal(solveKinematics1D({ initialVelocity: 0, acceleration: 2, time: 5 }).displacement, 25);

  assert.equal(equivalentParallelResistance([10, 10]), 5);
  assert.equal(analyzeVoltageDivider(10, 100, 100).vout, 5);
  const kvl = solveKirchhoffTwoLoop(10, 0, 10, 10, 10);
  assert.ok(kvl.i1Amps > 0);
  const rc = analyzeRcTransient({
    sourceVoltage: 5,
    resistanceOhm: 1000,
    capacitanceFarad: 0.001,
    timeSeconds: 1,
    mode: "charge",
  });
  assert.ok(Math.abs(rc.capacitorVoltage - 5 * (1 - Math.exp(-1))) < 0.01);
});

test("finance_student: loans, IDR, scholarships, compound savings, and cashflow", () => {
  const pmt = computeMonthlyLoanPayment(10000, 0.06, 120);
  assert.ok(Math.abs(pmt - 111.02) < 0.05);

  const std = buildAmortizationSchedule(10000, 0.06, 120, 0);
  const extra = buildAmortizationSchedule(10000, 0.06, 120, 50);
  assert.ok(extra.monthsToPayoff < std.monthsToPayoff);
  assert.ok(extra.totalInterestPaid < std.totalInterestPaid);

  const idr = simulateIncomeDrivenRepayment({
    principal: 40000,
    annualRate: 0.05,
    startingIncome: 45000,
    annualIncomeGrowth: 0.03,
    povertyGuideline: 15000,
    discretionaryPercent: 0.1,
    forgivenessYears: 20,
  });
  assert.ok(idr.totalPaid > 0);
  assert.ok(idr.yearlySnapshots.length > 0 && idr.yearlySnapshots.length <= 20);
  assert.equal(idr.paidOffEarly, true);

  const tuition = summarizeTuitionFunding(
    20000,
    [
      {
        id: "s1",
        name: "Merit",
        amount: 5000,
        renewable: true,
        deadlineIso: "2026-01-01",
        status: "awarded",
      },
      {
        id: "s2",
        name: "STEM",
        amount: 2500,
        renewable: false,
        deadlineIso: "2027-02-01",
        status: "researching",
        gpaRequirement: 3.5,
      },
    ],
    3.8,
    "2026-12-01",
  );
  assert.equal(tuition.netOutOfPocket, 15000);
  assert.equal(tuition.upcomingDeadlines.length, 1);

  const savings = forecastCompoundSavings({
    initialPrincipal: 1000,
    monthlyContribution: 200,
    annualReturnRate: 0.07,
    years: 5,
  });
  assert.equal(savings.length, 5);
  assert.ok((savings[4]?.nominalBalance ?? 0) > (savings[4]?.totalContributed ?? 0));

  const cf = summarizeSemesterCashflow(2000, [
    { id: "c1", dateIso: "2026-09-01", category: "stipend", description: "TA", amount: 3000 },
    { id: "c2", dateIso: "2026-09-02", category: "rent", description: "Dorm", amount: -1600 },
  ]);
  assert.equal(cf.endingBalance, 3400);
  assert.equal(cf.monthlyBurnRate, 400);
});

test("research_methods: power, factorial design, Likert alpha, and PRISMA flow", () => {
  const meanSize = estimateTwoSampleMeanSize(0.5, 0.8, 0.05);
  assert.ok(meanSize.perGroup >= 60 && meanSize.perGroup <= 68);
  const propSize = estimateTwoProportionSize(0.5, 0.65, 0.8, 0.05);
  assert.ok(propSize.perGroup > 100);

  const rbd = generateRandomizedBlockDesign(["A", "B", "C"], 4, 7);
  assert.equal(rbd.length, 12);

  const fac = generateFullFactorialDesign({ lr: ["1e-3", "1e-4"], bs: ["32", "64"] }, 2, true, 9);
  assert.equal(fac.length, 8);

  const survey = analyzeLikertSurvey(
    [
      { id: "q1", text: "Helpful" },
      { id: "q2", text: "Clear" },
      { id: "q3", text: "Confusing", reverseScored: true },
    ],
    [
      [5, 5, 1],
      [4, 4, 2],
      [2, 2, 4],
      [1, 1, 5],
      [5, 4, 1],
    ],
  );
  assert.ok(survey.cronbachAlpha > 0.9);
  assert.equal(survey.reliabilityLabel, "excellent");

  const prisma = summarizePrismaFlow([
    { id: "p1", title: "A", source: "IEEE", stage: "included" },
    { id: "p2", title: "B", source: "ACM", stage: "deduplicated" },
    { id: "p3", title: "C", source: "arXiv", stage: "excluded", exclusionReason: "Full-text mismatch" },
    { id: "p4", title: "D", source: "arXiv", stage: "excluded", exclusionReason: "Off topic" },
  ]);
  assert.equal(prisma.identified, 4);
  assert.equal(prisma.duplicatesRemoved, 1);
  assert.equal(prisma.included, 1);
});

test("database_edu: relational algebra, SQL subset, normalization, and B+-tree", () => {
  const catalog = {
    students: {
      name: "students",
      columns: ["id", "name", "dept"],
      rows: [
        { id: 1, name: "Ali", dept: "CS" },
        { id: 2, name: "Bo", dept: "Math" },
        { id: 3, name: "Cy", dept: "CS" },
      ],
    },
    grades: {
      name: "grades",
      columns: ["id", "score"],
      rows: [
        { id: 1, score: 95 },
        { id: 2, score: 88 },
        { id: 3, score: 91 },
      ],
    },
  };

  const ra = evalRelationalAlgebra(
    {
      kind: "project",
      columns: ["name", "score"],
      input: {
        kind: "select",
        predicate: (r) => r.dept === "CS",
        input: {
          kind: "natural_join",
          left: { kind: "scan", table: "students" },
          right: { kind: "scan", table: "grades" },
        },
      },
    },
    catalog,
  );
  assert.equal(ra.rows.length, 2);
  assert.ok(formatRelationAscii(ra).includes("Ali"));

  const sql = "SELECT name, score FROM students JOIN grades ON students.id = grades.id WHERE score >= 90 ORDER BY score DESC LIMIT 2";
  const plan = explainSqlPlan(parseSqlSubset(sql));
  assert.ok(plan.some((s) => s.startsWith("INNER JOIN")));
  const res = executeSqlSubset(sql, catalog);
  assert.equal(res.rows.length, 2);
  assert.equal(res.rows[0]?.name, "Ali");

  const fds = [
    { lhs: ["A"], rhs: ["B"] },
    { lhs: ["B"], rhs: ["C"] },
  ];
  assert.deepEqual(Array.from(computeAttributeClosure(["A"], fds)).sort(), ["A", "B", "C"]);
  assert.deepEqual(findCandidateKeys(["A", "B", "C"], fds), [["A"]]);
  assert.equal(checkBcnfViolations(["A", "B", "C"], fds).length, 1);
  assert.equal(decomposeBcnf(["A", "B", "C"], fds).length, 2);

  const tree = new BPlusTree(3);
  for (const k of [10, 20, 5, 6, 12, 30, 7, 17]) {
    tree.insert(k, `v${k}`);
  }
  assert.equal(tree.search(12), "v12");
  assert.equal(tree.rangeScan(6, 17).length, 5);
  assert.ok(tree.height() >= 2);
  assert.ok(tree.toAscii().includes("I["));
});

test("algorithms_viz: sorting traces, graph search, DP tables, and AVL rotations", () => {
  const sample = [9, 3, 7, 1, 5, 2, 8];
  const expected = [1, 2, 3, 5, 7, 8, 9];
  assert.deepEqual(traceInsertionSort(sample).sorted, expected);
  assert.deepEqual(traceQuickSort(sample).sorted, expected);
  assert.deepEqual(traceMergeSort(sample).sorted, expected);
  assert.deepEqual(traceHeapSort(sample).sorted, expected);

  const adj = { A: ["B", "C"], B: ["D"], C: ["D"], D: [] };
  assert.equal(traceBfs(adj, "A", "D").totalCost, 2);
  assert.equal(traceDfs(adj, "A", "D").path.at(-1), "D");

  const wAdj = {
    A: [{ to: "B", weight: 2 }, { to: "C", weight: 5 }],
    B: [{ to: "C", weight: 1 }, { to: "D", weight: 6 }],
    C: [{ to: "D", weight: 2 }],
    D: [],
  };
  const dRes = traceDijkstra(wAdj, "A", "D");
  assert.equal(dRes.totalCost, 5);
  assert.deepEqual(dRes.path, ["A", "B", "C", "D"]);

  assert.equal(traceLcsTable("ABCBDAB", "BDCABA").length, 4);
  const ks = traceKnapsack01(
    [
      { id: "i1", weight: 2, value: 3 },
      { id: "i2", weight: 3, value: 4 },
      { id: "i3", weight: 4, value: 5 },
    ],
    5,
  );
  assert.equal(ks.maxValue, 7);
  assert.equal(traceEditDistanceTable("kitten", "sitting").distance, 3);

  const avl = new AvlTree();
  for (const k of [10, 20, 30, 40, 50, 25]) avl.insert(k);
  assert.deepEqual(avl.inOrder(), [10, 20, 25, 30, 40, 50]);
  assert.ok(avl.height() <= 3);
  assert.ok(avl.rotations.length >= 2);
  assert.ok(avl.toAscii().includes("root:"));
});

test("automata: DFA/NFA, minimization, Thompson regex, FIRST/FOLLOW, and CYK", () => {
  const evenZeros = {
    states: ["q0", "q1"],
    alphabet: ["0", "1"],
    startState: "q0",
    acceptStates: ["q0"],
    transitions: {
      q0: { "0": "q1", "1": "q0" },
      q1: { "0": "q0", "1": "q1" },
    },
  };
  assert.equal(simulateDfa(evenZeros, "1001").accepted, true);
  assert.equal(simulateDfa(evenZeros, "101").accepted, false);

  const endsWithAb = nfaToDfa({
    states: ["s0", "s1", "s2"],
    alphabet: ["a", "b"],
    startState: "s0",
    acceptStates: ["s2"],
    transitions: {
      s0: { a: ["s0", "s1"], b: ["s0"] },
      s1: { b: ["s2"] },
    },
  });
  assert.equal(simulateDfa(endsWithAb, "aab").accepted, true);
  assert.equal(simulateDfa(endsWithAb, "aba").accepted, false);

  const min = minimizeDfa({
    states: ["a", "b", "c"],
    alphabet: ["0"],
    startState: "a",
    acceptStates: ["b", "c"],
    transitions: {
      a: { "0": "b" },
      b: { "0": "c" },
      c: { "0": "b" },
    },
  });
  assert.equal(min.states.length, 2);

  assert.equal(matchRegexThompson("(a|b)*abb", "aabb"), true);
  assert.equal(matchRegexThompson("(a|b)*abb", "abab"), false);
  assert.equal(matchRegexThompson("ab+c?", "abbb"), true);

  const cfg = {
    startSymbol: "S",
    nonTerminals: ["S", "A", "B"],
    terminals: ["a", "b"],
    rules: [
      { lhs: "S", rhs: ["A", "B"] },
      { lhs: "A", rhs: ["a"] },
      { lhs: "B", rhs: ["b"] },
      { lhs: "B", rhs: ["B", "B"] },
    ],
  };
  const first = computeFirstSets(cfg);
  const follow = computeFollowSets(cfg);
  assert.ok(first.get("S")?.has("a"));
  assert.ok(follow.get("A")?.has("b"));
  assert.equal(cykParse(cfg, ["a", "b", "b"]), true);
  assert.equal(cykParse(cfg, ["b", "a"]), false);
});

test("music_theory: MIDI, intervals, scales, chords, circle of fifths, rhythm, and quiz", () => {
  assert.equal(noteToMidi("A4"), 69);
  assert.equal(midiToNote(60), "C4");
  assert.equal(midiToFrequencyHz(69), 440);
  assert.equal(identifyInterval("C4", "G4").label, "P5");
  assert.deepEqual(buildScale("C", "major"), ["C", "D", "E", "F", "G", "A", "B"]);
  assert.deepEqual(buildChord("C", "maj7"), ["C", "E", "G", "B"]);
  assert.equal(getKeySignature("D")?.accidentals, 2);
  assert.equal(transposePitchClass("G", 5), "C");

  const grid = buildRhythmGrid({ bpm: 120, beatsPerBar: 4, bars: 2, subdivisionsPerBeat: 2 });
  assert.equal(grid.length, 16);
  assert.equal(grid[0]?.accent, "downbeat");

  const quiz = generateIntervalQuiz(5, 42);
  assert.equal(quiz.length, 5);
  assert.ok(quiz.every((q) => q.choices.includes(q.answerLabel)));
});
