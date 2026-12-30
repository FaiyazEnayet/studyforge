export function shannonEntropyBits(probs: ReadonlyArray<number>): number {
  let h = 0;
  for (const p of probs) {
    if (p > 0) h -= p * Math.log2(p);
  }
  return Math.round(h * 10000) / 10000;
}

export function klDivergenceBits(
  p: ReadonlyArray<number>,
  q: ReadonlyArray<number>,
): number {
  let kl = 0;
  const n = Math.min(p.length, q.length);
  for (let i = 0; i < n; i += 1) {
    const pi = p[i] ?? 0;
    const qi = q[i] ?? 0;
    if (pi > 0) {
      if (qi <= 0) return Infinity;
      kl += pi * Math.log2(pi / qi);
    }
  }
  return Math.round(kl * 10000) / 10000;
}

export function jsDivergenceBits(
  p: ReadonlyArray<number>,
  q: ReadonlyArray<number>,
): number {
  const n = Math.min(p.length, q.length);
  const m = Array.from({ length: n }, (_, i) => 0.5 * ((p[i] ?? 0) + (q[i] ?? 0)));
  return Math.round(0.5 * (klDivergenceBits(p, m) + klDivergenceBits(q, m)) * 10000) / 10000;
}

export function bscCapacityBits(flipProb: number): number {
  const p = Math.max(0, Math.min(1, flipProb));
  if (p === 0 || p === 1) return 1;
  return Math.round((1 - shannonEntropyBits([p, 1 - p])) * 10000) / 10000;
}

export function becCapacityBits(erasureProb: number): number {
  const e = Math.max(0, Math.min(1, erasureProb));
  return Math.round((1 - e) * 10000) / 10000;
}

interface HuffNode {
  freq: number;
  char?: string;
  left?: HuffNode;
  right?: HuffNode;
}

export function buildHuffmanCodes(text: string): Record<string, string> {
  if (!text) return {};
  const counts = new Map<string, number>();
  for (const ch of text) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  const nodes: HuffNode[] = Array.from(counts.entries()).map(([char, freq]) => ({ char, freq }));
  if (nodes.length === 1) return { [nodes[0]!.char!]: "0" };

  while (nodes.length > 1) {
    nodes.sort((a, b) => a.freq - b.freq);
    const left = nodes.shift()!;
    const right = nodes.shift()!;
    nodes.push({ freq: left.freq + right.freq, left, right });
  }

  const codes: Record<string, string> = {};
  const walk = (n: HuffNode, prefix: string): void => {
    if (n.char !== undefined) {
      codes[n.char] = prefix;
      return;
    }
    if (n.left) walk(n.left, `${prefix}0`);
    if (n.right) walk(n.right, `${prefix}1`);
  };
  walk(nodes[0]!, "");
  return codes;
}

export function encodeHuffman(text: string, codes: Readonly<Record<string, string>>): string {
  return text.split("").map((ch) => codes[ch] ?? "").join("");
}

export function decodeHuffman(bits: string, codes: Readonly<Record<string, string>>): string {
  const rev = new Map<string, string>();
  for (const [ch, code] of Object.entries(codes)) rev.set(code, ch);
  let buf = "";
  let out = "";
  for (const b of bits) {
    buf += b;
    const ch = rev.get(buf);
    if (ch !== undefined) {
      out += ch;
      buf = "";
    }
  }
  return out;
}

export function lzwCompress(input: string): number[] {
  if (!input) return [];
  const dict = new Map<string, number>();
  for (let i = 0; i < 256; i += 1) dict.set(String.fromCharCode(i), i);
  let nextCode = 256;
  let w = "";
  const out: number[] = [];
  for (const ch of input) {
    const wc = w + ch;
    if (dict.has(wc)) {
      w = wc;
    } else {
      out.push(dict.get(w)!);
      dict.set(wc, nextCode);
      nextCode += 1;
      w = ch;
    }
  }
  if (w !== "") out.push(dict.get(w)!);
  return out;
}

export function lzwDecompress(codes: ReadonlyArray<number>): string {
  if (codes.length === 0) return "";
  const dict = new Map<number, string>();
  for (let i = 0; i < 256; i += 1) dict.set(i, String.fromCharCode(i));
  let nextCode = 256;
  let w = String.fromCharCode(codes[0]!);
  let out = w;
  for (let i = 1; i < codes.length; i += 1) {
    const k = codes[i]!;
    const entry = dict.has(k) ? dict.get(k)! : k === nextCode ? w + w[0]! : "";
    out += entry;
    dict.set(nextCode, w + entry[0]!);
    nextCode += 1;
    w = entry;
  }
  return out;
}
