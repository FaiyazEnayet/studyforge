/**
 * Probabilistic sketches and compact membership/frequency structures:
 * - EduBloomFilter (double-hashing with optimal size/hash-count helper)
 * - Count-Min Sketch (sub-linear frequency estimation)
 * - HyperLogLog (cardinality estimation with small/large range correction)
 * - Cuckoo Filter (compact membership with deletion support)
 */

import { fnv1a32 } from "../core/crypto.js";

function mix32(x: number): number {
  let h = x >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h ^= h >>> 16;
  return h >>> 0;
}

function hashPair(value: string, seed = 0): [number, number] {
  const h1 = mix32(parseInt(fnv1a32(`${seed}:a:${value}`), 16) >>> 0);
  const h2Raw = mix32(parseInt(fnv1a32(`${seed}:b:${value}`), 16) >>> 0);
  const h2 = h2Raw === 0 ? 0x9e3779b9 : h2Raw;
  return [h1, h2];
}

/**
 * Computes optimal Bloom filter bit count and hash count for n items and false-positive rate p.
 */
export function optimalBloomParams(expectedItems: number, falsePositiveRate: number): { bits: number; hashes: number } {
  const n = Math.max(1, expectedItems);
  const p = Math.max(1e-9, Math.min(0.99, falsePositiveRate));
  const m = Math.ceil((-n * Math.log(p)) / (Math.LN2 * Math.LN2));
  const k = Math.max(1, Math.round((m / n) * Math.LN2));
  return { bits: m, hashes: k };
}

/**
 * Bit-packed Bloom filter using Kirsch-Mitzenmacher double hashing.
 */
export class EduBloomFilter {
  private readonly words: Uint32Array;
  private readonly m: number;
  private readonly k: number;
  private inserts = 0;

  constructor(bitCount: number, hashCount: number) {
    this.m = Math.max(8, bitCount);
    this.k = Math.max(1, hashCount);
    this.words = new Uint32Array(Math.ceil(this.m / 32));
  }

  add(item: string): void {
    const [h1, h2] = hashPair(item);
    for (let i = 0; i < this.k; i++) {
      const idx = (h1 + i * h2) % this.m;
      const w = idx >>> 5;
      this.words[w] = this.words[w]! | (1 << (idx & 31));
    }
    this.inserts++;
  }

  mightContain(item: string): boolean {
    const [h1, h2] = hashPair(item);
    for (let i = 0; i < this.k; i++) {
      const idx = (h1 + i * h2) % this.m;
      const w = idx >>> 5;
      if ((this.words[w]! & (1 << (idx & 31))) === 0) return false;
    }
    return true;
  }

  estimatedFalsePositiveRate(): number {
    const fill = 1 - Math.exp((-this.k * this.inserts) / this.m);
    return Math.pow(Math.max(0, fill), this.k);
  }
}

/**
 * Count-Min Sketch for approximate frequency counting with never-underestimate guarantee.
 */
export class CountMinSketch {
  private readonly table: Uint32Array[];
  private totalCount = 0;

  constructor(
    readonly width: number,
    readonly depth: number,
  ) {
    if (width < 1 || depth < 1) throw new RangeError("Width and depth must be >= 1.");
    this.table = Array.from({ length: depth }, () => new Uint32Array(width));
  }

  update(item: string, delta = 1): void {
    const d = Math.max(0, Math.floor(delta));
    for (let row = 0; row < this.depth; row++) {
      const [h1, h2] = hashPair(item, row * 131 + 17);
      const col = (h1 + row * h2) % this.width;
      this.table[row]![col] = this.table[row]![col]! + d;
    }
    this.totalCount += d;
  }

  estimate(item: string): number {
    let minVal = Number.POSITIVE_INFINITY;
    for (let row = 0; row < this.depth; row++) {
      const [h1, h2] = hashPair(item, row * 131 + 17);
      const col = (h1 + row * h2) % this.width;
      const v = this.table[row]![col]!;
      if (v < minVal) minVal = v;
    }
    return minVal === Number.POSITIVE_INFINITY ? 0 : minVal;
  }

  get total(): number {
    return this.totalCount;
  }
}

/**
 * HyperLogLog probabilistic distinct-element counter using 2^p registers.
 */
export class HyperLogLog {
  private readonly p: number;
  private readonly m: number;
  private readonly registers: Uint8Array;
  private readonly alphaM: number;

