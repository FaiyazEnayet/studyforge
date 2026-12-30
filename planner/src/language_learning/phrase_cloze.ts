/**
 * Phrase-pattern cloze builder turning example sentences and target phrases
 * into active-recall fill-in-the-blank drills.
 */

export interface PhraseClozeDrill {
  readonly prompt: string;
  readonly targetPhrase: string;
  readonly fullSentence: string;
  readonly hintLength: number;
}

export function buildPhraseClozeDrill(
  sentence: string,
  targetPhrase: string,
): PhraseClozeDrill | null {
  const idx = sentence.toLowerCase().indexOf(targetPhrase.toLowerCase());
  if (idx === -1 || !targetPhrase.trim()) return null;
  const matched = sentence.slice(idx, idx + targetPhrase.length);
  const blank = matched
    .split(/\s+/)
    .map((w) => "_".repeat(Math.max(3, w.length)))
    .join(" ");
  const prompt = `${sentence.slice(0, idx)}${blank}${sentence.slice(idx + matched.length)}`;
  return {
    prompt,
    targetPhrase: matched,
    fullSentence: sentence,
    hintLength: matched.replace(/\s+/g, "").length,
  };
}
