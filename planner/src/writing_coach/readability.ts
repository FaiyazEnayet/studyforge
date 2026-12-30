export interface ReadabilityStats {
  wordCount: number;
  sentenceCount: number;
  syllableCount: number;
  complexWordCount: number;
  characterCount: number;
  avgWordsPerSentence: number;
  avgSyllablesPerWord: number;
  fleschReadingEase: number;
  fleschKincaidGrade: number;
  smogIndex: number;
  colemanLiauIndex: number;
  automatedReadabilityIndex: number;
  readingLevelLabel: "Elementary" | "Middle School" | "High School" | "College" | "Graduate";
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function extractWords(text: string): string[] {
  const matches = text.match(/[A-Za-z]+(?:'[A-Za-z]+)*/g);
  return matches ? matches : [];
}

export function splitSentences(text: string): string[] {
  const cleaned = text.replace(/\b(?:Mr|Mrs|Ms|Dr|Prof|St|e\.g|i\.e|vs|etc)\./gi, (m) =>
    m.replace(/\./g, ""),
  );
  const parts = cleaned
    .split(/[.!?]+(?:\s+|$)/)
    .map((s) => s.trim())
    .filter((s) => extractWords(s).length > 0);
  return parts;
}

export function countSyllables(rawWord: string): number {
  const word = rawWord.toLowerCase().replace(/[^a-z]/g, "");
  if (!word) {
    return 0;
  }
  if (word.length <= 3) {
    return 1;
  }
  let normalized = word.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, "");
  normalized = normalized.replace(/^y/, "");
  const vowelGroups = normalized.match(/[aeiouy]{1,2}/g);
  const count = vowelGroups ? vowelGroups.length : 1;
  return Math.max(1, count);
}

export function analyzeReadability(text: string): ReadabilityStats {
  const words = extractWords(text);
  const sentences = splitSentences(text);
  const wordCount = words.length;
  const sentenceCount = Math.max(1, sentences.length);

  if (wordCount === 0) {
    return {
      wordCount: 0,
      sentenceCount: 0,
      syllableCount: 0,
      complexWordCount: 0,
      characterCount: 0,
      avgWordsPerSentence: 0,
      avgSyllablesPerWord: 0,
      fleschReadingEase: 0,
      fleschKincaidGrade: 0,
      smogIndex: 0,
      colemanLiauIndex: 0,
      automatedReadabilityIndex: 0,
      readingLevelLabel: "Elementary",
    };
  }

  let syllableCount = 0;
  let complexWordCount = 0;
  let characterCount = 0;

  for (const w of words) {
    const s = countSyllables(w);
    syllableCount += s;
    if (s >= 3) {
      complexWordCount += 1;
    }
    characterCount += w.replace(/[^A-Za-z]/g, "").length;
  }

  const avgWordsPerSentence = wordCount / sentenceCount;
  const avgSyllablesPerWord = syllableCount / wordCount;

  const fleschReadingEase =
    206.835 - 1.015 * avgWordsPerSentence - 84.6 * avgSyllablesPerWord;
  const fleschKincaidGrade =
    0.39 * avgWordsPerSentence + 11.8 * avgSyllablesPerWord - 15.59;
  const smogIndex =
    1.043 * Math.sqrt(complexWordCount * (30 / sentenceCount)) + 3.1291;
  const L = (characterCount / wordCount) * 100;
  const S = (sentenceCount / wordCount) * 100;
  const colemanLiauIndex = 0.0588 * L - 0.296 * S - 15.8;
  const automatedReadabilityIndex =
    4.71 * (characterCount / wordCount) + 0.5 * avgWordsPerSentence - 21.43;

  let readingLevelLabel: ReadabilityStats["readingLevelLabel"];
  if (fleschKincaidGrade < 6) {
    readingLevelLabel = "Elementary";
  } else if (fleschKincaidGrade < 9) {
    readingLevelLabel = "Middle School";
  } else if (fleschKincaidGrade < 13) {
    readingLevelLabel = "High School";
  } else if (fleschKincaidGrade < 17) {
    readingLevelLabel = "College";
  } else {
    readingLevelLabel = "Graduate";
  }

  return {
    wordCount,
    sentenceCount: sentences.length,
    syllableCount,
    complexWordCount,
    characterCount,
    avgWordsPerSentence: round2(avgWordsPerSentence),
    avgSyllablesPerWord: round2(avgSyllablesPerWord),
    fleschReadingEase: round2(fleschReadingEase),
    fleschKincaidGrade: round2(fleschKincaidGrade),
    smogIndex: round2(smogIndex),
    colemanLiauIndex: round2(colemanLiauIndex),
    automatedReadabilityIndex: round2(automatedReadabilityIndex),
    readingLevelLabel,
  };
}
