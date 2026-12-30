/**
 * Symbolic math expression AST parser, evaluator, differentiator, algebraic
 * simplifier, and LaTeX formatter supporting +, -, *, /, ^, unary negation,
 * parentheses, variables, and elementary functions (sin, cos, exp, ln, sqrt).
 */

export type ExprNode =
  | { readonly kind: "num"; readonly value: number }
  | { readonly kind: "var"; readonly name: string }
  | { readonly kind: "neg"; readonly arg: ExprNode }
  | { readonly kind: "bin"; readonly op: "+" | "-" | "*" | "/" | "^"; readonly left: ExprNode; readonly right: ExprNode }
  | { readonly kind: "fn"; readonly name: "sin" | "cos" | "exp" | "ln" | "sqrt"; readonly arg: ExprNode };

type Token =
  | { readonly t: "num"; readonly v: number }
  | { readonly t: "id"; readonly v: string }
  | { readonly t: "op"; readonly v: string }
  | { readonly t: "lparen" }
  | { readonly t: "rparen" };

function tokenizeExpr(input: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < input.length) {
    const ch = input[i]!;
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let j = i;
      while (j < input.length && /[0-9.]/.test(input[j]!)) j++;
      const num = Number(input.slice(i, j));
      if (!Number.isFinite(num)) throw new Error(`Invalid number near index ${i}`);
      tokens.push({ t: "num", v: num });
      i = j;
      continue;
    }
    if (/[a-zA-Z_]/.test(ch)) {
      let j = i;
      while (j < input.length && /[a-zA-Z0-9_]/.test(input[j]!)) j++;
      tokens.push({ t: "id", v: input.slice(i, j) });
      i = j;
      continue;
    }
    if (ch === "(") {
      tokens.push({ t: "lparen" });
      i++;
      continue;
    }
    if (ch === ")") {
      tokens.push({ t: "rparen" });
      i++;
      continue;
    }
    if ("+-*/^".includes(ch)) {
      tokens.push({ t: "op", v: ch });
      i++;
      continue;
    }
    throw new Error(`Unexpected character '${ch}' at index ${i}`);
  }
  return tokens;
}

const KNOWN_FNS = new Set(["sin", "cos", "exp", "ln", "sqrt"]);

/**
 * Parse an infix math expression string into an AST.
 */
export function parseExpression(input: string): ExprNode {
  const tokens = tokenizeExpr(input);
  let pos = 0;

  const peek = (): Token | undefined => tokens[pos];
  const consume = (): Token => {
    const tok = tokens[pos];
    if (!tok) throw new Error("Unexpected end of expression");
    pos += 1;
    return tok;
  };

  const parseAddSub = (): ExprNode => {
    let left = parseMulDiv();
    while (true) {
      const p = peek();
      if (p?.t === "op" && (p.v === "+" || p.v === "-")) {
        consume();
        const right = parseMulDiv();
        left = { kind: "bin", op: p.v, left, right };
      } else {
        break;
      }
    }
    return left;
  };

  const parseMulDiv = (): ExprNode => {
    let left = parseUnary();
    while (true) {
      const p = peek();
      if (p?.t === "op" && (p.v === "*" || p.v === "/")) {
        consume();
        const right = parseUnary();
        left = { kind: "bin", op: p.v, left, right };
      } else {
        break;
      }
    }
    return left;
  };

  const parseUnary = (): ExprNode => {
    const p = peek();
    if (p?.t === "op" && p.v === "-") {
      consume();
      return { kind: "neg", arg: parseUnary() };
    }
    if (p?.t === "op" && p.v === "+") {
      consume();
      return parseUnary();
    }
    return parsePower();
  };

  const parsePower = (): ExprNode => {
    const base = parsePrimary();
    const p = peek();
    if (p?.t === "op" && p.v === "^") {
      consume();
      const exp = parseUnary();
      return { kind: "bin", op: "^", left: base, right: exp };
    }
    return base;
  };

  const parsePrimary = (): ExprNode => {
    const tok = consume();
    if (tok.t === "num") return { kind: "num", value: tok.v };
    if (tok.t === "id") {
      if (peek()?.t === "lparen" && KNOWN_FNS.has(tok.v)) {
        consume();
        const arg = parseAddSub();
        const close = consume();
        if (close.t !== "rparen") throw new Error("Expected ')' after function argument");
        return { kind: "fn", name: tok.v as "sin" | "cos" | "exp" | "ln" | "sqrt", arg };
      }
      return { kind: "var", name: tok.v };
    }
    if (tok.t === "lparen") {
      const inner = parseAddSub();
      const close = consume();
      if (close.t !== "rparen") throw new Error("Expected ')'");
      return inner;
    }
    throw new Error("Unexpected token in primary expression");
  };

  const ast = parseAddSub();
  if (pos !== tokens.length) throw new Error("Trailing tokens in expression");
  return ast;
}

