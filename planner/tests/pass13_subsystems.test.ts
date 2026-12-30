import test from "node:test";
import assert from "node:assert/strict";

import {
  scheduleFcfs,
  scheduleSjf,
  scheduleSrtf,
  scheduleRoundRobin,
  scheduleMlfq,
  simulatePageReplacement,
  checkBankersSafety,
  BuddyAllocator,
  analyzeCidr,
  allocateVlsmSubnets,
  runBellmanFord,
  simulateTcpReno,
  simulateTcpCubic,
  computeCrcRemainder,
  encodeHamming74,
  decodeHamming74,
  parseMiniProgram,
  lowerToTac,
  foldConstantsTac,
  eliminateDeadCodeTac,
  executeTac,
  needlemanWunsch,
  smithWaterman,
  computeGcContent,
  kmerSpectrum,
  translateDna,
  findForwardOrfs,
  runUpgma,
  solveLinearMarket,
  analyzeSpecificTax,
  solveNash2x2,
  simulateSolowGrowth,
  buildTruthTable,
  toCnfClauses,
  formatPropFormula,
  solveDpll,
  verifyNaturalDeductionProof,
  modPow,
  extendedGcd,
  solveCrt,
  generateRsaKeysFromPrimes,
  rsaEncrypt,
  rsaDecrypt,
  diffieHellmanExchange,
  caesarCipher,
  vigenereCipher,
  indexOfCoincidence,
  breakCaesarByFrequency,
} from "../src/index.js";

test("os_edu: CPU scheduling, page replacement, Banker's, and Buddy allocator", () => {
  const procs = [
    { id: "P1", arrivalTime: 0, burstTime: 6 },
    { id: "P2", arrivalTime: 1, burstTime: 2 },
    { id: "P3", arrivalTime: 2, burstTime: 4 },
  ];
  const fcfs = scheduleFcfs(procs);
  const sjf = scheduleSjf(procs);
  const srtf = scheduleSrtf(procs);
  const rr = scheduleRoundRobin(procs, 2);
  const mlfq = scheduleMlfq(procs, [2, 4]);

  assert.equal(fcfs.cpuUtilization, 1);
  assert.ok(srtf.avgWaitingTime <= sjf.avgWaitingTime);
  assert.ok(rr.gantt.length >= procs.length);
  assert.ok(mlfq.gantt.length >= procs.length);

  const refs = [7, 0, 1, 2, 0, 3, 0, 4, 2, 3, 0, 3, 2];
  const fifo = simulatePageReplacement(refs, 3, "fifo");
  const lru = simulatePageReplacement(refs, 3, "lru");
  const opt = simulatePageReplacement(refs, 3, "optimal");
  const clk = simulatePageReplacement(refs, 3, "clock");
  assert.ok(opt.faults <= lru.faults && opt.faults <= fifo.faults);
  assert.ok(clk.faults > 0 && clk.hits > 0);

  const safe = checkBankersSafety({
    available: [3, 3, 2],
    max: [
      [7, 5, 3],
      [3, 2, 2],
      [9, 0, 2],
      [2, 2, 2],
      [4, 3, 3],
    ],
    allocation: [
      [0, 1, 0],
      [2, 0, 0],
      [3, 0, 2],
      [2, 1, 1],
      [0, 0, 2],
    ],
  });
  assert.equal(safe.safe, true);
  assert.equal(safe.safeSequence.length, 5);

  const buddy = new BuddyAllocator(1024, 64);
  const a = buddy.allocate(100);
  const b = buddy.allocate(200);
  assert.ok(a && b);
  assert.equal(a.size, 128);
  assert.equal(b.size, 256);
  assert.equal(buddy.free(a.offset), true);
  assert.equal(buddy.free(b.offset), true);
  assert.equal(buddy.freeBytes(), 1024);
});

