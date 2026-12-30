/**
 * Hindley-Milner (Algorithm W) type inference engine with unification,
 * occurs check, type schemes, generalization, and let-polymorphism.
 */

export type HmType =
  | { readonly kind: "con"; readonly name: "Int" | "Bool" | "String" }
  | { readonly kind: "var"; readonly id: number }
  | { readonly kind: "fn"; readonly param: HmType; readonly ret: HmType };

export interface TypeScheme {
  readonly vars: readonly number[];
  readonly type: HmType;
}

export type HmExpr =
  | { readonly kind: "int"; readonly value: number }
  | { readonly kind: "bool"; readonly value: boolean }
  | { readonly kind: "string"; readonly value: string }
  | { readonly kind: "var"; readonly name: string }
  | { readonly kind: "lam"; readonly param: string; readonly body: HmExpr }
  | { readonly kind: "app"; readonly fn: HmExpr; readonly arg: HmExpr }
  | { readonly kind: "let"; readonly name: string; readonly value: HmExpr; readonly body: HmExpr }
  | { readonly kind: "if"; readonly cond: HmExpr; readonly thenBranch: HmExpr; readonly elseBranch: HmExpr };

export type Subst = ReadonlyMap<number, HmType>;

export const hmType = {
  Int: { kind: "con", name: "Int" } as HmType,
  Bool: { kind: "con", name: "Bool" } as HmType,
  String: { kind: "con", name: "String" } as HmType,
  tvar: (id: number): HmType => ({ kind: "var", id }),
  fn: (param: HmType, ret: HmType): HmType => ({ kind: "fn", param, ret }),
};

export const hmExpr = {
  int: (value: number): HmExpr => ({ kind: "int", value }),
  bool: (value: boolean): HmExpr => ({ kind: "bool", value }),
  str: (value: string): HmExpr => ({ kind: "string", value }),
  v: (name: string): HmExpr => ({ kind: "var", name }),
  lam: (param: string, body: HmExpr): HmExpr => ({ kind: "lam", param, body }),
  app: (fn: HmExpr, arg: HmExpr): HmExpr => ({ kind: "app", fn, arg }),
  letIn: (name: string, value: HmExpr, body: HmExpr): HmExpr => ({ kind: "let", name, value, body }),
  ifElse: (cond: HmExpr, thenBranch: HmExpr, elseBranch: HmExpr): HmExpr => ({
    kind: "if",
    cond,
    thenBranch,
    elseBranch,
  }),
};

export function applySubst(subst: Subst, t: HmType): HmType {
  switch (t.kind) {
    case "con":
      return t;
    case "var": {
      const mapped = subst.get(t.id);
      return mapped ? applySubst(subst, mapped) : t;
    }
    case "fn":
      return hmType.fn(applySubst(subst, t.param), applySubst(subst, t.ret));
  }
}

export function composeSubst(s1: Subst, s2: Subst): Map<number, HmType> {
  const out = new Map<number, HmType>();
  for (const [k, v] of s2.entries()) {
    out.set(k, applySubst(s1, v));
  }
  for (const [k, v] of s1.entries()) {
    if (!out.has(k)) out.set(k, v);
  }
  return out;
}

function ftvType(t: HmType): Set<number> {
  switch (t.kind) {
    case "con":
      return new Set();
    case "var":
      return new Set([t.id]);
    case "fn":
      return new Set([...ftvType(t.param), ...ftvType(t.ret)]);
  }
}

function ftvScheme(scheme: TypeScheme): Set<number> {
  const free = ftvType(scheme.type);
  for (const v of scheme.vars) free.delete(v);
  return free;
}

function ftvEnv(env: ReadonlyMap<string, TypeScheme>): Set<number> {
  const out = new Set<number>();
  for (const scheme of env.values()) {
    for (const v of ftvScheme(scheme)) out.add(v);
  }
  return out;
}

function applySubstEnv(subst: Subst, env: ReadonlyMap<string, TypeScheme>): Map<string, TypeScheme> {
  const out = new Map<string, TypeScheme>();
  for (const [name, scheme] of env.entries()) {
    const filtered = new Map<number, HmType>();
    for (const [k, v] of subst.entries()) {
      if (!scheme.vars.includes(k)) filtered.set(k, v);
    }
    out.set(name, { vars: scheme.vars, type: applySubst(filtered, scheme.type) });
  }
  return out;
}

