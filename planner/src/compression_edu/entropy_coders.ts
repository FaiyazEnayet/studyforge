/**
 * Entropy coders: Canonical Huffman coding and 32-bit integer arithmetic
 * range encoder/decoder with exact round-trip fidelity.
 */

export interface CanonicalHuffmanCode {
  readonly codeLengths: Readonly<Record<string, number>>;
  readonly codewords: Readonly<Record<string, string>>;
  readonly bitstring: string;
  readonly originalLength: number;
  readonly averageBitsPerSymbol: number;
  readonly shannonEntropy: number;
}

/**
 * Compute canonical Huffman codewords from symbol frequencies and encode input.
 */
export function canonicalHuffmanEncode(input: string): CanonicalHuffmanCode {
  if (input.length === 0) {
    return {
      codeLengths: {},
      codewords: {},
      bitstring: "",
      originalLength: 0,
      averageBitsPerSymbol: 0,
      shannonEntropy: 0,
    };
  }

  const freq = new Map<string, number>();
  for (const ch of input) {
    freq.set(ch, (freq.get(ch) ?? 0) + 1);
  }

  let shannonEntropy = 0;
  for (const count of freq.values()) {
    const p = count / input.length;
    shannonEntropy -= p * Math.log2(p);
  }

  const lengths: Record<string, number> = {};
  if (freq.size === 1) {
    const only = Array.from(freq.keys())[0]!;
    lengths[only] = 1;
  } else {
    interface Node {
      freq: number;
      symbol?: string;
      left?: Node;
      right?: Node;
      order: string;
    }
    const queue: Node[] = Array.from(freq.entries()).map(([symbol, f]) => ({
      freq: f,
      symbol,
      order: symbol,
    }));

    while (queue.length > 1) {
      queue.sort((a, b) => (a.freq !== b.freq ? a.freq - b.freq : a.order.localeCompare(b.order)));
      const left = queue.shift()!;
      const right = queue.shift()!;
      queue.push({
        freq: left.freq + right.freq,
        left,
        right,
        order: left.order < right.order ? left.order : right.order,
      });
    }

    const walk = (node: Node, depth: number): void => {
      if (node.symbol !== undefined) {
        lengths[node.symbol] = Math.max(1, depth);
        return;
      }
      if (node.left) walk(node.left, depth + 1);
      if (node.right) walk(node.right, depth + 1);
    };
    walk(queue[0]!, 0);
  }

  // Assign canonical codes sorted by (bitLength asc, symbol code asc).
  const sortedSymbols = Object.keys(lengths).sort((a, b) => {
    const la = lengths[a] ?? 0;
    const lb = lengths[b] ?? 0;
    if (la !== lb) return la - lb;
    return a.localeCompare(b);
  });

  const codewords: Record<string, string> = {};
  let code = 0;
  let prevLen = 0;
  for (const sym of sortedSymbols) {
    const len = lengths[sym]!;
    code <<= len - prevLen;
    codewords[sym] = code.toString(2).padStart(len, "0");
    code++;
    prevLen = len;
  }

  let bitstring = "";
  for (const ch of input) {
    bitstring += codewords[ch] ?? "";
  }

  return {
    codeLengths: lengths,
    codewords,
    bitstring,
    originalLength: input.length,
    averageBitsPerSymbol: bitstring.length / input.length,
    shannonEntropy,
  };
}

/**
 * Decode a canonical Huffman bitstring given only its symbol->bitLength table.
 */
export function canonicalHuffmanDecode(
  bitstring: string,
  codeLengths: Readonly<Record<string, number>>
): string {
  const symbols = Object.keys(codeLengths).sort((a, b) => {
    const la = codeLengths[a] ?? 0;
    const lb = codeLengths[b] ?? 0;
    if (la !== lb) return la - lb;
    return a.localeCompare(b);
  });
  if (symbols.length === 0 || bitstring.length === 0) return "";

  const decodeMap = new Map<string, string>();
  let code = 0;
  let prevLen = 0;
  for (const sym of symbols) {
    const len = codeLengths[sym]!;
    code <<= len - prevLen;
    decodeMap.set(code.toString(2).padStart(len, "0"), sym);
    code++;
    prevLen = len;
  }

  let out = "";
  let buffer = "";
  for (const bit of bitstring) {
    buffer += bit;
    const hit = decodeMap.get(buffer);
    if (hit !== undefined) {
      out += hit;
      buffer = "";
    }
  }
  if (buffer.length > 0) {
    throw new Error("Incomplete or invalid canonical Huffman bitstream");
  }
  return out;
}

export interface ArithmeticEncodedPayload {
  readonly bits: string;
  readonly length: number;
  readonly frequencies: Readonly<Record<string, number>>;
}

