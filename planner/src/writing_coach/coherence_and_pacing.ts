import { extractWords } from "./readability.js";

export interface OutlineSection {
  id: string;
  heading: string;
  body: string;
}

export interface CoherenceResult {
  overallScore: number;
  thesisCoverage: number;
  avgSectionTransition: number;
  sectionScores: Array<{
    sectionId: string;
    heading: string;
    thesisOverlap: number;
    prevTransitionOverlap: number;
    missingKeyTerms: string[];
  }>;
}

const STOPWORDS = new Set([
  "the", "and", "for", "that", "this", "with", "from", "into", "about", "which",
  "their", "there", "these", "those", "have", "has", "had", "were", "been", "being",
  "would", "could", "should", "also", "only", "more", "most", "some", "such", "than",
  "then", "them", "they", "when", "where", "while", "what", "will", "your", "over",
]);

function contentTerms(text: string): Set<string> {
  const result = new Set<string>();
  for (const w of extractWords(text)) {
    const lower = w.toLowerCase();
    if (lower.length >= 4 && !STOPWORDS.has(lower)) {
      result.add(lower);
    }
  }
  return result;
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) {
    return 0;
  }
  let shared = 0;
  for (const item of a) {
    if (b.has(item)) {
      shared += 1;
    }
  }
  const union = a.size + b.size - shared;
  return union === 0 ? 0 : shared / union;
}

function coverage(target: Set<string>, source: Set<string>): number {
  if (target.size === 0) {
    return 1;
  }
  let hits = 0;
  for (const item of target) {
    if (source.has(item)) {
      hits += 1;
    }
  }
  return hits / target.size;
}

export function scoreOutlineCoherence(
  thesis: string,
  sections: ReadonlyArray<OutlineSection>,
): CoherenceResult {
  const thesisTerms = contentTerms(thesis);
  const coveredGlobal = new Set<string>();
  const sectionScores: CoherenceResult["sectionScores"] = [];

  let prevTerms: Set<string> | null = null;
  let transitionSum = 0;
  let transitionCount = 0;

  for (const section of sections) {
    const sTerms = contentTerms(`${section.heading} ${section.body}`);
    const thesisOverlap = coverage(thesisTerms, sTerms);
    const missingKeyTerms: string[] = [];
    for (const term of thesisTerms) {
      if (sTerms.has(term)) {
        coveredGlobal.add(term);
      } else {
        missingKeyTerms.push(term);
      }
    }

    let prevTransitionOverlap = 0;
    if (prevTerms !== null) {
      prevTransitionOverlap = jaccard(prevTerms, sTerms);
      transitionSum += prevTransitionOverlap;
      transitionCount += 1;
    }

    sectionScores.push({
      sectionId: section.id,
      heading: section.heading,
      thesisOverlap: Math.round(thesisOverlap * 1000) / 1000,
      prevTransitionOverlap: Math.round(prevTransitionOverlap * 1000) / 1000,
      missingKeyTerms: missingKeyTerms.slice(0, 6),
    });
    prevTerms = sTerms;
  }

  const thesisCoverage =
    thesisTerms.size === 0 ? 1 : coveredGlobal.size / thesisTerms.size;
  const avgSectionTransition =
    transitionCount === 0 ? 0 : transitionSum / transitionCount;
  const overallScore = Math.round(
    (thesisCoverage * 0.65 + Math.min(1, avgSectionTransition * 2.5) * 0.35) * 100,
  );

  return {
    overallScore,
    thesisCoverage: Math.round(thesisCoverage * 1000) / 1000,
    avgSectionTransition: Math.round(avgSectionTransition * 1000) / 1000,
    sectionScores,
  };
}

export interface CitationReport {
  totalWords: number;
  citationCount: number;
  uniqueCitationKeys: string[];
  citationsPer500Words: number;
  uncitedClaimParagraphs: number[];
  status: "sparse" | "balanced" | "dense";
}

const CITATION_PATTERNS = [
  /\[(?:\d+(?:[,\s-]+\d+)*)\]/g,
  /\([A-Z][A-Za-z-]+(?:\s+et\s+al\.)?,?\s+\d{4}[a-z]?\)/g,
  /\\cite\{[^}]+\}/g,
];

const CLAIM_KEYWORDS = /\b(?:shows?|proves?|demonstrates?|indicates?|percent|%|million|billion|study|data|evidence|results?)\b/i;

export function checkCitationDensity(text: string): CitationReport {
  const words = extractWords(text);
  const keys = new Set<string>();
  let citationCount = 0;

  for (const pattern of CITATION_PATTERNS) {
    pattern.lastIndex = 0;
    const matches = text.match(pattern);
    if (matches) {
      for (const m of matches) {
        citationCount += 1;
        keys.add(m.trim());
      }
    }
  }

  const paragraphs = text
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
  const uncitedClaimParagraphs: number[] = [];

  for (let i = 0; i < paragraphs.length; i += 1) {
    const p = paragraphs[i] ?? "";
    const hasClaim = CLAIM_KEYWORDS.test(p) || /\b\d{2,}\b/.test(p);
    let hasCitation = false;
    for (const pattern of CITATION_PATTERNS) {
      pattern.lastIndex = 0;
      if (pattern.test(p)) {
        hasCitation = true;
        break;
      }
    }
    if (hasClaim && !hasCitation) {
      uncitedClaimParagraphs.push(i);
    }
  }

  const citationsPer500Words =
    words.length === 0 ? 0 : Math.round((citationCount / words.length) * 500 * 100) / 100;

  let status: CitationReport["status"];
  if (citationsPer500Words < 1.5) {
    status = "sparse";
  } else if (citationsPer500Words <= 6) {
    status = "balanced";
  } else {
    status = "dense";
  }

  return {
    totalWords: words.length,
    citationCount,
    uniqueCitationKeys: Array.from(keys),
    citationsPer500Words,
    uncitedClaimParagraphs,
    status,
  };
}

export interface WordPacingPlan {
  targetWords: number;
  currentWords: number;
  remainingWords: number;
  daysLeft: number;
  wordsPerDay: number;
  onTrack: boolean;
  schedule: Array<{ day: number; plannedWords: number; cumulativeWords: number }>;
}

export function planWordCountPacing(
  targetWords: number,
  currentWords: number,
  daysLeft: number,
  bufferDays = 1,
  dailyWeights?: ReadonlyArray<number>,
): WordPacingPlan {
  const remainingWords = Math.max(0, targetWords - currentWords);
  const safeDays = Math.max(1, Math.floor(daysLeft));
  const writingDays = Math.max(1, safeDays - Math.max(0, Math.floor(bufferDays)));

  const weights =
    dailyWeights && dailyWeights.length === writingDays
      ? dailyWeights.map((w) => Math.max(0, w))
      : Array.from({ length: writingDays }, () => 1);
  const weightSum = weights.reduce((a, b) => a + b, 0) || writingDays;

  const schedule: WordPacingPlan["schedule"] = [];
  let cumulative = currentWords;
  for (let d = 0; d < writingDays; d += 1) {
    const share =
      d === writingDays - 1
        ? targetWords - cumulative
        : Math.round((remainingWords * (weights[d] ?? 0)) / weightSum);
    const plannedWords = Math.max(0, share);
    cumulative += plannedWords;
    schedule.push({ day: d + 1, plannedWords, cumulativeWords: cumulative });
  }

  const wordsPerDay = Math.ceil(remainingWords / writingDays);
  return {
    targetWords,
    currentWords,
    remainingWords,
    daysLeft: safeDays,
    wordsPerDay,
    onTrack: wordsPerDay <= 1000,
    schedule,
  };
}
