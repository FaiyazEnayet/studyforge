/**
 * Caffeine half-life exponential decay model for estimating residual active
 * caffeine at bedtime and recommending last-cup cutoffs.
 */

export interface CaffeineDose {
  readonly consumedMinuteOfDay: number; // 0..1439
  readonly milligrams: number;
}

export function estimateRemainingCaffeineMg(
  doses: readonly CaffeineDose[],
  atMinuteOfDay: number,
  halfLifeHours = 5.5,
): number {
  const hlMin = Math.max(60, halfLifeHours * 60);
  let total = 0;
  for (const d of doses) {
    const elapsed = atMinuteOfDay - d.consumedMinuteOfDay;
    if (elapsed < 0) continue;
    total += d.milligrams * Math.pow(0.5, elapsed / hlMin);
  }
  return Math.round(total * 100) / 100;
}

export function recommendLastCaffeineMinute(
  bedtimeMinuteOfDay: number,
  targetResidualMg = 25,
  typicalCupMg = 95,
  halfLifeHours = 5.5,
): number {
  if (typicalCupMg <= targetResidualMg) return bedtimeMinuteOfDay;
  const hoursNeeded = halfLifeHours * Math.log2(typicalCupMg / Math.max(1, targetResidualMg));
  const raw = bedtimeMinuteOfDay - Math.round(hoursNeeded * 60);
  return Math.max(0, raw);
}
