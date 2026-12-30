import type { CellValue, Relation, TupleRow } from "./relational_algebra.js";

export interface SqlWhereClause {
  readonly column: string;
  readonly op: "=" | "!=" | "<" | "<=" | ">" | ">=";
  readonly value: CellValue;
}

export interface SqlJoinClause {
  readonly table: string;
  readonly leftCol: string;
  readonly rightCol: string;
}

export interface SqlQueryAst {
  readonly selectColumns: readonly string[];
  readonly fromTable: string;
  readonly join?: SqlJoinClause;
  readonly where?: SqlWhereClause;
  readonly groupBy?: string;
  readonly orderBy?: { readonly column: string; readonly direction: "ASC" | "DESC" };
  readonly limit?: number;
}

export function tokenizeSql(sql: string): string[] {
  const tokens: string[] = [];
  let i = 0;
  while (i < sql.length) {
    const ch = sql[i] ?? "";
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === "'" || ch === '"') {
      const quote = ch;
      let str = quote;
      i += 1;
      while (i < sql.length && sql[i] !== quote) {
        str += sql[i] ?? "";
        i += 1;
      }
      str += quote;
      i += 1;
      tokens.push(str);
      continue;
    }
    const two = sql.slice(i, i + 2);
    if (two === "!=" || two === "<=" || two === ">=") {
      tokens.push(two);
      i += 2;
      continue;
    }
    if (",;()*=<>".includes(ch)) {
      tokens.push(ch);
      i += 1;
      continue;
    }
    let word = "";
    while (i < sql.length && /[A-Za-z0-9_.]/.test(sql[i] ?? "")) {
      word += sql[i] ?? "";
      i += 1;
    }
    if (!word) {
      throw new Error(`Unexpected SQL character '${ch}' at index ${i}`);
    }
    tokens.push(word);
  }
  return tokens;
}

function parseSqlLiteral(tok: string): CellValue {
  if ((tok.startsWith("'") && tok.endsWith("'")) || (tok.startsWith('"') && tok.endsWith('"'))) {
    return tok.slice(1, -1);
  }
  const upper = tok.toUpperCase();
  if (upper === "NULL") return null;
  if (upper === "TRUE") return true;
  if (upper === "FALSE") return false;
  const num = Number(tok);
  if (Number.isFinite(num)) return num;
  return tok;
}

export function parseSqlSubset(sql: string): SqlQueryAst {
  const tokens = tokenizeSql(sql);
  let pos = 0;
  const peek = () => tokens[pos];
  const peekUpper = () => (tokens[pos] ?? "").toUpperCase();
  const next = () => {
    const t = tokens[pos];
    pos += 1;
    return t ?? "";
  };

  if (peekUpper() !== "SELECT") {
    throw new Error("Only SELECT statements are supported");
  }
  next();

  const selectColumns: string[] = [];
  while (pos < tokens.length && peekUpper() !== "FROM") {
    const tok = next();
    if (tok !== ",") {
      selectColumns.push(tok);
    }
  }
  if (peekUpper() !== "FROM") {
    throw new Error("Missing FROM clause");
  }
  next();
  const fromTable = next();

  let join: SqlJoinClause | undefined;
  if (peekUpper() === "INNER") next();
  if (peekUpper() === "JOIN") {
    next();
    const table = next();
    if (peekUpper() !== "ON") {
      throw new Error("Missing ON clause in JOIN");
    }
    next();
    const leftCol = next();
    if (next() !== "=") {
      throw new Error("Only equi-joins (=) are supported");
    }
    const rightCol = next();
    join = { table, leftCol, rightCol };
  }

  let where: SqlWhereClause | undefined;
  if (peekUpper() === "WHERE") {
    next();
    const column = next();
    const opTok = next();
    if (!["=", "!=", "<", "<=", ">", ">="].includes(opTok)) {
      throw new Error(`Unsupported WHERE operator: ${opTok}`);
    }
    const value = parseSqlLiteral(next());
    where = { column, op: opTok as SqlWhereClause["op"], value };
  }

  let groupBy: string | undefined;
  if (peekUpper() === "GROUP") {
    next();
    if (peekUpper() === "BY") next();
    groupBy = next();
  }

  let orderBy: SqlQueryAst["orderBy"];
  if (peekUpper() === "ORDER") {
    next();
    if (peekUpper() === "BY") next();
    const column = next();
    let direction: "ASC" | "DESC" = "ASC";
    if (peekUpper() === "ASC" || peekUpper() === "DESC") {
      direction = peekUpper() as "ASC" | "DESC";
      next();
    }
    orderBy = { column, direction };
  }

  let limit: number | undefined;
  if (peekUpper() === "LIMIT") {
    next();
    limit = Number(next());
  }

  if (peek() === ";") next();
  return { selectColumns, fromTable, join, where, groupBy, orderBy, limit };
}

