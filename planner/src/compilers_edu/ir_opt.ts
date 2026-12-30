import type { MiniExpr, MiniStmt } from "./frontend.js";

export type TacInstruction =
  | { readonly op: "const"; readonly dest: string; readonly value: number }
  | { readonly op: "copy"; readonly dest: string; readonly src: string }
  | {
      readonly op: "bin";
      readonly dest: string;
      readonly binOp: "+" | "-" | "*" | "/";
      readonly left: string;
      readonly right: string;
    }
  | { readonly op: "print"; readonly src: string };

export function lowerToTac(stmts: ReadonlyArray<MiniStmt>): TacInstruction[] {
  const ir: TacInstruction[] = [];
  let tempId = 0;
  const freshTemp = (): string => {
    const name = `_t${tempId}`;
    tempId += 1;
    return name;
  };

  const lowerExpr = (expr: MiniExpr): string => {
    if (expr.kind === "num") {
      const t = freshTemp();
      ir.push({ op: "const", dest: t, value: expr.value });
      return t;
    }
    if (expr.kind === "var") {
      return expr.name;
    }
    const left = lowerExpr(expr.left);
    const right = lowerExpr(expr.right);
    const dest = freshTemp();
    ir.push({ op: "bin", dest, binOp: expr.op, left, right });
    return dest;
  };

  for (const stmt of stmts) {
    if (stmt.kind === "let") {
      const src = lowerExpr(stmt.expr);
      ir.push({ op: "copy", dest: stmt.name, src });
    } else {
      const src = lowerExpr(stmt.expr);
      ir.push({ op: "print", src });
    }
  }
  return ir;
}

function evalBin(op: "+" | "-" | "*" | "/", a: number, b: number): number {
  if (op === "+") return a + b;
  if (op === "-") return a - b;
  if (op === "*") return a * b;
  return b === 0 ? 0 : a / b;
}

export function foldConstantsTac(ir: ReadonlyArray<TacInstruction>): TacInstruction[] {
  const known = new Map<string, number>();
  const out: TacInstruction[] = [];

  for (const inst of ir) {
    if (inst.op === "const") {
      known.set(inst.dest, inst.value);
      out.push(inst);
    } else if (inst.op === "copy") {
      const val = known.get(inst.src);
      if (val !== undefined) {
        known.set(inst.dest, val);
        out.push({ op: "const", dest: inst.dest, value: val });
      } else {
        known.delete(inst.dest);
        out.push(inst);
      }
    } else if (inst.op === "bin") {
      const lv = known.get(inst.left);
      const rv = known.get(inst.right);
      if (lv !== undefined && rv !== undefined) {
        const folded = evalBin(inst.binOp, lv, rv);
        known.set(inst.dest, folded);
        out.push({ op: "const", dest: inst.dest, value: folded });
      } else {
        known.delete(inst.dest);
        out.push(inst);
      }
    } else {
      out.push(inst);
    }
  }
  return out;
}

export function eliminateDeadCodeTac(ir: ReadonlyArray<TacInstruction>): TacInstruction[] {
  const live = new Set<string>();
  const kept: TacInstruction[] = [];

  for (let i = ir.length - 1; i >= 0; i -= 1) {
    const inst = ir[i]!;
    if (inst.op === "print") {
      live.add(inst.src);
      kept.push(inst);
    } else if (live.has(inst.dest)) {
      live.delete(inst.dest);
      if (inst.op === "copy") live.add(inst.src);
      else if (inst.op === "bin") {
        live.add(inst.left);
        live.add(inst.right);
      }
      kept.push(inst);
    }
  }
  return kept.reverse();
}

export function executeTac(ir: ReadonlyArray<TacInstruction>): {
  env: Record<string, number>;
  outputs: number[];
} {
  const env: Record<string, number> = {};
  const outputs: number[] = [];
  for (const inst of ir) {
    if (inst.op === "const") env[inst.dest] = inst.value;
    else if (inst.op === "copy") env[inst.dest] = env[inst.src] ?? 0;
    else if (inst.op === "bin") {
      env[inst.dest] = evalBin(inst.binOp, env[inst.left] ?? 0, env[inst.right] ?? 0);
    } else {
      outputs.push(env[inst.src] ?? 0);
    }
  }
  return { env, outputs };
}