  constructor(precision = 10) {
    if (precision < 4 || precision > 16) {
      throw new RangeError("Precision p must be in [4, 16].");
    }
    this.p = precision;
    this.m = 1 << precision;
    this.registers = new Uint8Array(this.m);
    if (this.m === 16) this.alphaM = 0.673;
    else if (this.m === 32) this.alphaM = 0.697;
    else if (this.m === 64) this.alphaM = 0.709;
    else this.alphaM = 0.7213 / (1 + 1.079 / this.m);
  }

  add(item: string): void {
    const h = mix32(parseInt(fnv1a32(`hll:${item}`), 16) >>> 0);
    const idx = h >>> (32 - this.p);
    const rem = ((h << this.p) | 0) >>> 0;
    const rho = rem === 0 ? 32 - this.p + 1 : Math.clz32(rem) + 1;
    if (rho > this.registers[idx]!) {
      this.registers[idx] = Math.min(32 - this.p + 1, rho);
    }
  }

  estimate(): number {
    let invSum = 0;
    let zeros = 0;
    for (let i = 0; i < this.m; i++) {
      const r = this.registers[i]!;
      if (r === 0) zeros++;
      invSum += Math.pow(2, -r);
    }
    let est = (this.alphaM * this.m * this.m) / invSum;
    if (est <= 2.5 * this.m && zeros > 0) {
      // Linear counting for small cardinalities
      est = this.m * Math.log(this.m / zeros);
    }
    return Math.round(est);
  }

  merge(other: HyperLogLog): void {
    if (other.p !== this.p) throw new Error("HyperLogLog precisions must match.");
    for (let i = 0; i < this.m; i++) {
      if (other.registers[i]! > this.registers[i]!) {
        this.registers[i] = other.registers[i]!;
      }
    }
  }
}

/**
 * Compact Cuckoo Filter supporting insert, lookup, and deletion with 16-bit fingerprints.
 */
export class CuckooFilter {
  private readonly buckets: Uint16Array[];
  private readonly bucketCount: number;
  private readonly bucketSize: number;
  private readonly maxKicks: number;
  private count = 0;

  constructor(bucketCount = 128, bucketSize = 4, maxKicks = 200) {
    this.bucketCount = Math.max(4, bucketCount);
    this.bucketSize = Math.max(2, bucketSize);
    this.maxKicks = maxKicks;
    this.buckets = Array.from({ length: this.bucketCount }, () => new Uint16Array(this.bucketSize));
  }

  private fingerprint(item: string): number {
    const h = parseInt(fnv1a32(`ckfp:${item}`), 16) >>> 0;
    const fp = h & 0xffff;
    return fp === 0 ? 1 : fp;
  }

  private primaryIndex(item: string): number {
    const h = parseInt(fnv1a32(`ckidx:${item}`), 16) >>> 0;
    return h % this.bucketCount;
  }

  private altIndex(idx: number, fp: number): number {
    const fpHash = parseInt(fnv1a32(`ckalt:${fp}`), 16) >>> 0;
    return ((idx ^ fpHash) >>> 0) % this.bucketCount;
  }

  private tryPlace(bucketIdx: number, fp: number): boolean {
    const b = this.buckets[bucketIdx]!;
    for (let i = 0; i < this.bucketSize; i++) {
      if (b[i] === 0) {
        b[i] = fp;
        this.count++;
        return true;
      }
    }
    return false;
  }

  add(item: string): boolean {
    const fp = this.fingerprint(item);
    const i1 = this.primaryIndex(item);
    const i2 = this.altIndex(i1, fp);
    if (this.tryPlace(i1, fp) || this.tryPlace(i2, fp)) return true;

    let curIdx = i1;
    let curFp = fp;
    for (let kick = 0; kick < this.maxKicks; kick++) {
      const slot = kick % this.bucketSize;
      const b = this.buckets[curIdx]!;
      const evicted = b[slot]!;
      b[slot] = curFp;
      curFp = evicted;
      curIdx = this.altIndex(curIdx, curFp);
      if (this.tryPlace(curIdx, curFp)) return true;
    }
    return false;
  }

  mightContain(item: string): boolean {
    const fp = this.fingerprint(item);
    const i1 = this.primaryIndex(item);
    const i2 = this.altIndex(i1, fp);
    return this.buckets[i1]!.includes(fp) || this.buckets[i2]!.includes(fp);
  }

  delete(item: string): boolean {
    const fp = this.fingerprint(item);
    const i1 = this.primaryIndex(item);
    const i2 = this.altIndex(i1, fp);
    for (const idx of [i1, i2]) {
      const b = this.buckets[idx]!;
      for (let i = 0; i < this.bucketSize; i++) {
        if (b[i] === fp) {
          b[i] = 0;
          this.count--;
          return true;
        }
      }
    }
    return false;
  }

  get size(): number {
    return this.count;
  }
}