function compareCells(a: CellValue, b: CellValue): number {
  if (a === b) return 0;
  if (a === null) return -1;
  if (b === null) return 1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b));
}

function stripQualifier(col: string): string {
  const parts = col.split(".");
  return parts[parts.length - 1] ?? col;
}

export function executeSqlSubset(
  sql: string,
  catalog: Readonly<Record<string, Relation>>,
): Relation {
  const ast = parseSqlSubset(sql);
  const baseRel = catalog[ast.fromTable];
  if (!baseRel) {
    throw new Error(`Table not found: ${ast.fromTable}`);
  }

  let rows: TupleRow[] = baseRel.rows.map((r) => ({ ...r }));
  let columns: string[] = [...baseRel.columns];

  if (ast.join) {
    const rightRel = catalog[ast.join.table];
    if (!rightRel) {
      throw new Error(`Join table not found: ${ast.join.table}`);
    }
    const lKey = stripQualifier(ast.join.leftCol);
    const rKey = stripQualifier(ast.join.rightCol);
    const joined: TupleRow[] = [];
    for (const lr of rows) {
      for (const rr of rightRel.rows) {
        if (lr[lKey] === rr[rKey]) {
          joined.push({ ...rr, ...lr });
        }
      }
    }
    rows = joined;
    for (const c of rightRel.columns) {
      if (!columns.includes(c)) columns.push(c);
    }
  }

  if (ast.where) {
    const col = stripQualifier(ast.where.column);
    const target = ast.where.value;
    const op = ast.where.op;
    rows = rows.filter((row) => {
      const val = row[col] ?? null;
      const cmp = compareCells(val, target);
      if (op === "=") return val === target;
      if (op === "!=") return val !== target;
      if (op === "<") return cmp < 0;
      if (op === "<=") return cmp <= 0;
      if (op === ">") return cmp > 0;
      return cmp >= 0;
    });
  }

  if (ast.groupBy) {
    const groupCol = stripQualifier(ast.groupBy);
    const buckets = new Map<string, TupleRow[]>();
    for (const row of rows) {
      const k = String(row[groupCol] ?? "NULL");
      const list = buckets.get(k) ?? [];
      list.push(row);
      buckets.set(k, list);
    }
    const grouped: TupleRow[] = [];
    for (const bucketRows of buckets.values()) {
      const first = bucketRows[0]!;
      grouped.push({
        [groupCol]: first[groupCol] ?? null,
        count: bucketRows.length,
      });
    }
    rows = grouped;
    columns = [groupCol, "count"];
  }

  if (ast.orderBy) {
    const col = stripQualifier(ast.orderBy.column);
    const mult = ast.orderBy.direction === "DESC" ? -1 : 1;
    rows.sort((a, b) => compareCells(a[col] ?? null, b[col] ?? null) * mult);
  }

  if (ast.limit !== undefined && ast.limit >= 0) {
    rows = rows.slice(0, ast.limit);
  }

  if (!(ast.selectColumns.length === 1 && ast.selectColumns[0] === "*")) {
    const outCols = ast.selectColumns.map(stripQualifier);
    rows = rows.map((r) => {
      const out: TupleRow = {};
      for (const c of outCols) {
        out[c] = r[c] ?? null;
      }
      return out;
    });
    columns = outCols;
  }

  return { name: "query_result", columns, rows };
}

export function explainSqlPlan(ast: SqlQueryAst): string[] {
  const steps: string[] = [`SCAN ${ast.fromTable}`];
  if (ast.join) {
    steps.push(`INNER JOIN ${ast.join.table} ON ${ast.join.leftCol} = ${ast.join.rightCol}`);
  }
  if (ast.where) {
    steps.push(`FILTER ${ast.where.column} ${ast.where.op} ${String(ast.where.value)}`);
  }
  if (ast.groupBy) {
    steps.push(`GROUP BY ${ast.groupBy}`);
  }
  if (ast.orderBy) {
    steps.push(`SORT ${ast.orderBy.column} ${ast.orderBy.direction}`);
  }
  if (ast.limit !== undefined) {
    steps.push(`LIMIT ${ast.limit}`);
  }
  steps.push(`PROJECT ${ast.selectColumns.join(", ")}`);
  return steps;
}
