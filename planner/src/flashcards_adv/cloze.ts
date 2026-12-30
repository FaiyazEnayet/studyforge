/**
 * Cloze deletion parser, validator, card expander, and sibling scheduler
 * supporting `{{c1::answer}}` and `{{c1::answer::hint}}` notation.
 */

export interface ClozeToken {
  readonly index: number;
  readonly answer: string;
  readonly hint?: string;
  readonly start: number;
  readonly end: number;
}

export interface ClozeCardVariant {
  readonly cardIndex: number;
  readonly prompt: string;
  readonly answer: string;
  readonly revealedAnswers: readonly string[];
}

export interface ClozeValidationResult {
  readonly valid: boolean;
  readonly errors: readonly string[];
  readonly warnings: readonly string[];
  readonly tokens: readonly ClozeToken[];
}

const CLOZE_RE = /\{\{c(\d+)::([^{}:]+)(?:::([^{}]+))?\}\}/g;

/**
 * Parse all valid cloze deletion markers from a note template string.
 */
export function parseClozeTemplate(template: string): readonly ClozeToken[] {
  const tokens: ClozeToken[] = [];
  const re = new RegExp(CLOZE_RE.source, "g");
  let match: RegExpExecArray | null;
  while ((match = re.exec(template)) !== null) {
    const idx = Number(match[1]);
    const answer = match[2]!.trim();
    const hint = match[3]?.trim();
    tokens.push({
      index: idx,
      answer,
      ...(hint ? { hint } : {}),
      start: match.index,
      end: match.index + match[0].length,
    });
  }
  return tokens;
}

/**
 * Validate cloze syntax for balanced braces, non-empty answers, contiguous
 * indices, and absence of malformed markers.
 */
export function validateClozeTemplate(template: string): ClozeValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  const openCount = (template.match(/\{\{/g) ?? []).length;
  const closeCount = (template.match(/\}\}/g) ?? []).length;
  if (openCount !== closeCount) {
    errors.push(`Unbalanced cloze braces: ${openCount} opening vs ${closeCount} closing`);
  }

  const tokens = parseClozeTemplate(template);
  if (tokens.length === 0) {
    errors.push("No valid cloze markers found");
  }

  for (const tok of tokens) {
    if (tok.index <= 0) {
      errors.push(`Cloze index must be >= 1, got c${tok.index}`);
    }
    if (!tok.answer) {
      errors.push(`Cloze c${tok.index} has an empty answer`);
    }
    if (tok.answer.split(/\s+/).length > 10) {
      warnings.push(`Cloze c${tok.index} answer exceeds 10 words; consider splitting`);
    }
  }

  const uniqueIndices = [...new Set(tokens.map((t) => t.index))].sort((a, b) => a - b);
  for (let i = 0; i < uniqueIndices.length; i++) {
    if (uniqueIndices[i] !== i + 1) {
      warnings.push(`Non-contiguous cloze indices detected: [${uniqueIndices.join(", ")}]`);
      break;
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    tokens,
  };
}

/**
 * Expand a cloze template into one prompt/answer card variant per unique index.
 */
export function expandClozeVariants(template: string): readonly ClozeCardVariant[] {
  const tokens = parseClozeTemplate(template);
  const indices = [...new Set(tokens.map((t) => t.index))].sort((a, b) => a - b);
  const variants: ClozeCardVariant[] = [];

  for (const targetIdx of indices) {
    const prompt = template.replace(CLOZE_RE, (_full, numStr, ans, hint) => {
      const idx = Number(numStr);
      if (idx === targetIdx) {
        return hint ? `[${String(hint).trim()}]` : "[...]";
      }
      return String(ans).trim();
    });

    const answer = template.replace(CLOZE_RE, (_full, _numStr, ans) => String(ans).trim());
    const revealedAnswers = tokens
      .filter((t) => t.index === targetIdx)
      .map((t) => t.answer);

    variants.push({
      cardIndex: targetIdx,
      prompt,
      answer,
      revealedAnswers,
    });
  }

  return variants;
}

/**
 * Compute staggered due-day offsets for sibling cloze cards so they do not
 * all collide on the same review day.
 */
export function computeSiblingBurialOffsets(
  siblingCount: number,
  baseDueDay: number,
  minSpacingDays = 1,
): readonly number[] {
  const spacing = Math.max(1, Math.floor(minSpacingDays));
  const offsets: number[] = [];
  for (let i = 0; i < Math.max(0, siblingCount); i++) {
    offsets.push(baseDueDay + i * spacing);
  }
  return offsets;
}
