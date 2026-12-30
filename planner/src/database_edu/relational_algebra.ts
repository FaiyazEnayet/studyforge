export type CellValue = string | number | boolean | null;
export type TupleRow = Record<string, CellValue>;

export interface Relation {
  readonly name: string;
  readonly columns: readonly string[];
  readonly rows: readonly TupleRow[];
}

export type RelExpr =
  | { readonly kind: "scan"; readonly table: string }
  | {
      readonly kind: "select";
      readonly input: RelExpr;
      readonly predicate: (row: TupleRow) => boolean;
    }
  | {
      readonly kind: "project";
      readonly input: RelExpr;
      readonly columns: readonly string[];
    }
  | {
      readonly kind: "rename";
      readonly input: RelExpr;
      readonly newName: string;
      readonly mapping: Readonly<Record<string, string>>;
    }
  | { readonly kind: "union"; readonly left: RelExpr; readonly right: RelExpr }
  | { readonly kind: "diff"; readonly left: RelExpr; readonly right: RelExpr }
  | { readonly kind: "cartesian"; readonly left: RelExpr; readonly right: RelExpr }
  | { readonly kind: "natural_join"; readonly left: RelExpr; readonly right: RelExpr };

function rowKey(columns: readonly string[], row: TupleRow): string {
  return JSON.stringify(columns.map((c) => row[c] ?? null));
}

function deduplicateRows(columns: readonly string[], rows: readonly TupleRow[]): TupleRow[] {
  const seen = new Set<string>();
  const out: TupleRow[] = [];
  for (const r of rows) {
    const key = rowKey(columns, r);
    if (!seen.has(key)) {
      seen.add(key);
      out.push(r);
    }
  }
  return out;
}

export function evalRelationalAlgebra(
  expr: RelExpr,
  catalog: Readonly<Record<string, Relation>>,
): Relation {
  switch (expr.kind) {
    case "scan": {
      const rel = catalog[expr.table];
      if (!rel) {
        throw new Error(`Relation not found: ${expr.table}`);
      }
      return rel;
    }
    case "select": {
      const input = evalRelationalAlgebra(expr.input, catalog);
      return {
        name: input.name,
        columns: input.columns,
        rows: input.rows.filter(expr.predicate),
      };
    }
    case "project": {
      const input = evalRelationalAlgebra(expr.input, catalog);
      const projected = input.rows.map((r) => {
        const out: TupleRow = {};
        for (const c of expr.columns) {
          out[c] = r[c] ?? null;
        }
        return out;
      });
      return {
        name: input.name,
        columns: expr.columns,
        rows: deduplicateRows(expr.columns, projected),
      };
    }
    case "rename": {
      const input = evalRelationalAlgebra(expr.input, catalog);
      const columns = input.columns.map((c) => expr.mapping[c] ?? c);
      const rows = input.rows.map((r) => {
        const out: TupleRow = {};
        for (const c of input.columns) {
          out[expr.mapping[c] ?? c] = r[c] ?? null;
        }
        return out;
      });
      return { name: expr.newName, columns, rows };
    }
    case "union": {
      const l = evalRelationalAlgebra(expr.left, catalog);
      const r = evalRelationalAlgebra(expr.right, catalog);
      return {
        name: `${l.name}_U_${r.name}`,
        columns: l.columns,
        rows: deduplicateRows(l.columns, [...l.rows, ...r.rows]),
      };
    }
    case "diff": {
      const l = evalRelationalAlgebra(expr.left, catalog);
      const r = evalRelationalAlgebra(expr.right, catalog);
      const rKeys = new Set(r.rows.map((row) => rowKey(l.columns, row)));
      return {
        name: `${l.name}_DIFF_${r.name}`,
        columns: l.columns,
        rows: l.rows.filter((row) => !rKeys.has(rowKey(l.columns, row))),
      };
    }
    case "cartesian": {
      const l = evalRelationalAlgebra(expr.left, catalog);
      const r = evalRelationalAlgebra(expr.right, catalog);
      const columns = [...l.columns, ...r.columns];
      const rows: TupleRow[] = [];
      for (const lr of l.rows) {
        for (const rr of r.rows) {
          rows.push({ ...lr, ...rr });
        }
      }
      return { name: `${l.name}_X_${r.name}`, columns, rows };
    }
    case "natural_join": {
      const l = evalRelationalAlgebra(expr.left, catalog);
      const r = evalRelationalAlgebra(expr.right, catalog);
      const shared = l.columns.filter((c) => r.columns.includes(c));
      const rOnly = r.columns.filter((c) => !shared.includes(c));
      const columns = [...l.columns, ...rOnly];
      const rows: TupleRow[] = [];
      for (const lr of l.rows) {
        for (const rr of r.rows) {
          const matches = shared.every((c) => lr[c] === rr[c]);
          if (matches) {
            const combined: TupleRow = { ...lr };
            for (const c of rOnly) {
              combined[c] = rr[c] ?? null;
            }
            rows.push(combined);
          }
        }
      }
      return { name: `${l.name}_NJ_${r.name}`, columns, rows };
    }
  }
}

export function formatRelationAscii(rel: Relation): string {
  const widths = rel.columns.map((col) => {
    let w = col.length;
    for (const r of rel.rows) {
      w = Math.max(w, String(r[col] ?? "NULL").length);
    }
    return w;
  });
  const sep = "+" + widths.map((w) => "-".repeat(w + 2)).join("+") + "+";
  const header =
    "|" +
    rel.columns.map((c, i) => ` ${c.padEnd(widths[i] ?? 0)} `).join("|") +
    "|";
  const body = rel.rows.map(
    (r) =>
      "|" +
      rel.columns
        .map((c, i) => ` ${String(r[c] ?? "NULL").padEnd(widths[i] ?? 0)} `)
        .join("|") +
      "|",
  );
  return [sep, header, sep, ...body, sep].join("\n");
}