test("networking_edu: CIDR, VLSM, Bellman-Ford, TCP Reno/Cubic, CRC, Hamming(7,4)", () => {
  const net = analyzeCidr("192.168.10.42/24");
  assert.equal(net.networkAddress, "192.168.10.0");
  assert.equal(net.broadcastAddress, "192.168.10.255");
  assert.equal(net.usableHosts, 254);

  const vlsm = allocateVlsmSubnets("10.0.0.0/24", [
    { name: "LAN", requiredHosts: 50 },
    { name: "Lab", requiredHosts: 20 },
  ]);
  assert.equal(vlsm.length, 2);
  assert.equal(vlsm[0]?.subnet.prefixLength, 26);

  const bf = runBellmanFord(
    ["A", "B", "C"],
    [
      { from: "A", to: "B", cost: 4 },
      { from: "A", to: "C", cost: 2 },
      { from: "C", to: "B", cost: 1 },
    ],
    "A",
  );
  assert.equal(bf.hasNegativeCycle, false);
  assert.equal(bf.distances.B, 3);
  assert.equal(bf.nextHop.B, "C");

  const reno = simulateTcpReno({ rtts: 10, initialCwnd: 1, initialSsthresh: 8, lossRtts: [5] });
  const cubic = simulateTcpCubic({ rtts: 10, initialCwnd: 1, initialSsthresh: 8, lossRtts: [5] });
  assert.equal(reno[4]?.state, "loss");
  assert.equal(cubic[4]?.state, "loss");

  const crc = computeCrcRemainder("11010011101100", "1011");
  assert.equal(crc.length, 3);

  const encoded = encodeHamming74("1011");
  const flipped = encoded.slice(0, 2) + (encoded[2] === "1" ? "0" : "1") + encoded.slice(3);
  const decoded = decodeHamming74(flipped);
  assert.equal(decoded.errorPosition, 3);
  assert.equal(decoded.dataBits4, "1011");
});

test("compilers_edu: lex, parse, TAC lower, constant folding, DCE, and execute", () => {
  const src = "let x = 2 + 3 * 4; let dead = 99 + 1; let y = x - 4; print y;";
  const ast = parseMiniProgram(src);
  const tac = lowerToTac(ast);
  const folded = foldConstantsTac(tac);
  const opt = eliminateDeadCodeTac(folded);
  assert.ok(opt.length < tac.length);
  assert.deepEqual(executeTac(tac).outputs, [10]);
  assert.deepEqual(executeTac(opt).outputs, [10]);
});

test("bioinformatics: Needleman-Wunsch, Smith-Waterman, GC/k-mer, ORF, and UPGMA", () => {
  const nw = needlemanWunsch("GATTACA", "GCATGCU");
  assert.equal(nw.alignedA.length, nw.alignedB.length);
  const sw = smithWaterman("AAACCGGTTT", "TTTCCGGAAA");
  assert.ok(sw.score >= 8);
  assert.equal(computeGcContent("GGCCAA"), 0.6667);
  assert.equal(kmerSpectrum("ATATAT", 2).AT, 3);
  assert.equal(translateDna("ATGGCCATTGTAATGGGCCGCTGAAAGGGTGCCCGATAG").startsWith("MAIVMGR*"), true);
  assert.ok(findForwardOrfs("CCATGGCCAAATAA").length === 1);

  const tree = runUpgma(
    ["A", "B", "C"],
    [
      [0, 2, 6],
      [2, 0, 6],
      [6, 6, 0],
    ],
  );
  assert.equal(tree.members.length, 3);
  assert.equal(tree.height, 3);
});

