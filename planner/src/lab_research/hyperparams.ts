/**
 * Hyperparameter grid and deterministic random search samplers for
 * structured lab experiment sweeps.
 */

import { SeededRng } from "../core/prng.js";

export type HyperparamValue = string | number | boolean;
export type HyperparamSpace = Readonly<Record<string, readonly HyperparamValue[]>>;
export type HyperparamConfig = Readonly<Record<string, HyperparamValue>>;

/**
 * Enumerate the full Cartesian grid across all hyperparameter axes.
 */
export function generateGridSearchConfigs(
  space: HyperparamSpace,
  maxConfigs = 256,
): readonly HyperparamConfig[] {
  const keys = Object.keys(space).sort();
  if (keys.length === 0) return [{}];

  let results: Record<string, HyperparamValue>[] = [{}];
  for (const key of keys) {
    const vals = space[key] ?? [];
    const next: Record<string, HyperparamValue>[] = [];
    for (const base of results) {
      for (const v of vals) {
        if (next.length >= maxConfigs) return next;
        next.push({ ...base, [key]: v });
      }
    }
    results = next;
  }
  return results;
}

/**
 * Sample deterministic random configurations from a discrete search space.
 */
export function generateRandomSearchConfigs(
  space: HyperparamSpace,
  count: number,
  seed = 42,
): readonly HyperparamConfig[] {
  const keys = Object.keys(space).sort();
  const rng = new SeededRng(seed);
  const out: HyperparamConfig[] = [];

  for (let i = 0; i < Math.max(0, count); i++) {
    const cfg: Record<string, HyperparamValue> = {};
    for (const key of keys) {
      const vals = space[key] ?? [];
      if (vals.length === 0) continue;
      cfg[key] = vals[rng.nextInt(0, vals.length - 1)]!;
    }
    out.push(cfg);
  }
  return out;
}
