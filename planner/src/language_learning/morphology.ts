/**
 * Lightweight English morphological stemmer and affix extractor for grouping
 * vocabulary lemmas during study deck indexing.
 */

const PREFIXES = ["un", "re", "in", "im", "dis", "pre", "sub", "mis", "non", "over", "under"];
const SUFFIXES = [
  "ization", "ational", "fulness", "ousness", "iveness", "tional",
  "ations", "ment", "ness", "able", "ible", "tion", "sion", "ence",
  "ance", "ing", "ied", "ies", "ers", "est", "ful", "ous", "ive",
  "ize", "ise", "ed", "er", "ly", "es", "s",
];

/**
 * Compute a lightweight normalized stem for grouping related word forms.
 */
export function stemWord(word: string): string {
  let w = word.toLowerCase().replace(/[^a-z]/g, "");
  if (w.length <= 3) return w;
  for (const suf of SUFFIXES) {
    if (w.endsWith(suf) && w.length - suf.length >= 3) {
      w = w.slice(0, -suf.length);
      break;
    }
  }
  if (w.endsWith("i") && w.length >= 4) {
    w = `${w.slice(0, -1)}y`;
  }
  return w;
}

/**
 * Detect likely prefix/stem/suffix decomposition of an English word.
 */
export function decomposeMorphology(word: string): {
  readonly original: string;
  readonly prefix: string | null;
  readonly stem: string;
  readonly suffix: string | null;
} {
  const lower = word.toLowerCase().replace(/[^a-z]/g, "");
  let prefix: string | null = null;
  let core = lower;
  for (const p of PREFIXES) {
    if (core.startsWith(p) && core.length - p.length >= 4) {
      prefix = p;
      core = core.slice(p.length);
      break;
    }
  }
  let suffix: string | null = null;
  for (const s of SUFFIXES) {
    if (core.endsWith(s) && core.length - s.length >= 3) {
      suffix = s;
      core = core.slice(0, -s.length);
      break;
    }
  }
  return { original: word, prefix, stem: core, suffix };
}