/**
 * Evaluate an AST under a variable binding map.
 */
export function evaluateExpression(
  node: ExprNode,
  env: Readonly<Record<string, number>> = {},
): number {
  switch (node.kind) {
    case "num":
      return node.value;
    case "var": {
      if (node.name in env) return env[node.name]!;
      if (node.name === "pi") return Math.PI;
      if (node.name === "e") return Math.E;
      throw new Error(`Unbound variable '${node.name}'`);
    }
    case "neg":
      return -evaluateExpression(node.arg, env);
    case "bin": {
      const l = evaluateExpression(node.left, env);
      const r = evaluateExpression(node.right, env);
      if (node.op === "+") return l + r;
      if (node.op === "-") return l - r;
      if (node.op === "*") return l * r;
      if (node.op === "/") return l / r;
      return Math.pow(l, r);
    }
    case "fn": {
      const a = evaluateExpression(node.arg, env);
      if (node.name === "sin") return Math.sin(a);
      if (node.name === "cos") return Math.cos(a);
      if (node.name === "exp") return Math.exp(a);
      if (node.name === "ln") return Math.log(a);
      return Math.sqrt(a);
    }
  }
}

/**
 * Simplify constant folds and algebraic identity rules (0 + x, 1 * x, x^1, x^0).
 */
export function simplifyExpression(node: ExprNode): ExprNode {
  if (node.kind === "num" || node.kind === "var") return node;
  if (node.kind === "neg") {
    const a = simplifyExpression(node.arg);
    if (a.kind === "num") return { kind: "num", value: -a.value };
    if (a.kind === "neg") return a.arg;
    return { kind: "neg", arg: a };
  }
  if (node.kind === "fn") {
    const a = simplifyExpression(node.arg);
    if (a.kind === "num") return { kind: "num", value: evaluateExpression({ kind: "fn", name: node.name, arg: a }) };
    return { kind: "fn", name: node.name, arg: a };
  }

  const l = simplifyExpression(node.left);
  const r = simplifyExpression(node.right);
  if (l.kind === "num" && r.kind === "num") {
    return { kind: "num", value: evaluateExpression({ kind: "bin", op: node.op, left: l, right: r }) };
  }

  if (node.op === "+") {
    if (l.kind === "num" && l.value === 0) return r;
    if (r.kind === "num" && r.value === 0) return l;
  } else if (node.op === "-") {
    if (r.kind === "num" && r.value === 0) return l;
    if (l.kind === "num" && l.value === 0) return { kind: "neg", arg: r };
  } else if (node.op === "*") {
    if ((l.kind === "num" && l.value === 0) || (r.kind === "num" && r.value === 0)) {
      return { kind: "num", value: 0 };
    }
    if (l.kind === "num" && l.value === 1) return r;
    if (r.kind === "num" && r.value === 1) return l;
  } else if (node.op === "/") {
    if (l.kind === "num" && l.value === 0) return { kind: "num", value: 0 };
    if (r.kind === "num" && r.value === 1) return l;
  } else if (node.op === "^") {
    if (r.kind === "num" && r.value === 0) return { kind: "num", value: 1 };
    if (r.kind === "num" && r.value === 1) return l;
  }

  return { kind: "bin", op: node.op, left: l, right: r };
}

