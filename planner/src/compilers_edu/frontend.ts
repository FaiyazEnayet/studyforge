export type MiniTokenKind =
  | "number"
  | "ident"
  | "let"
  | "print"
  | "op"
  | "lparen"
  | "rparen"
  | "assign"
  | "semi"
  | "eof";

export interface MiniToken {
  readonly kind: MiniTokenKind;
  readonly value: string;
  readonly pos: number;
}

export function tokenizeMiniLang(source: string): MiniToken[] {
  const tokens: MiniToken[] = [];
  let i = 0;
  while (i < source.length) {
    const ch = source[i] ?? "";
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === "/" && source[i + 1] === "/") {
      while (i < source.length && source[i] !== "\n") i += 1;
      continue;
    }
    if (/[0-9]/.test(ch)) {
      const start = i;
      while (i < source.length && /[0-9.]/.test(source[i] ?? "")) i += 1;
      tokens.push({ kind: "number", value: source.slice(start, i), pos: start });
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      const start = i;
      while (i < source.length && /[A-Za-z0-9_]/.test(source[i] ?? "")) i += 1;
      const word = source.slice(start, i);
      const kind: MiniTokenKind = word === "let" ? "let" : word === "print" ? "print" : "ident";
      tokens.push({ kind, value: word, pos: start });
      continue;
    }
    if ("+-*/".includes(ch)) {
      tokens.push({ kind: "op", value: ch, pos: i });
      i += 1;
      continue;
    }
    if (ch === "(") tokens.push({ kind: "lparen", value: ch, pos: i++ });
    else if (ch === ")") tokens.push({ kind: "rparen", value: ch, pos: i++ });
    else if (ch === "=") tokens.push({ kind: "assign", value: ch, pos: i++ });
    else if (ch === ";") tokens.push({ kind: "semi", value: ch, pos: i++ });
    else throw new Error(`Unexpected token '${ch}' at position ${i}`);
  }
  tokens.push({ kind: "eof", value: "", pos: source.length });
  return tokens;
}

export type MiniExpr =
  | { readonly kind: "num"; readonly value: number }
  | { readonly kind: "var"; readonly name: string }
  | { readonly kind: "bin"; readonly op: "+" | "-" | "*" | "/"; readonly left: MiniExpr; readonly right: MiniExpr };

export type MiniStmt =
  | { readonly kind: "let"; readonly name: string; readonly expr: MiniExpr }
  | { readonly kind: "print"; readonly expr: MiniExpr };

export function parseMiniProgram(source: string): MiniStmt[] {
  const tokens = tokenizeMiniLang(source);
  let pos = 0;
  const peek = (): MiniToken => tokens[pos] ?? { kind: "eof", value: "", pos: source.length };
  const consume = (): MiniToken => {
    const t = peek();
    pos += 1;
    return t;
  };

  const parsePrimary = (): MiniExpr => {
    const tok = peek();
    if (tok.kind === "number") {
      consume();
      return { kind: "num", value: Number(tok.value) };
    }
    if (tok.kind === "ident") {
      consume();
      return { kind: "var", name: tok.value };
    }
    if (tok.kind === "lparen") {
      consume();
      const inner = parseAddSub();
      if (consume().kind !== "rparen") {
        throw new Error(`Expected ')' near position ${peek().pos}`);
      }
      return inner;
    }
    throw new Error(`Unexpected token '${tok.value}' in expression at ${tok.pos}`);
  };

  const parseMulDiv = (): MiniExpr => {
    let left = parsePrimary();
    while (peek().kind === "op" && (peek().value === "*" || peek().value === "/")) {
      const op = consume().value as "*" | "/";
      const right = parsePrimary();
      left = { kind: "bin", op, left, right };
    }
    return left;
  };

  const parseAddSub = (): MiniExpr => {
    let left = parseMulDiv();
    while (peek().kind === "op" && (peek().value === "+" || peek().value === "-")) {
      const op = consume().value as "+" | "-";
      const right = parseMulDiv();
      left = { kind: "bin", op, left, right };
    }
    return left;
  };

  const stmts: MiniStmt[] = [];
  while (peek().kind !== "eof") {
    const tok = peek();
    if (tok.kind === "let") {
      consume();
      const nameTok = consume();
      if (nameTok.kind !== "ident") {
        throw new Error(`Expected identifier after 'let' at ${nameTok.pos}`);
      }
      if (consume().kind !== "assign") {
        throw new Error(`Expected '=' after identifier '${nameTok.value}'`);
      }
      const expr = parseAddSub();
      if (peek().kind === "semi") consume();
      stmts.push({ kind: "let", name: nameTok.value, expr });
    } else if (tok.kind === "print") {
      consume();
      const expr = parseAddSub();
      if (peek().kind === "semi") consume();
      stmts.push({ kind: "print", expr });
    } else {
      throw new Error(`Unexpected statement start '${tok.value}' at ${tok.pos}`);
    }
  }
  return stmts;
}
