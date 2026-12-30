/**
 * Schema coercion and quarantine sink for dirty ETL batches.
 */

export type CoerceFieldType = "string" | "number" | "integer" | "boolean";

export interface CoercionFieldRule {
  readonly field: string;
  readonly type: CoerceFieldType;
  readonly required?: boolean;
  readonly defaultValue?: string | number | boolean;
}

export interface QuarantinedRecord {
  readonly index: number;
  readonly raw: Readonly<Record<string, unknown>>;
  readonly reason: string;
}

export function coerceAndQuarantine(
  rows: readonly Readonly<Record<string, unknown>>[],
  rules: readonly CoercionFieldRule[],
): {
  readonly valid: readonly Record<string, string | number | boolean | undefined>[];
  readonly quarantined: readonly QuarantinedRecord[];
} {
  const valid: Record<string, string | number | boolean | undefined>[] = [];
  const quarantined: QuarantinedRecord[] = [];

  rows.forEach((raw, index) => {
    const out: Record<string, string | number | boolean | undefined> = {};
    let failure: string | null = null;

    for (const rule of rules) {
      const val = raw[rule.field];
      if (val === undefined || val === null || val === "") {
        if (rule.defaultValue !== undefined) {
          out[rule.field] = rule.defaultValue;
          continue;
        }
        if (rule.required) {
          failure = `Missing required field '${rule.field}'`;
          break;
        }
        out[rule.field] = undefined;
        continue;
      }

      if (rule.type === "string") {
        out[rule.field] = String(val);
      } else if (rule.type === "number" || rule.type === "integer") {
        const num = Number(val);
        if (!Number.isFinite(num) || (rule.type === "integer" && !Number.isInteger(num))) {
          failure = `Field '${rule.field}' failed ${rule.type} coercion: '${String(val)}'`;
          break;
        }
        out[rule.field] = num;
      } else {
        const s = String(val).trim().toLowerCase();
        if (val === true || s === "true" || s === "1" || s === "yes") out[rule.field] = true;
        else if (val === false || s === "false" || s === "0" || s === "no") out[rule.field] = false;
        else {
          failure = `Field '${rule.field}' failed boolean coercion: '${String(val)}'`;
          break;
        }
      }
    }

    if (failure) quarantined.push({ index, raw, reason: failure });
    else valid.push(out);
  });

  return { valid, quarantined };
}
