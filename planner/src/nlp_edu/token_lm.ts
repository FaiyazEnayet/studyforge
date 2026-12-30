export interface BpeModel {
  readonly merges: Array<readonly [string, string]>;
  readonly vocab: Set<string>;
}

export function trainBpe(corpus: ReadonlyArray<string>, numMerges: number): BpeModel {
  const words = new Map<string, number>();
  for (const text of corpus) {
    for (const raw of text.toLowerCase().split(/\s+/).filter(Boolean)) {
      const key = `${raw.split("").join(" ")} </w>`;
      words.set(key, (words.get(key) ?? 0) + 1);
    }
  }

  const merges: Array<readonly [string, string]> = [];
  for (let m = 0; m < numMerges; m += 1) {
    const pairCounts = new Map<string, number>();
    for (const [word, freq] of words.entries()) {
      const syms = word.split(" ");
      for (let i = 0; i < syms.length - 1; i += 1) {
        const key = `${syms[i]}|${syms[i + 1]}`;
        pairCounts.set(key, (pairCounts.get(key) ?? 0) + freq);
      }
    }
    let bestPair = "";
    let bestCount = 0;
    for (const [pair, cnt] of pairCounts.entries()) {
      if (cnt > bestCount) {
        bestCount = cnt;
        bestPair = pair;
      }
    }
    if (!bestPair || bestCount < 2) break;
    const [a, b] = bestPair.split("|") as [string, string];
    merges.push([a, b]);

    const nextWords = new Map<string, number>();
    const target = `${a} ${b}`;
    const merged = `${a}${b}`;
    for (const [word, freq] of words.entries()) {
      const updated = word.split(target).join(merged);
      nextWords.set(updated, (nextWords.get(updated) ?? 0) + freq);
    }
    words.clear();
    for (const [k, v] of nextWords.entries()) words.set(k, v);
  }

  const vocab = new Set<string>();
  for (const word of words.keys()) {
    for (const sym of word.split(" ")) vocab.add(sym);
  }
  return { merges, vocab };
}

export function encodeBpeWord(word: string, model: BpeModel): string[] {
  let syms = [...word.toLowerCase().split(""), "</w>"];
  for (const [a, b] of model.merges) {
    const next: string[] = [];
    for (let i = 0; i < syms.length; i += 1) {
      if (i + 1 < syms.length && syms[i] === a && syms[i + 1] === b) {
        next.push(`${a}${b}`);
        i += 1;
      } else {
        next.push(syms[i]!);
      }
    }
    syms = next;
  }
  return syms;
}

export class BigramLaplaceLm {
  private readonly unigram = new Map<string, number>();
  private readonly bigram = new Map<string, number>();
  private readonly vocab = new Set<string>();

  fit(sentences: ReadonlyArray<ReadonlyArray<string>>): void {
    for (const s of sentences) {
      const padded = ["<s>", ...s, "</s>"];
      for (let i = 0; i < padded.length; i += 1) {
        const w = padded[i]!;
        this.vocab.add(w);
        this.unigram.set(w, (this.unigram.get(w) ?? 0) + 1);
        if (i > 0) {
          const prev = padded[i - 1]!;
          const key = `${prev}\t${w}`;
          this.bigram.set(key, (this.bigram.get(key) ?? 0) + 1);
        }
      }
    }
  }

  prob(prev: string, curr: string, alpha = 1): number {
    const cBg = this.bigram.get(`${prev}\t${curr}`) ?? 0;
    const cUg = this.unigram.get(prev) ?? 0;
    return (cBg + alpha) / (cUg + alpha * Math.max(1, this.vocab.size));
  }

  perplexity(tokens: ReadonlyArray<string>): number {
    const padded = ["<s>", ...tokens, "</s>"];
    let logSum = 0;
    for (let i = 1; i < padded.length; i += 1) {
      logSum += Math.log(this.prob(padded[i - 1]!, padded[i]!));
    }
    return Math.round(Math.exp(-logSum / Math.max(1, padded.length - 1)) * 1000) / 1000;
  }
}

export function viterbiPosTag(
  words: ReadonlyArray<string>,
  states: ReadonlyArray<string>,
  startProb: Readonly<Record<string, number>>,
  transProb: Readonly<Record<string, Readonly<Record<string, number>>>>,
  emitProb: Readonly<Record<string, Readonly<Record<string, number>>>>,
): string[] {
  if (words.length === 0 || states.length === 0) return [];
  const dp: Array<Record<string, number>> = [];
  const back: Array<Record<string, string>> = [];

  const firstWord = words[0]!;
  dp[0] = {};
  back[0] = {};
  for (const s of states) {
    dp[0]![s] = Math.log((startProb[s] ?? 1e-6) * (emitProb[s]?.[firstWord] ?? 1e-6));
    back[0]![s] = s;
  }

  for (let t = 1; t < words.length; t += 1) {
    dp[t] = {};
    back[t] = {};
    const word = words[t]!;
    for (const curr of states) {
      let bestScore = -Infinity;
      let bestPrev = states[0]!;
      const emit = Math.log(emitProb[curr]?.[word] ?? 1e-6);
      for (const prev of states) {
        const score = (dp[t - 1]![prev] ?? -Infinity) + Math.log(transProb[prev]?.[curr] ?? 1e-6) + emit;
        if (score > bestScore) {
          bestScore = score;
          bestPrev = prev;
        }
      }
      dp[t]![curr] = bestScore;
      back[t]![curr] = bestPrev;
    }
  }

  let lastState = states[0]!;
  let bestLast = -Infinity;
  const lastRow = dp[words.length - 1]!;
  for (const s of states) {
    if ((lastRow[s] ?? -Infinity) > bestLast) {
      bestLast = lastRow[s]!;
      lastState = s;
    }
  }

  const path = Array.from({ length: words.length }, () => lastState);
  for (let t = words.length - 2; t >= 0; t -= 1) {
    path[t] = back[t + 1]![path[t + 1]!]!;
  }
  return path;
}
