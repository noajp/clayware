// Generic dispatch-time argument validation (HG-3, inside P-22):
// a call whose arguments break the tool's own declared input_schema
// is refused before the executor runs — answered in the same shape as
// the executor's other fixable refusals, and filed on the mechanical
// log as outcome `schema_violation`. One validator for every entry,
// because the check stands at the one executor they share
// (runCatalogTool); a second implementation per entry would let the
// entries drift apart on what a valid call is.
//
// The subset is deliberately the mechanical core of JSON Schema —
// type, required, enum, pattern, minimum/maximum, properties, items,
// and additionalProperties (only the `false` form: a key the schema
// does not declare is a problem, never silently dropped) —
// and nothing that needs judgement: no conditionals, no composition.
// A schema using more than the subset is checked for the subset it
// declares; unknown keywords are ignored, never guessed at.

import { SCHEMA_VIOLATION_PREFIX } from "./activity/runEvents.ts";

type Schema = {
  type?: string;
  required?: string[];
  enum?: unknown[];
  pattern?: string;
  minimum?: number;
  maximum?: number;
  properties?: Record<string, Schema>;
  items?: Schema;
  additionalProperties?: boolean;
};

function typeOf(v: unknown): string {
  if (v === null) return "null";
  if (Array.isArray(v)) return "array";
  if (typeof v === "number") return Number.isInteger(v) ? "integer" : "number";
  return typeof v;
}

function typeMatches(want: string, v: unknown): boolean {
  const got = typeOf(v);
  if (want === "number") return got === "number" || got === "integer";
  if (want === "integer") return got === "integer";
  return want === got;
}

function checkValue(path: string, schema: Schema, v: unknown, problems: string[]): void {
  if (schema.type && !typeMatches(schema.type, v)) {
    problems.push(`${path}: 型が違います（${schema.type} が必要、実際は ${typeOf(v)}）`);
    return;
  }
  if (schema.enum && !schema.enum.some((e) => e === v)) {
    problems.push(`${path}: 許された値ではありません`);
  }
  if (typeof v === "string" && schema.pattern) {
    let re: RegExp | null = null;
    try { re = new RegExp(schema.pattern); } catch { re = null; }
    if (re && !re.test(v)) problems.push(`${path}: 形式が正しくありません`);
  }
  if (typeof v === "number") {
    if (typeof schema.minimum === "number" && v < schema.minimum) problems.push(`${path}: 最小値 ${schema.minimum} 未満です`);
    if (typeof schema.maximum === "number" && v > schema.maximum) problems.push(`${path}: 最大値 ${schema.maximum} を超えています`);
  }
  if (v && typeof v === "object" && !Array.isArray(v) && schema.properties) {
    checkObject(path, schema, v as Record<string, unknown>, problems);
  }
  if (Array.isArray(v) && schema.items) {
    v.forEach((item, i) => checkValue(`${path}[${i}]`, schema.items!, item, problems));
  }
}

function checkObject(path: string, schema: Schema, obj: Record<string, unknown>, problems: string[]): void {
  for (const key of schema.required ?? []) {
    if (obj[key] === undefined || obj[key] === null) problems.push(`${path ? `${path}.` : ""}${key}: 必須です`);
  }
  for (const [key, propSchema] of Object.entries(schema.properties ?? {})) {
    if (obj[key] === undefined) continue;
    checkValue(path ? `${path}.${key}` : key, propSchema, obj[key], problems);
  }
  // A schema that closes its shape (additionalProperties: false) means
  // it: an undeclared key is refused here, with the declared keys named,
  // instead of reaching an executor that would drop it without a word —
  // the drop is how a call carrying its payload under a wrong key (the
  // read-back shape `definition: {...}` on the flat Sustainment writes)
  // used to "succeed" with its content missing, or fail as an unclassed
  // empty patch (DEF-P1-001).
  if (schema.additionalProperties === false && schema.properties) {
    const declared = Object.keys(schema.properties);
    for (const key of Object.keys(obj)) {
      if (!(key in schema.properties)) {
        problems.push(`${path ? `${path}.` : ""}${key}: この引数はありません（使える引数: ${declared.join(", ")}）`);
      }
    }
  }
}

/** Pure. The problems with `args` under the tool's declared schema —
 *  empty when the call may run. */
export function validateArgs(schema: unknown, args: Record<string, unknown>): string[] {
  if (!schema || typeof schema !== "object") return [];
  const problems: string[] = [];
  checkObject("", schema as Schema, args ?? {}, problems);
  return problems;
}

/** Pure. The refusal a schema-violating call is answered with: the
 *  fixed prefix the log's classifier files by, then the problems in
 *  words the model can act on. */
export function schemaViolationMessage(toolName: string, problems: string[]): string {
  return `${SCHEMA_VIOLATION_PREFIX}（${toolName}）: ${problems.join("; ")}。スキーマに合わせて直してから再試行してください。`;
}
