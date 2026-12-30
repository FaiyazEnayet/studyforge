/**
 * Bzip2-style compression pipeline: Burrows-Wheeler Transform (BWT),
 * Move-to-Front (MTF) transform, Run-Length Encoding (RLE), and Huffman stage.
 */

import {
  canonicalHuffmanDecode,
  canonicalHuffmanEncode,
} from "./entropy_coders.js";

export interface BwtResult {
  readonly transformed: string;
  readonly primaryIndex: number;
}

/**
 * Forward Burrows-Wheeler Transform returning last column and primary row index.
 */
export function bwtPipelineForward(input: string): BwtResult {
  if (input.length === 0) {
    return { transformed: "", primaryIndex: 0 };
  }
  const n = input.length;
  const indices = Array.from({ length: n }, (_, i) => i);
  indices.sort((a, b) => {
    for (let k = 0; k < n; k++) {
      const ca = input.charCodeAt((a + k) % n);
      const cb = input.charCodeAt((b + k) % n);
      if (ca !== cb) return ca - cb;
    }
    return 0;
  });

  const chars: string[] = [];
  let primaryIndex = 0;
  for (let i = 0; i < n; i++) {
    const start = indices[i]!;
    if (start === 0) primaryIndex = i;
    chars.push(input[(start + n - 1) % n]!);
  }
  return { transformed: chars.join(""), primaryIndex };
}

/**
 * Inverse Burrows-Wheeler Transform using the LF-mapping in O(n log n) time.
 */
export function bwtPipelineInverse(transformed: string, primaryIndex: number): string {
  const n = transformed.length;
  if (n === 0) return "";

  const pairs = Array.from({ length: n }, (_, i) => ({
    ch: transformed[i]!,
    idx: i,
  }));
  pairs.sort((a, b) => (a.ch !== b.ch ? a.ch.charCodeAt(0) - b.ch.charCodeAt(0) : a.idx - b.idx));

  const next = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    next[i] = pairs[i]!.idx;
  }

  let cursor = primaryIndex;
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    cursor = next[cursor]!;
    out.push(transformed[cursor]!);
  }
  return out.join("");
}

/**
 * Move-to-Front forward transform returning symbol indices and initial alphabet.
 */
export function mtfEncode(input: string): { indices: number[]; alphabet: string[] } {
  const alphabet = Array.from(new Set(input)).sort();
  const working = alphabet.slice();
  const indices: number[] = [];

  for (const ch of input) {
    const pos = working.indexOf(ch);
    indices.push(pos);
    if (pos > 0) {
      working.splice(pos, 1);
      working.unshift(ch);
    }
  }
  return { indices, alphabet };
}

/**
 * Move-to-Front inverse transform.
 */
export function mtfDecode(indices: readonly number[], alphabet: readonly string[]): string {
  const working = alphabet.slice();
  const out: string[] = [];
  for (const idx of indices) {
    const ch = working[idx]!;
    out.push(ch);
    if (idx > 0) {
      working.splice(idx, 1);
      working.unshift(ch);
    }
  }
  return out.join("");
}

export interface RlePair {
  readonly value: number;
  readonly count: number;
}

/**
 * Run-Length Encode an integer array into (value, count) pairs.
 */
export function rleEncode(values: readonly number[]): RlePair[] {
  if (values.length === 0) return [];
  const pairs: RlePair[] = [];
  let cur = values[0]!;
  let count = 1;
  for (let i = 1; i < values.length; i++) {
    if (values[i] === cur) {
      count++;
    } else {
      pairs.push({ value: cur, count });
      cur = values[i]!;
      count = 1;
    }
  }
  pairs.push({ value: cur, count });
  return pairs;
}

/**
 * Decode RLE (value, count) pairs back to the integer array.
 */
export function rleDecode(pairs: readonly RlePair[]): number[] {
  const out: number[] = [];
  for (const p of pairs) {
    for (let i = 0; i < p.count; i++) {
      out.push(p.value);
    }
  }
  return out;
}

export interface BwtPipelineArchive {
  readonly primaryIndex: number;
  readonly alphabet: readonly string[];
  readonly rleStream: string;
  readonly codeLengths: Readonly<Record<string, number>>;
  readonly bitstring: string;
  readonly originalLength: number;
  readonly zeroRunCount: number;
}

/**
 * Run the full bzip2-style pipeline: BWT -> MTF -> RLE -> Canonical Huffman.
 */
export function bwtPipelineCompress(input: string): BwtPipelineArchive {
  if (input.length === 0) {
    return {
      primaryIndex: 0,
      alphabet: [],
      rleStream: "",
      codeLengths: {},
      bitstring: "",
      originalLength: 0,
      zeroRunCount: 0,
    };
  }
  const bwt = bwtPipelineForward(input);
  const mtf = mtfEncode(bwt.transformed);
  const rle = rleEncode(mtf.indices);
  const zeroRunCount = rle.filter((p) => p.value === 0).length;
  const serialized = rle.map((p) => `${p.value}:${p.count}`).join(",");
  const huff = canonicalHuffmanEncode(serialized);

  return {
    primaryIndex: bwt.primaryIndex,
    alphabet: mtf.alphabet,
    rleStream: serialized,
    codeLengths: huff.codeLengths,
    bitstring: huff.bitstring,
    originalLength: input.length,
    zeroRunCount,
  };
}

/**
 * Invert the full bzip2-style pipeline back to the exact original string.
 */
export function bwtPipelineDecompress(archive: BwtPipelineArchive): string {
  if (archive.originalLength === 0) return "";
  const serialized = canonicalHuffmanDecode(archive.bitstring, archive.codeLengths);
  const rle: RlePair[] = serialized.split(",").map((part) => {
    const [v, c] = part.split(":");
    return { value: Number(v), count: Number(c) };
  });
  const mtfIndices = rleDecode(rle);
  const bwtStr = mtfDecode(mtfIndices, archive.alphabet);
  return bwtPipelineInverse(bwtStr, archive.primaryIndex);
}
