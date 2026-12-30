/**
 * Runtime JSON Schema subset validator supporting type, enum, const, numeric
 * bounds, string constraints, array items/uniqueness, object properties/required,
 * additionalProperties, and logical combinators (allOf, anyOf, oneOf).
 */

export interface JsonSchemaNode {
  readonly type?: "string" | "number" | "integer" | "boolean" | "object" | "array" | "null";
  readonly enum?: readonly unknown[];
  readonly const?: unknown;
  readonly minimum?: number;
  readonly maximum?: number;
  readonly minLength?: number;
  readonly maxLength?: number;
  readonly pattern?: string;
  readonly format?: "email" | "date" | "uri";
  readonly items?: JsonSchemaNode;
  readonly minItems?: number;
  readonly maxItems?: number;
  readonly uniqueItems?: boolean;
  readonly properties?: Readonly<Record<string, JsonSchemaNode>>;
  readonly required?: readonly string[];
  readonly additionalProperties?: boolean;
  readonly allOf?: readonly JsonSchemaNode[];
  readonly anyOf?: readonly JsonSchemaNode[];
  readonly oneOf?: readonly JsonSchemaNode[];
}

export interface SchemaValidationIssue {
  readonly path: string;
  readonly message: string;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const URI_RE = /^https?:\/\/\S+$/;

function matchesType(value: unknown, type: NonNullable<JsonSchemaNode["type"]>): boolean {
  if (type === "null") return value === null;
  if (type === "array") return Array.isArray(value);
  if (type === "object") return typeof value === "object" && value !== null && !Array.isArray(value);
  if (type === "integer") return typeof value === "number" && Number.isInteger(value);
  return typeof value === type;
}

function validateNode(
  value: unknown,
  schema: JsonSchemaNode,
  path: string,
  issues: SchemaValidationIssue[],
): void {
  if (schema.const !== undefined && value !== schema.const) {
    issues.push({ path, message: `Expected constant ${JSON.stringify(schema.const)}` });
  }
  if (schema.enum && !schema.enum.includes(value)) {
    issues.push({ path, message: `Value must be one of ${JSON.stringify(schema.enum)}` });
  }
  if (schema.type && !matchesType(value, schema.type)) {
    issues.push({ path, message: `Expected type ${schema.type}` });
    return;
  }

  if (typeof value === "number") {
    if (schema.minimum !== undefined && value < schema.minimum) {
      issues.push({ path, message: `Value ${value} is less than minimum ${schema.minimum}` });
    }
    if (schema.maximum !== undefined && value > schema.maximum) {
      issues.push({ path, message: `Value ${value} exceeds maximum ${schema.maximum}` });
    }
  }

  if (typeof value === "string") {
    if (schema.minLength !== undefined && value.length < schema.minLength) {
      issues.push({ path, message: `String length < minLength ${schema.minLength}` });
    }
    if (schema.maxLength !== undefined && value.length > schema.maxLength) {
      issues.push({ path, message: `String length > maxLength ${schema.maxLength}` });
    }
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) {
      issues.push({ path, message: `String does not match pattern /${schema.pattern}/` });
    }
    if (schema.format === "email" && !EMAIL_RE.test(value)) {
      issues.push({ path, message: "Invalid email format" });
    }
    if (schema.format === "date" && !DATE_RE.test(value)) {
      issues.push({ path, message: "Invalid date format (expected YYYY-MM-DD)" });
    }
    if (schema.format === "uri" && !URI_RE.test(value)) {
      issues.push({ path, message: "Invalid URI format" });
    }
  }

  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) {
      issues.push({ path, message: `Array has fewer than ${schema.minItems} items` });
    }
    if (schema.maxItems !== undefined && value.length > schema.maxItems) {
      issues.push({ path, message: `Array exceeds ${schema.maxItems} items` });
    }
    if (schema.uniqueItems) {
      const seen = new Set(value.map((x) => JSON.stringify(x)));
      if (seen.size !== value.length) {
        issues.push({ path, message: "Array items must be unique" });
      }
    }
    if (schema.items) {
      value.forEach((item, idx) => validateNode(item, schema.items!, `${path}[${idx}]`, issues));
    }
  }

  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    const rec = value as Record<string, unknown>;
    if (schema.required) {
      for (const key of schema.required) {
        if (!(key in rec) || rec[key] === undefined) {
          issues.push({ path: `${path}.${key}`, message: `Missing required property '${key}'` });
        }
      }
    }
    if (schema.properties) {
      for (const [key, propSchema] of Object.entries(schema.properties)) {
        if (key in rec && rec[key] !== undefined) {
          validateNode(rec[key], propSchema, `${path}.${key}`, issues);
        }
      }
    }
    if (schema.additionalProperties === false && schema.properties) {
      for (const key of Object.keys(rec)) {
        if (!(key in schema.properties)) {
          issues.push({ path: `${path}.${key}`, message: `Unexpected property '${key}'` });
        }
      }
    }
  }

  if (schema.allOf) {
    for (const sub of schema.allOf) validateNode(value, sub, path, issues);
  }
  if (schema.anyOf) {
    const ok = schema.anyOf.some((sub) => validateJsonSchema(value, sub).valid);
    if (!ok) issues.push({ path, message: "Value does not satisfy anyOf schemas" });
  }
  if (schema.oneOf) {
    const matches = schema.oneOf.filter((sub) => validateJsonSchema(value, sub).valid).length;
    if (matches !== 1) {
      issues.push({ path, message: `Value must satisfy exactly 1 oneOf schema (matched ${matches})` });
    }
  }
}

/**
 * Validate an arbitrary runtime value against a JSON Schema subset node.
 */
export function validateJsonSchema(
  value: unknown,
  schema: JsonSchemaNode,
): { readonly valid: boolean; readonly issues: readonly SchemaValidationIssue[] } {
  const issues: SchemaValidationIssue[] = [];
  validateNode(value, schema, "$", issues);
  return { valid: issues.length === 0, issues };
}