/**
 * Symbolically differentiate an AST with respect to variable `wrt`.
 */
export function differentiateExpression(node: ExprNode, wrt = "x"): ExprNode {
  const raw = ((): ExprNode => {
    switch (node.kind) {
      case "num":
        return { kind: "num", value: 0 };
      case "var":
        return { kind: "num", value: node.name === wrt ? 1 : 0 };
      case "neg":
        return { kind: "neg", arg: differentiateExpression(node.arg, wrt) };
      case "bin": {
        const u = node.left;
        const v = node.right;
        const du = differentiateExpression(u, wrt);
        const dv = differentiateExpression(v, wrt);
        if (node.op === "+" || node.op === "-") {
          return { kind: "bin", op: node.op, left: du, right: dv };
        }
        if (node.op === "*") {
          return {
            kind: "bin",
            op: "+",
            left: { kind: "bin", op: "*", left: du, right: v },
            right: { kind: "bin", op: "*", left: u, right: dv },
          };
        }
        if (node.op === "/") {
          return {
            kind: "bin",
            op: "/",
            left: {
              kind: "bin",
              op: "-",
              left: { kind: "bin", op: "*", left: du, right: v },
              right: { kind: "bin", op: "*", left: u, right: dv },
            },
            right: { kind: "bin", op: "^", left: v, right: { kind: "num", value: 2 } },
          };
        }
        if (v.kind === "num") {
          return {
            kind: "bin",
            op: "*",
            left: {
              kind: "bin",
              op: "*",
              left: v,
              right: { kind: "bin", op: "^", left: u, right: { kind: "num", value: v.value - 1 } },
            },
            right: du,
          };
        }
        return {
          kind: "bin",
          op: "*",
          left: node,
          right: {
            kind: "bin",
            op: "+",
            left: { kind: "bin", op: "*", left: dv, right: { kind: "fn", name: "ln", arg: u } },
            right: { kind: "bin", op: "*", left: v, right: { kind: "bin", op: "/", left: du, right: u } },
          },
        };
      }
      case "fn": {
        const u = node.arg;
        const du = differentiateExpression(u, wrt);
        if (node.name === "sin") {
          return { kind: "bin", op: "*", left: { kind: "fn", name: "cos", arg: u }, right: du };
        }
        if (node.name === "cos") {
          return {
            kind: "bin",
            op: "*",
            left: { kind: "neg", arg: { kind: "fn", name: "sin", arg: u } },
            right: du,
          };
        }
        if (node.name === "exp") {
          return { kind: "bin", op: "*", left: node, right: du };
        }
        if (node.name === "ln") {
          return { kind: "bin", op: "/", left: du, right: u };
        }
        return {
          kind: "bin",
          op: "/",
          left: du,
          right: { kind: "bin", op: "*", left: { kind: "num", value: 2 }, right: node },
        };
      }
    }
  })();

  return simplifyExpression(raw);
}

/**
 * Format an expression AST as LaTeX math markup.
 */
export function formatExpressionLatex(node: ExprNode): string {
  switch (node.kind) {
    case "num":
      return String(node.value);
    case "var":
      return node.name === "pi" ? "\\pi" : node.name;
    case "neg":
      return `-${formatExpressionLatex(node.arg)}`;
    case "bin": {
      const l = formatExpressionLatex(node.left);
      const r = formatExpressionLatex(node.right);
      if (node.op === "/") return `\\frac{${l}}{${r}}`;
      if (node.op === "*") return `${l} \\cdot ${r}`;
      if (node.op === "^") return `{${l}}^{${r}}`;
      return `(${l} ${node.op} ${r})`;
    }
    case "fn": {
      const a = formatExpressionLatex(node.arg);
      if (node.name === "sqrt") return `\\sqrt{${a}}`;
      if (node.name === "exp") return `e^{${a}}`;
      return `\\${node.name}(${a})`;
    }
  }
}
