import { extractWords, splitSentences } from "./readability.js";

export interface StyleFinding {
  kind: "passive_voice" | "filler_phrase" | "hedge_word" | "weasel_word";
  phrase: string;
  sentenceIndex: number;
  suggestion: string;
}

export interface StyleAuditReport {
  totalWords: number;
  sentenceCount: number;
  passiveSentenceCount: number;
  passiveRatio: number;
  fillerCount: number;
  hedgeCount: number;
  findings: StyleFinding[];
  clarityScore: number;
}

const FILLER_PHRASES: ReadonlyArray<{ pattern: RegExp; phrase: string; suggestion: string }> = [
  { pattern: /\bin order to\b/gi, phrase: "in order to", suggestion: "to" },
  { pattern: /\bdue to the fact that\b/gi, phrase: "due to the fact that", suggestion: "because" },
  { pattern: /\bat this point in time\b/gi, phrase: "at this point in time", suggestion: "now" },
  { pattern: /\bfor the purpose of\b/gi, phrase: "for the purpose of", suggestion: "to" },
  { pattern: /\bin the event that\b/gi, phrase: "in the event that", suggestion: "if" },
  { pattern: /\ba large number of\b/gi, phrase: "a large number of", suggestion: "many" },
  { pattern: /\bvery unique\b/gi, phrase: "very unique", suggestion: "unique" },
  { pattern: /\bbasically\b/gi, phrase: "basically", suggestion: "omit" },
  { pattern: /\bactually\b/gi, phrase: "actually", suggestion: "omit unless contrasting" },
  { pattern: /\bliterally\b/gi, phrase: "literally", suggestion: "omit unless non-figurative" },
  { pattern: /\bkind of\b/gi, phrase: "kind of", suggestion: "somewhat or omit" },
  { pattern: /\bsort of\b/gi, phrase: "sort of", suggestion: "somewhat or omit" },
];

const HEDGE_WORDS: ReadonlyArray<string> = [
  "arguably",
  "perhaps",
  "possibly",
  "seemingly",
  "somewhat",
  "apparently",
  "presumably",
  "might",
  "could",
];

const WEASEL_PHRASES: ReadonlyArray<string> = [
  "many people say",
  "studies show",
  "experts agree",
  "it is widely known",
  "clearly",
  "obviously",
];

const IRREGULAR_PARTICIPLES = new Set([
  "been",
  "done",
  "made",
  "given",
  "taken",
  "seen",
  "known",
  "written",
  "shown",
  "found",
  "built",
  "sent",
  "held",
  "kept",
  "left",
  "read",
  "said",
  "sold",
  "told",
  "won",
  "chosen",
  "broken",
  "spoken",
  "driven",
  "drawn",
  "thrown",
  "grown",
]);

const PASSIVE_REGEX = /\b(?:am|is|are|was|were|be|been|being)\s+(?:\w+ly\s+)?([a-z]+)\b/gi;

function isPastParticiple(word: string): boolean {
  const lower = word.toLowerCase();
  if (IRREGULAR_PARTICIPLES.has(lower)) {
    return true;
  }
  return lower.length > 4 && (lower.endsWith("ed") || lower.endsWith("en"));
}

export function auditStyle(text: string): StyleAuditReport {
  const words = extractWords(text);
  const sentences = splitSentences(text);
  const findings: StyleFinding[] = [];
  let passiveSentenceCount = 0;
  let fillerCount = 0;
  let hedgeCount = 0;

  for (let i = 0; i < sentences.length; i += 1) {
    const sentence = sentences[i] ?? "";
    let hasPassive = false;

    PASSIVE_REGEX.lastIndex = 0;
    let match: RegExpExecArray | null = PASSIVE_REGEX.exec(sentence);
    while (match !== null) {
      if (match[1] && isPastParticiple(match[1])) {
        hasPassive = true;
        findings.push({
          kind: "passive_voice",
          phrase: match[0],
          sentenceIndex: i,
          suggestion: "Consider active voice with an explicit actor.",
        });
      }
      match = PASSIVE_REGEX.exec(sentence);
    }
    if (hasPassive) {
      passiveSentenceCount += 1;
    }

    for (const entry of FILLER_PHRASES) {
      entry.pattern.lastIndex = 0;
      if (entry.pattern.test(sentence)) {
        fillerCount += 1;
        findings.push({
          kind: "filler_phrase",
          phrase: entry.phrase,
          sentenceIndex: i,
          suggestion: `Replace with "${entry.suggestion}".`,
        });
      }
    }

    const lowerSentence = sentence.toLowerCase();
    for (const hedge of HEDGE_WORDS) {
      const rx = new RegExp(`\\b${hedge}\\b`, "i");
      if (rx.test(lowerSentence)) {
        hedgeCount += 1;
        findings.push({
          kind: "hedge_word",
          phrase: hedge,
          sentenceIndex: i,
          suggestion: "State the claim directly or quantify uncertainty.",
        });
      }
    }

    for (const weasel of WEASEL_PHRASES) {
      if (lowerSentence.includes(weasel)) {
        findings.push({
          kind: "weasel_word",
          phrase: weasel,
          sentenceIndex: i,
          suggestion: "Cite a specific source or remove the vague qualifier.",
        });
      }
    }
  }

  const passiveRatio =
    sentences.length === 0
      ? 0
      : Math.round((passiveSentenceCount / sentences.length) * 1000) / 1000;
  const wordDenom = Math.max(1, words.length);
  const densityPenalty =
    ((passiveSentenceCount * 2 + fillerCount * 1.5 + hedgeCount * 0.75) / wordDenom) * 100;
  const clarityScore = Math.max(0, Math.min(100, Math.round(100 - densityPenalty * 2.2)));

  return {
    totalWords: words.length,
    sentenceCount: sentences.length,
    passiveSentenceCount,
    passiveRatio,
    fillerCount,
    hedgeCount,
    findings,
    clarityScore,
  };
}