interface CumTable {
  symbols: string[];
  lows: number[];
  highs: number[];
  total: number;
  indexMap: Map<string, number>;
}

function buildCumTable(frequencies: Readonly<Record<string, number>>): CumTable {
  const symbols = Object.keys(frequencies).sort();
  const lows: number[] = [];
  const highs: number[] = [];
  const indexMap = new Map<string, number>();
  let acc = 0;
  for (let i = 0; i < symbols.length; i++) {
    const s = symbols[i]!;
    const f = frequencies[s] ?? 0;
    if (f <= 0) continue;
    indexMap.set(s, lows.length);
    lows.push(acc);
    acc += f;
    highs.push(acc);
  }
  return { symbols: symbols.filter((s) => (frequencies[s] ?? 0) > 0), lows, highs, total: acc, indexMap };
}

const ARITH_BITS = 24;
const ARITH_FULL = 1 << ARITH_BITS;
const ARITH_HALF = ARITH_FULL >>> 1;
const ARITH_QUARTER = ARITH_HALF >>> 1;
const ARITH_THREE_QUARTER = ARITH_HALF + ARITH_QUARTER;

/**
 * Encode a string using static-model integer arithmetic coding.
 */
export function arithmeticEncode(input: string): ArithmeticEncodedPayload {
  if (input.length === 0) {
    return { bits: "", length: 0, frequencies: {} };
  }

  const frequencies: Record<string, number> = {};
  for (const ch of input) {
    frequencies[ch] = (frequencies[ch] ?? 0) + 1;
  }
  const table = buildCumTable(frequencies);

  let low = 0;
  let high = ARITH_FULL - 1;
  let pending = 0;
  const outBits: string[] = [];

  const emitBit = (bit: string): void => {
    outBits.push(bit);
    const opp = bit === "0" ? "1" : "0";
    while (pending > 0) {
      outBits.push(opp);
      pending--;
    }
  };

  for (const ch of input) {
    const idx = table.indexMap.get(ch)!;
    const range = high - low + 1;
    high = low + Math.floor((range * table.highs[idx]!) / table.total) - 1;
    low = low + Math.floor((range * table.lows[idx]!) / table.total);

    while (true) {
      if (high < ARITH_HALF) {
        emitBit("0");
      } else if (low >= ARITH_HALF) {
        emitBit("1");
        low -= ARITH_HALF;
        high -= ARITH_HALF;
      } else if (low >= ARITH_QUARTER && high < ARITH_THREE_QUARTER) {
        pending++;
        low -= ARITH_QUARTER;
        high -= ARITH_QUARTER;
      } else {
        break;
      }
      low = low << 1;
      high = (high << 1) | 1;
    }
  }

  pending++;
  emitBit(low < ARITH_QUARTER ? "0" : "1");

  return {
    bits: outBits.join(""),
    length: input.length,
    frequencies,
  };
}

/**
 * Decode an arithmetic-coded bitstream using its original frequency table.
 */
export function arithmeticDecode(payload: ArithmeticEncodedPayload): string {
  if (payload.length === 0) return "";
  const table = buildCumTable(payload.frequencies);

  let bitPos = 0;
  const nextBit = (): number => {
    if (bitPos >= payload.bits.length) return 0;
    return payload.bits[bitPos++] === "1" ? 1 : 0;
  };

  let low = 0;
  let high = ARITH_FULL - 1;
  let value = 0;
  for (let i = 0; i < ARITH_BITS; i++) {
    value = (value << 1) | nextBit();
  }

  const out: string[] = [];
  for (let k = 0; k < payload.length; k++) {
    const range = high - low + 1;
    const scaled = Math.floor(((value - low + 1) * table.total - 1) / range);

    let symIdx = 0;
    for (let i = 0; i < table.symbols.length; i++) {
      if (scaled >= table.lows[i]! && scaled < table.highs[i]!) {
        symIdx = i;
        break;
      }
    }

    out.push(table.symbols[symIdx]!);
    high = low + Math.floor((range * table.highs[symIdx]!) / table.total) - 1;
    low = low + Math.floor((range * table.lows[symIdx]!) / table.total);

    while (true) {
      if (high < ARITH_HALF) {
        // do nothing
      } else if (low >= ARITH_HALF) {
        value -= ARITH_HALF;
        low -= ARITH_HALF;
        high -= ARITH_HALF;
      } else if (low >= ARITH_QUARTER && high < ARITH_THREE_QUARTER) {
        value -= ARITH_QUARTER;
        low -= ARITH_QUARTER;
        high -= ARITH_QUARTER;
      } else {
        break;
      }
      low = low << 1;
      high = (high << 1) | 1;
      value = (value << 1) | nextBit();
    }
  }

  return out.join("");
}
