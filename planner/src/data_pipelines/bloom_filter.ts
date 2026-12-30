/**
 * Lightweight Bloom filter for approximate membership deduplication using
 * double hashing over FNV-1a style 32-bit digests.
 */

function fnv1a(input: string, seed: number): number {
  let h = seed >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export class BloomFilter {
  private readonly bits: Uint8Array;
  private readonly bitSize: number;
  private readonly hashCount: number;

  constructor(bitSize = 1024, hashCount = 4) {
    this.bitSize = Math.max(64, Math.floor(bitSize));
    this.hashCount = Math.max(1, Math.min(12, Math.floor(hashCount)));
    this.bits = new Uint8Array(Math.ceil(this.bitSize / 8));
  }

  private indices(item: string): number[] {
    const h1 = fnv1a(item, 0x811c9dc5);
    const h2 = fnv1a(item, 0x9e3779b1) || 1;
    const out: number[] = [];
    for (let i = 0; i < this.hashCount; i++) {
      out.push((h1 + i * h2) % this.bitSize);
    }
    return out;
  }

  add(item: string): void {
    for (const idx of this.indices(item)) {
      this.bits[idx >> 3] = this.bits[idx >> 3]! | (1 << (idx & 7));
    }
  }

  mightContain(item: string): boolean {
    for (const idx of this.indices(item)) {
      if ((this.bits[idx >> 3]! & (1 << (idx & 7))) === 0) return false;
    }
    return true;
  }

  estimatedFillRatio(): number {
    let setBits = 0;
    for (let i = 0; i < this.bits.length; i++) {
      let b = this.bits[i]!;
      while (b !== 0) {
        setBits += b & 1;
        b >>= 1;
      }
    }
    return Math.round((setBits / this.bitSize) * 10000) / 10000;
  }
}