export function unify(t1: HmType, t2: HmType): Map<number, HmType> {
  if (t1.kind === "var") {
    if (t2.kind === "var" && t1.id === t2.id) return new Map();
    if (ftvType(t2).has(t1.id)) {
      throw new Error(`Occurs check failed: t${t1.id} inside ${formatHmType(t2)}`);
    }
    return new Map([[t1.id, t2]]);
  }
  if (t2.kind === "var") {
    return unify(t2, t1);
  }
  if (t1.kind === "con" && t2.kind === "con") {
    if (t1.name !== t2.name) {
      throw new Error(`Type mismatch: ${t1.name} vs ${t2.name}`);
    }
    return new Map();
  }
  if (t1.kind === "fn" && t2.kind === "fn") {
    const s1 = unify(t1.param, t2.param);
    const s2 = unify(applySubst(s1, t1.ret), applySubst(s1, t2.ret));
    return composeSubst(s2, s1);
  }
  throw new Error(`Cannot unify ${formatHmType(t1)} with ${formatHmType(t2)}`);
}

export function formatHmType(t: HmType): string {
  switch (t.kind) {
    case "con":
      return t.name;
    case "var":
      return `t${t.id}`;
    case "fn": {
      const p = t.param.kind === "fn" ? `(${formatHmType(t.param)})` : formatHmType(t.param);
      return `${p} -> ${formatHmType(t.ret)}`;
    }
  }
}

/**
 * Infer the principal Hindley-Milner type of an expression using Algorithm W.
 */
export function inferHmType(
  expr: HmExpr,
  initialEnv?: ReadonlyMap<string, TypeScheme>
): HmType {
  let nextVar = 0;
  const fresh = (): HmType => hmType.tvar(nextVar++);

  const generalize = (env: ReadonlyMap<string, TypeScheme>, t: HmType): TypeScheme => {
    const envVars = ftvEnv(env);
    const vars = Array.from(ftvType(t)).filter((v) => !envVars.has(v));
    return { vars, type: t };
  };

  const instantiate = (scheme: TypeScheme): HmType => {
    const map = new Map<number, HmType>();
    for (const v of scheme.vars) map.set(v, fresh());
    return applySubst(map, scheme.type);
  };

  const w = (
    env: ReadonlyMap<string, TypeScheme>,
    e: HmExpr
  ): { subst: Map<number, HmType>; type: HmType } => {
    switch (e.kind) {
      case "int":
        return { subst: new Map(), type: hmType.Int };
      case "bool":
        return { subst: new Map(), type: hmType.Bool };
      case "string":
        return { subst: new Map(), type: hmType.String };
      case "var": {
        const scheme = env.get(e.name);
        if (!scheme) throw new Error(`Unbound variable: ${e.name}`);
        return { subst: new Map(), type: instantiate(scheme) };
      }
      case "lam": {
        const paramType = fresh();
        const nextEnv = new Map(env);
        nextEnv.set(e.param, { vars: [], type: paramType });
        const bodyRes = w(nextEnv, e.body);
        return {
          subst: bodyRes.subst,
          type: hmType.fn(applySubst(bodyRes.subst, paramType), bodyRes.type),
        };
      }
      case "app": {
        const retType = fresh();
        const fnRes = w(env, e.fn);
        const argEnv = applySubstEnv(fnRes.subst, env);
        const argRes = w(argEnv, e.arg);
        const unif = unify(
          applySubst(argRes.subst, fnRes.type),
          hmType.fn(argRes.type, retType)
        );
        return {
          subst: composeSubst(unif, composeSubst(argRes.subst, fnRes.subst)),
          type: applySubst(unif, retType),
        };
      }
      case "let": {
        const valRes = w(env, e.value);
        const envAfterVal = applySubstEnv(valRes.subst, env);
        const scheme = generalize(envAfterVal, valRes.type);
        const bodyEnv = new Map(envAfterVal);
        bodyEnv.set(e.name, scheme);
        const bodyRes = w(bodyEnv, e.body);
        return {
          subst: composeSubst(bodyRes.subst, valRes.subst),
          type: bodyRes.type,
        };
      }
      case "if": {
        const condRes = w(env, e.cond);
        const sCond = unify(condRes.type, hmType.Bool);
        const s1 = composeSubst(sCond, condRes.subst);
        const thenRes = w(applySubstEnv(s1, env), e.thenBranch);
        const s2 = composeSubst(thenRes.subst, s1);
        const elseRes = w(applySubstEnv(s2, env), e.elseBranch);
        const s3 = composeSubst(elseRes.subst, s2);
        const sBranch = unify(applySubst(elseRes.subst, thenRes.type), elseRes.type);
        return {
          subst: composeSubst(sBranch, s3),
          type: applySubst(sBranch, elseRes.type),
        };
      }
    }
  };

  const env = initialEnv ? new Map(initialEnv) : new Map<string, TypeScheme>();
  const res = w(env, expr);
  return applySubst(res.subst, res.type);
}