test("economics_edu: market equilibrium, tax incidence, Nash 2x2, and Solow growth", () => {
  const eq = solveLinearMarket({
    demandIntercept: 100,
    demandSlope: 2,
    supplyIntercept: 0,
    supplySlope: 3,
  });
  assert.equal(eq.equilibriumPrice, 20);
  assert.equal(eq.equilibriumQuantity, 60);

  const tax = analyzeSpecificTax({
    demandIntercept: 100,
    demandSlope: 2,
    supplyIntercept: 0,
    supplySlope: 3,
    unitTax: 5,
  });
  assert.ok(tax.deadweightLoss > 0);
  assert.ok(Math.abs(tax.buyerBurdenShare + tax.sellerBurdenShare - 1) < 1e-4);

  const pd = solveNash2x2(
    [
      [-1, -3],
      [0, -2],
    ],
    [
      [-1, 0],
      [-3, -2],
    ],
  );
  assert.deepEqual(pd.pureEquilibria, [{ row: 1, col: 1 }]);

  const mp = solveNash2x2(
    [
      [1, -1],
      [-1, 1],
    ],
    [
      [-1, 1],
      [1, -1],
    ],
  );
  assert.equal(mp.pureEquilibria.length, 0);
  assert.equal(mp.mixedEquilibrium?.pRow0, 0.5);
  assert.equal(mp.mixedEquilibrium?.qCol0, 0.5);

  const solow = simulateSolowGrowth({
    initialK: 1,
    savingsRate: 0.25,
    depreciationRate: 0.05,
    populationGrowth: 0.02,
    periods: 30,
  });
  assert.ok(solow.steadyStateK > 1);
  assert.equal(solow.path.length, 31);
});

test("logic_sat: truth tables, CNF, DPLL SAT solver, and proof verifier", () => {
  const lem = {
    kind: "or" as const,
    left: { kind: "var" as const, name: "p" },
    right: { kind: "not" as const, operand: { kind: "var" as const, name: "p" } },
  };
  assert.equal(buildTruthTable(lem).isTautology, true);
  assert.ok(formatPropFormula(lem).includes("p"));

  const impl = {
    kind: "implies" as const,
    left: { kind: "var" as const, name: "a" },
    right: { kind: "var" as const, name: "b" },
  };
  assert.deepEqual(toCnfClauses(impl), [["!a", "b"]]);

  const sat = solveDpll([["a", "b"], ["!a", "c"], ["!b"], ["!c"]]);
  assert.equal(sat.satisfiable, false);

  const sat2 = solveDpll([["x", "y"], ["!x", "z"], ["!y"]]);
  assert.equal(sat2.satisfiable, true);
  assert.equal(sat2.assignment?.x, true);
  assert.equal(sat2.assignment?.z, true);

  const proof = verifyNaturalDeductionProof([
    { lineNumber: 1, formula: "p", rule: "premise", citations: [] },
    { lineNumber: 2, formula: "p->q", rule: "premise", citations: [] },
    { lineNumber: 3, formula: "q", rule: "modus_ponens", citations: [1, 2] },
    { lineNumber: 4, formula: "p&q", rule: "and_intro", citations: [1, 3] },
    { lineNumber: 5, formula: "q", rule: "and_elim_r", citations: [4] },
  ]);
  assert.equal(proof.valid, true);
});

test("crypto_edu: modPow, CRT, RSA, Diffie-Hellman, and classical ciphers", () => {
  assert.equal(modPow(2n, 10n, 1000n), 24n);
  assert.equal(extendedGcd(35n, 15n).gcd, 5n);
  assert.equal(
    solveCrt([
      { remainder: 2n, modulus: 3n },
      { remainder: 3n, modulus: 5n },
      { remainder: 2n, modulus: 7n },
    ]),
    23n,
  );

  const keys = generateRsaKeysFromPrimes(61n, 53n);
  const cipher = rsaEncrypt(65n, keys.e, keys.n);
  assert.equal(rsaDecrypt(cipher, keys.d, keys.n), 65n);

  const dh = diffieHellmanExchange(23n, 5n, 6n, 15n);
  assert.equal(dh.secretsMatch, true);

  const plain = "the quick brown fox jumps over the lazy dog and the students study algorithms every evening";
  const c = caesarCipher(plain, 7);
  const broken = breakCaesarByFrequency(c);
  assert.equal(broken.shift, 7);
  assert.ok(indexOfCoincidence(plain) > 0.04);

  const vEnc = vigenereCipher("STUDYFORGE", "KEY", "encrypt");
  assert.equal(vigenereCipher(vEnc, "KEY", "decrypt"), "STUDYFORGE");
});
