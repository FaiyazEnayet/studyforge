/**
 * Lexer for the StudyForge schedule filter query DSL.
 *
 * Example queries:
 *   day >= 0 AND day <= 6 AND duration >= 45
 *   (topic = "math" OR topic ~ "calc") AND NOT completed
 *   kind IN ("study", "practice") AND start < 12:00
 */

export type TokenKind =
  | "ident"
  | "string"
  | "number"
  | "op"
  | "and"
  | "or"
  | "not"
  | "in"
  | "true"
  | "false"
  | "lparen"
  | "rparen"
  | "comma"
  | "eof";

export interface QueryToken {
  readonly kind: TokenKind;
  readonly value: string;
  readonly position: number;
}

export class QuerySyntaxError extends Error {
  readonly position: number;

  constructor(message: string, position: number) {
    super(`${message} (at position ${position})`);
    this.name = "QuerySyntaxError";
    this.position = position;
  }
}

const KEYWORDS: Readonly<Record<string, TokenKind>> = {
  and: "and",
  or: "or",
  not: "not",
  in: "in",
  true: "true",
  false: "false",
};

/**
 * Tokenize a query DSL string into typed tokens.
 */
export function tokenizeQuery(input: string): QueryToken[] {
  const tokens: QueryToken[] = [];
  let i = 0;

  while (i < input.length) {
    const ch = input[i]!;

    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }

    if (ch === "(") {
      tokens.push({ kind: "lparen", value: "(", position: i });
      i += 1;
      continue;
    }
    if (ch === ")") {
      tokens.push({ kind: "rparen", value: ")", position: i });
      i += 1;
      continue;
    }
    if (ch === ",") {
      tokens.push({ kind: "comma", value: ",", position: i });
      i += 1;
      continue;
    }

    const two = input.slice(i, i + 2);
    if (two === ">=" || two === "<=" || two === "!=" || two === "==") {
      tokens.push({ kind: "op", value: two === "==" ? "=" : two, position: i });
      i += 2;
      continue;
    }
    if (ch === "=" || ch === "<" || ch === ">" || ch === "~") {
      tokens.push({ kind: "op", value: ch, position: i });
      i += 1;
      continue;
    }

    if (ch === '"' || ch === "'") {
      const quote = ch;
      const start = i;
      i += 1;
      let str = "";
      let closed = false;
      while (i < input.length) {
        const cur = input[i]!;
        if (cur === "\\" && i + 1 < input.length) {
          str += input[i + 1]!;
          i += 2;
          continue;
        }
        if (cur === quote) {
          closed = true;
          i += 1;
          break;
        }
        str += cur;
        i += 1;
      }
      if (!closed) {
        throw new QuerySyntaxError("Unterminated string literal", start);
      }
      tokens.push({ kind: "string", value: str, position: start });
      continue;
    }

    if (/[0-9]/.test(ch) || (ch === "-" && i + 1 < input.length && /[0-9]/.test(input[i + 1]!))) {
      const start = i;
      i += 1;
      while (i < input.length && /[0-9.:]/.test(input[i]!)) {
        i += 1;
      }
      const raw = input.slice(start, i);
      if (raw.includes(":")) {
        const parts = raw.split(":");
        if (parts.length !== 2) {
          throw new QuerySyntaxError(`Invalid time literal '${raw}'`, start);
        }
        const hh = Number(parts[0]);
        const mm = Number(parts[1]);
        if (!Number.isInteger(hh) || !Number.isInteger(mm) || hh < 0 || hh > 24 || mm < 0 || mm > 59) {
          throw new QuerySyntaxError(`Invalid clock time '${raw}'`, start);
        }
        tokens.push({ kind: "number", value: String(hh * 60 + mm), position: start });
      } else {
        const num = Number(raw);
        if (!Number.isFinite(num)) {
          throw new QuerySyntaxError(`Invalid number '${raw}'`, start);
        }
        tokens.push({ kind: "number", value: raw, position: start });
      }
      continue;
    }

    if (/[a-zA-Z_]/.test(ch)) {
      const start = i;
      i += 1;
      while (i < input.length && /[a-zA-Z0-9_.-]/.test(input[i]!)) {
        i += 1;
      }
      const word = input.slice(start, i);
      const kw = KEYWORDS[word.toLowerCase()];
      tokens.push({ kind: kw ?? "ident", value: word, position: start });
      continue;
    }

    throw new QuerySyntaxError(`Unexpected character '${ch}'`, i);
  }

  tokens.push({ kind: "eof", value: "", position: input.length });
  return tokens;
}
