/**
 * Deterministic seeded pseudo-random number generator (Mulberry32).
 *
 * Ensures randomized local search tie-breaking, scenario synthesis, and
 * property-based tests reproduce identically across Node.js and browsers.
 */

export class SeededRng {
  private state: number;

  constructor(seed: number) {
    this.state = (seed >>> 0) || 0x9e3779b9;
  }

  /**
   * Return a floating-point number uniformly distributed in [0, 1).
   */
  public nextFloat(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /**
   * Return an integer uniformly distributed in [min, max] inclusive.
   */
  public nextInt(min: number, max: number): number {
    if (max <= min) return min;
    const span = max - min + 1;
    return min + Math.floor(this.nextFloat() * span);
  }

  /**
   * Return true with probability `p`.
   */
  public chance(p: number): boolean {
    return this.nextFloat() < p;
  }

  /**
   * Pick a random element from a non-empty array.
   */
  public pick<T>(items: readonly T[]): T {
    if (items.length === 0) {
      throw new RangeError("cannot pick from an empty array");
    }
    const idx = this.nextInt(0, items.length - 1);
    return items[idx] as T;
  }

  /**
   * Return a shuffled shallow copy of an array using Fisher-Yates.
   */
  public shuffle<T>(items: readonly T[]): T[] {
    const out = [...items];
    for (let i = out.length - 1; i > 0; i -= 1) {
      const j = this.nextInt(0, i);
      const tmp = out[i] as T;
      out[i] = out[j] as T;
      out[j] = tmp;
    }
    return out;
  }

  /**
   * Sample a standard normal variate via Box-Muller transform.
   */
  public nextGaussian(mean = 0, std = 1): number {
    const u1 = Math.max(1e-12, this.nextFloat());
    const u2 = this.nextFloat();
    const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    return mean + std * z;
  }

  /**
   * Fork a child RNG deterministically from the current stream.
   */
  public fork(salt: number): SeededRng {
    return new SeededRng((this.nextInt(0, 0x7fffffff) ^ (salt >>> 0)) >>> 0);
  }
}
