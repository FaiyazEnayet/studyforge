/**
 * Sliding-window LZ family encoders/decoders: LZ77, LZSS, and byte-oriented LZ4.
 */

export interface Lz77Token {
  readonly offset: number;
  readonly length: number;
  readonly nextChar: string;
}

export type LzssToken =
  | { readonly kind: "literal"; readonly char: string }
  | { readonly kind: "match"; readonly offset: number; readonly length: number };

/**
 * Encode text into classic LZ77 (offset, length, nextChar) triples.
 */
export function lz77Encode(
  input: string,
  windowSize = 4096,
  lookaheadSize = 64
): Lz77Token[] {
  const tokens: Lz77Token[] = [];
  let pos = 0;

  while (pos < input.length) {
    const winStart = Math.max(0, pos - windowSize);
    const maxLen = Math.min(lookaheadSize, input.length - pos - 1);
    let bestOffset = 0;
    let bestLength = 0;

    for (let j = winStart; j < pos; j++) {
      let len = 0;
      while (len < maxLen && input[j + len] === input[pos + len]) {
        len++;
      }
      if (len > bestLength) {
        bestLength = len;
        bestOffset = pos - j;
      }
    }

    const nextChar = input[pos + bestLength] ?? "";
    tokens.push({ offset: bestOffset, length: bestLength, nextChar });
    pos += bestLength + 1;
  }

  return tokens;
}

/**
 * Decode LZ77 triples back to the exact original string.
 */
export function lz77Decode(tokens: readonly Lz77Token[]): string {
  const out: string[] = [];
  for (const tok of tokens) {
    if (tok.length > 0) {
      const start = out.length - tok.offset;
      for (let i = 0; i < tok.length; i++) {
        out.push(out[start + i] ?? "");
      }
    }
    if (tok.nextChar.length > 0) {
      out.push(tok.nextChar);
    }
  }
  return out.join("");
}

/**
 * Encode text using LZSS with a minimum match length threshold.
 */
export function lzssEncode(
  input: string,
  windowSize = 4096,
  minMatch = 3,
  maxMatch = 128
): LzssToken[] {
  const tokens: LzssToken[] = [];
  let pos = 0;

  while (pos < input.length) {
    const winStart = Math.max(0, pos - windowSize);
    const limit = Math.min(maxMatch, input.length - pos);
    let bestOffset = 0;
    let bestLength = 0;

    for (let j = winStart; j < pos; j++) {
      let len = 0;
      while (len < limit && input[j + len] === input[pos + len]) {
        len++;
      }
      if (len > bestLength) {
        bestLength = len;
        bestOffset = pos - j;
      }
    }

    if (bestLength >= minMatch) {
      tokens.push({ kind: "match", offset: bestOffset, length: bestLength });
      pos += bestLength;
    } else {
      tokens.push({ kind: "literal", char: input[pos]! });
      pos++;
    }
  }

  return tokens;
}

/**
 * Decode LZSS tokens back to the exact original string.
 */
export function lzssDecode(tokens: readonly LzssToken[]): string {
  const out: string[] = [];
  for (const tok of tokens) {
    if (tok.kind === "literal") {
      out.push(tok.char);
    } else {
      const start = out.length - tok.offset;
      for (let i = 0; i < tok.length; i++) {
        out.push(out[start + i] ?? "");
      }
    }
  }
  return out.join("");
}

export interface Lz4Sequence {
  readonly literals: Uint8Array;
  readonly matchOffset: number;
  readonly matchLength: number;
}

/**
 * Serialize a byte array into LZ4-style block sequences (token byte,
 * extended literal length, literals, LE16 offset, extended match length).
 */
export function lz4CompressBytes(input: Uint8Array, minMatch = 4): Uint8Array {
  const out: number[] = [];
  const head = new Map<number, number>();
  let pos = 0;
  let anchor = 0;

  const hash4 = (i: number): number => {
    return (
      ((input[i] ?? 0) << 24) |
      ((input[i + 1] ?? 0) << 16) |
      ((input[i + 2] ?? 0) << 8) |
      (input[i + 3] ?? 0)
    );
  };

  const writeExtended = (val: number): void => {
    let rem = val;
    while (rem >= 255) {
      out.push(255);
      rem -= 255;
    }
    out.push(rem);
  };

  while (pos + minMatch <= input.length) {
    const key = hash4(pos);
    const prev = head.get(key);
    head.set(key, pos);

    if (
      prev !== undefined &&
      pos - prev <= 65535 &&
      input[prev] === input[pos] &&
      input[prev + 1] === input[pos + 1] &&
      input[prev + 2] === input[pos + 2] &&
      input[prev + 3] === input[pos + 3]
    ) {
      let matchLen = 4;
      while (pos + matchLen < input.length && input[prev + matchLen] === input[pos + matchLen]) {
        matchLen++;
      }

      const litLen = pos - anchor;
      const litNibble = Math.min(15, litLen);
      const matchNibble = Math.min(15, matchLen - minMatch);
      out.push((litNibble << 4) | matchNibble);

      if (litLen >= 15) writeExtended(litLen - 15);
      for (let i = anchor; i < pos; i++) {
        out.push(input[i]!);
      }

      const offset = pos - prev;
      out.push(offset & 0xff, (offset >>> 8) & 0xff);
      if (matchLen - minMatch >= 15) writeExtended(matchLen - minMatch - 15);

      pos += matchLen;
      anchor = pos;
    } else {
      pos++;
    }
  }

  // Trailing literals sequence
  const tailLitLen = input.length - anchor;
  if (tailLitLen > 0 || input.length === 0) {
    const litNibble = Math.min(15, tailLitLen);
    out.push(litNibble << 4);
    if (tailLitLen >= 15) writeExtended(tailLitLen - 15);
    for (let i = anchor; i < input.length; i++) {
      out.push(input[i]!);
    }
  }

  return Uint8Array.from(out);
}

/**
 * Decompress an LZ4-style block back into raw bytes.
 */
export function lz4DecompressBytes(compressed: Uint8Array, minMatch = 4): Uint8Array {
  const out: number[] = [];
  let pos = 0;

  while (pos < compressed.length) {
    const token = compressed[pos++]!;
    let litLen = token >>> 4;
    if (litLen === 15) {
      let extra = 255;
      while (extra === 255 && pos < compressed.length) {
        extra = compressed[pos++]!;
        litLen += extra;
      }
    }

    for (let i = 0; i < litLen && pos < compressed.length; i++) {
      out.push(compressed[pos++]!);
    }

    if (pos >= compressed.length) break;
    const offset = (compressed[pos++] ?? 0) | ((compressed[pos++] ?? 0) << 8);
    if (offset === 0) break;

    let matchLen = (token & 0x0f) + minMatch;
    if ((token & 0x0f) === 15) {
      let extra = 255;
      while (extra === 255 && pos < compressed.length) {
        extra = compressed[pos++]!;
        matchLen += extra;
      }
    }

    const start = out.length - offset;
    for (let i = 0; i < matchLen; i++) {
      out.push(out[start + i] ?? 0);
    }
  }

  return Uint8Array.from(out);
}
