import assert from "node:assert/strict";
import test from "node:test";
import {
  addDays,
  daysInMonth,
  diffDays,
  formatCompactDate,
  formatDuration,
  formatIsoDate,
  formatMinutesAsClock,
  isLeapYear,
  parseIsoDate,
  parseStartTime,
  weekdayCode,
} from "../src/core/clock.js";
import { fnv1a32, sha256Hex, utf8ByteLength } from "../src/core/crypto.js";
import { SeededRng } from "../src/core/prng.js";
import {
  brierScore,
  coefficientOfVariation,
  giniCoefficient,
  linearRegression,
  logLoss,
  mean,
  median,
  normalizedEntropy,
  quantile,
  rmse,
} from "../src/core/stats.js";

test("SHA-256 matches FIPS 180-4 test vectors", () => {
  assert.equal(
    sha256Hex(""),
    "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
  );
  assert.equal(
    sha256Hex("abc"),
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
  );
  assert.equal(
    sha256Hex("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq"),
    "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1",
  );
});

test("UTF-8 byte length and FNV-1a determinism", () => {
  assert.equal(utf8ByteLength("hello"), 5);
  assert.equal(utf8ByteLength("cafe\u0301"), 6);
  assert.equal(fnv1a32("studyforge"), fnv1a32("studyforge"));
  assert.notEqual(fnv1a32("studyforge"), fnv1a32("studyforge2"));
});

test("Gregorian leap years, date math, and weekday codes", () => {
  assert.equal(isLeapYear(2000), true);
  assert.equal(isLeapYear(1900), false);
  assert.equal(isLeapYear(2024), true);
  assert.equal(isLeapYear(2026), false);
  assert.equal(daysInMonth(2024, 2), 29);
  assert.equal(daysInMonth(2026, 2), 28);

  const d0 = parseIsoDate("2026-10-01");
  assert.equal(weekdayCode(d0), "TH");
  assert.equal(formatIsoDate(addDays(d0, 31)), "2026-11-01");
  assert.equal(formatCompactDate(d0), "20261001");
  assert.equal(diffDays(d0, parseIsoDate("2026-10-15")), 14);
  assert.throws(() => parseIsoDate("2026-02-29"));
  assert.throws(() => addDays(parseIsoDate("9999-12-30"), 5));
});

test("Clock formatting and parsing edge cases", () => {
  assert.deepEqual(parseStartTime("00:00"), { hour: 0, minute: 0 });
  assert.deepEqual(parseStartTime("23:59"), { hour: 23, minute: 59 });
  assert.throws(() => parseStartTime("24:00"));
  assert.throws(() => parseStartTime("9:00"));
  assert.equal(formatMinutesAsClock(545), "09:05");
  assert.equal(formatMinutesAsClock(1440), "00:00");
  assert.equal(formatDuration(0), "0m");
  assert.equal(formatDuration(45), "45m");
  assert.equal(formatDuration(60), "1h");
  assert.equal(formatDuration(125), "2h 5m");
});

test("Statistics helpers compute exact metrics", () => {
  assert.equal(mean([]), 0);
  assert.equal(mean([10, 20, 30]), 20);
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(quantile([0, 100], 0.25), 25);
  assert.equal(coefficientOfVariation([100]), 0);
  assert.equal(coefficientOfVariation([60, 60, 60]), 0);
  assert.ok(coefficientOfVariation([0, 120]) > 0.99);
  assert.equal(giniCoefficient([50, 50, 50]), 0);
  assert.ok(giniCoefficient([0, 0, 100]) > 0.6);
  assert.equal(normalizedEntropy([10, 10, 10, 10]), 1);

  const reg = linearRegression([0, 1, 2, 3], [2, 4, 6, 8]);
  assert.ok(Math.abs(reg.slope - 2) < 1e-9);
  assert.ok(Math.abs(reg.intercept - 2) < 1e-9);
  assert.ok(Math.abs(reg.rSquared - 1) < 1e-9);

  assert.equal(brierScore([0.5, 0.5], [1, 0]), 0.25);
  assert.equal(rmse([0.5, 0.5], [1, 0]), 0.5);
  assert.ok(logLoss([0.9, 0.1], [1, 0]) < 0.15);
});

test("SeededRng reproduces deterministic streams", () => {
  const a = new SeededRng(12345);
  const b = new SeededRng(12345);
  for (let i = 0; i < 25; i += 1) {
    assert.equal(a.nextFloat(), b.nextFloat());
  }
  const items = [1, 2, 3, 4, 5];
  assert.deepEqual(a.shuffle(items), b.shuffle(items));
  assert.equal(items.length, 5);
});
