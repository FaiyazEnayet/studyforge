/**
 * Recursive-descent AST parser for the StudyForge schedule filter query DSL.
 */

import { QuerySyntaxError, tokenizeQuery, type QueryToken } from "./lexer.js";

export type LiteralValue = string | number | boolean;

export type QueryAst =
  | { readonly type: "and"; readonly left: QueryAst; readonly right: QueryAst }
  | { readonly type: "or"; readonly left: QueryAst; readonly right: QueryAst }
  | { readonly type: "not"; readonly operand: QueryAst }
  | {
      readonly type: "compare";
      readonly field: string;
      readonly op: "=" | "!=" | "<" | "<=" | ">" | ">=" | "~";
      readonly value: LiteralValue;
    }
  | {
      readonly type: "in";
      readonly field: string;
      readonly values: readonly LiteralValue[];
    }
  | { readonly type: "flag"; readonly field: string };

class Parser {
  private readonly tokens: readonly QueryToken[];
  private cursor = 0;

  constructor(tokens: readonly QueryToken[]) {
    this.tokens = tokens;
  }

  private peek(): QueryToken {
    return this.tokens[this.cursor] ?? { kind: "eof", value: "", position: 0 };
  }

  private consume(): QueryToken {
    const tok = this.peek();
    this.cursor += 1;
    return tok;
  }

  parse(): QueryAst {
    const expr = this.parseOr();
    const end = this.peek();
    if (end.kind !== "eof") {
      throw new QuerySyntaxError(`Unexpected token '${end.value}'`, end.position);
    }
    return expr;
  }

  private parseOr(): QueryAst {
    let left = this.parseAnd();
    while (this.peek().kind === "or") {
      this.consume();
      const right = this.parseAnd();
      left = { type: "or", left, right };
    }
    return left;
  }

  private parseAnd(): QueryAst {
    let left = this.parseUnary();
    while (this.peek().kind === "and") {
      this.consume();
      const right = this.parseUnary();
      left = { type: "and", left, right };
    }
    return left;
  }

  private parseUnary(): QueryAst {
    if (this.peek().kind === "not") {
      this.consume();
      return { type: "not", operand: this.parseUnary() };
    }
    return this.parsePrimary();
  }

  private parsePrimary(): QueryAst {
    const tok = this.peek();

    if (tok.kind === "lparen") {
      this.consume();
      const inner = this.parseOr();
      const close = this.peek();
      if (close.kind !== "rparen") {
        throw new QuerySyntaxError("Expected closing ')'", close.position);
      }
      this.consume();
      return inner;
    }

    if (tok.kind !== "ident") {
      throw new QuerySyntaxError(`Expected field name or '(' but got '${tok.value || "end"}'`, tok.position);
    }

    const fieldTok = this.consume();
    const field = fieldTok.value.toLowerCase();
    const next = this.peek();

    if (next.kind === "in") {
      this.consume();
      const open = this.peek();
      if (open.kind !== "lparen") {
        throw new QuerySyntaxError("Expected '(' after IN", open.position);
      }
      this.consume();
      const values: LiteralValue[] = [];
      if (this.peek().kind !== "rparen") {
        while (true) {
          values.push(this.parseLiteral());
          if (this.peek().kind === "comma") {
            this.consume();
            continue;
          }
          break;
        }
      }
      const close = this.peek();
      if (close.kind !== "rparen") {
        throw new QuerySyntaxError("Expected ')' closing IN list", close.position);
      }
      this.consume();
      return { type: "in", field, values };
    }

    if (next.kind === "op") {
      const opTok = this.consume();
      const op = opTok.value as "=" | "!=" | "<" | "<=" | ">" | ">=" | "~";
      const value = this.parseLiteral();
      return { type: "compare", field, op, value };
    }

    return { type: "flag", field };
  }

  private parseLiteral(): LiteralValue {
    const tok = this.peek();
    if (tok.kind === "string") {
      this.consume();
      return tok.value;
    }
    if (tok.kind === "number") {
      this.consume();
      return Number(tok.value);
    }
    if (tok.kind === "true") {
      this.consume();
      return true;
    }
    if (tok.kind === "false") {
      this.consume();
      return false;
    }
    if (tok.kind === "ident") {
      this.consume();
      return tok.value;
    }
    throw new QuerySyntaxError(`Expected literal value but got '${tok.value || "end"}'`, tok.position);
  }
}

/**
 * Parse a query DSL expression string into a validated AST.
 */
export function parseQuery(input: string): QueryAst {
  const trimmed = input.trim();
  if (trimmed.length === 0) {
    throw new QuerySyntaxError("Query cannot be empty", 0);
  }
  const tokens = tokenizeQuery(trimmed);
  return new Parser(tokens).parse();
}
