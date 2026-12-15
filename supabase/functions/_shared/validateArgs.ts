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

import { SCHEMA_VIOLATION_PREFIX } from "./runEvents.ts";

type Schema = {
  // JSON Schema allows a list — a union, e.g. a spreadsheet cell's
  // ["string", "number", "boolean", "null"]. Judging the list as one
  // type name refused every cell, the string ones included.
  type?: string | string[];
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

function typeMatches(want: string | string[], v: unknown): boolean {
  if (Array.isArray(want)) return want.some((w) => typeMatches(w, v));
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

/**
 * How much of a schema a call is held to. "full" is the whole subset
 * above. "required" checks only the top level's required keys and, when
 * the schema closes its shape, its undeclared keys — for a schema the
 * engine did not write (a remote MCP server's), whose declared types can
 * disagree with what the server itself accepts, while a missing argument
 * or a misnamed one is wrong whatever the server does. "missing" checks
 * the top level's required keys alone — for the driver's own tools
 * (finish, ask_question), whose executors accept extra keys on purpose
 * and normalize what they read.
 */
export type ArgCheck = "full" | "required" | "missing";

/** Pure. The problems with `args` under the tool's declared schema —
 *  empty when the call may run. */
export function validateArgs(schema: unknown, args: Record<string, unknown>, check: ArgCheck = "full"): string[] {
  if (!schema || typeof schema !== "object") return [];
  const problems: string[] = [];
  if (check === "missing") {
    checkObject("", { required: (schema as Schema).required }, args ?? {}, problems);
    return problems;
  }
  if (check === "required") {
    const s = schema as Schema;
    // The property names only, with empty schemas: the closed-shape
    // check needs the names, and nothing below the top level is judged.
    const names = s.properties ? Object.fromEntries(Object.keys(s.properties).map((k) => [k, {} as Schema])) : undefined;
    checkObject("", { required: s.required, properties: names, additionalProperties: s.additionalProperties }, args ?? {}, problems);
    return problems;
  }
  checkObject("", schema as Schema, args ?? {}, problems);
  return problems;
}

/** Arguments a tool no longer takes, by tool. Element priority is not part
 *  of the board: the column stays, but no tool reads or writes it. A caller
 *  that still sends one (an older API client, a saved plan) has it dropped
 *  before the closed schema would refuse it. createElements carries it per
 *  item, so its items are cleaned the same way. */
const RETIRED_ARGS: Readonly<Record<string, readonly string[]>> = {
  listElements: ["priority"],
  createElement: ["priority"],
  updateElement: ["priority"],
  bulkUpdateElements: ["priority"],
};
const RETIRED_ITEM_ARGS: Readonly<Record<string, { list: string; keys: readonly string[] }>> = {
  createElements: { list: "elements", keys: ["priority"] },
};

function omit(obj: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> {
  if (!keys.some((k) => k in obj)) return obj;
  const out = { ...obj };
  for (const k of keys) delete out[k];
  return out;
}

/** Pure. `input` without the arguments `name` no longer takes — the same
 *  object when it carries none. */
export function withoutRetiredArgs(name: string, input: Record<string, unknown>): Record<string, unknown> {
  if (!input || typeof input !== "object") return input;
  let out = Object.hasOwn(RETIRED_ARGS, name) ? omit(input, RETIRED_ARGS[name]) : input;
  const nested = Object.hasOwn(RETIRED_ITEM_ARGS, name) ? RETIRED_ITEM_ARGS[name] : null;
  const items = nested ? out[nested.list] : null;
  if (nested && Array.isArray(items)) {
    const cleaned = items.map((item) => (item && typeof item === "object" && !Array.isArray(item) ? omit(item as Record<string, unknown>, nested.keys) : item));
    if (cleaned.some((item, i) => item !== items[i])) out = { ...out, [nested.list]: cleaned };
  }
  return out;
}

/** Pure. A tool's call shape in one line — `name(required, optional?)` —
 *  for an index that lists a tool without loading its definition, so a
 *  model that calls it from the index alone still names its arguments. */
export function signatureOf(name: string, schema: unknown, max = 8): string {
  const s = (schema && typeof schema === "object" ? schema : {}) as Schema;
  const props = Object.keys(s.properties ?? {});
  const required = new Set(s.required ?? []);
  const ordered = [...props.filter((p) => required.has(p)), ...props.filter((p) => !required.has(p))];
  const shown = ordered.slice(0, max).map((p) => (required.has(p) ? p : `${p}?`));
  if (ordered.length > max) shown.push("…");
  return `${name}(${shown.join(", ")})`;
}

/** The longest definition a refusal carries whole. */
export const HINT_SCHEMA_CHARS = 3_000;

/** Pure. The definition a refused call is answered with: the signature,
 *  then the schema itself — whole when it fits, else each top-level
 *  argument with its type, choices and description. The model that
 *  guessed an argument name from an index line reads the real ones here
 *  and calls again; it never has to search for the tool first. */
export function schemaHint(
  name: string,
  schema: unknown,
  examples?: readonly Record<string, unknown>[],
): string {
  if (!schema || typeof schema !== "object") return "";
  const exampleLine = examples?.length ? `\n例: ${JSON.stringify(examples[0])}` : "";
  const whole = JSON.stringify(schema);
  if (whole.length <= HINT_SCHEMA_CHARS) return `定義: ${signatureOf(name, schema, 50)}\ninput_schema: ${whole}${exampleLine}`;
  const s = schema as Schema & { properties?: Record<string, Schema & { description?: string }> };
  const required = new Set(s.required ?? []);
  const lines = Object.entries(s.properties ?? {}).map(([key, p]) => {
    const choices = p.enum ? ` ${p.enum.map((e) => JSON.stringify(e)).join("|")}` : "";
    const about = p.description ? ` — ${p.description.replace(/\s+/g, " ").slice(0, 120)}` : "";
    return `- ${key}${required.has(key) ? "（必須）" : ""}: ${p.type ?? "any"}${choices}${about}`;
  });
  return `定義: ${signatureOf(name, schema, 50)}\n${lines.join("\n")}${exampleLine}`.slice(0, HINT_SCHEMA_CHARS * 2);
}

/** Pure. The refusal a schema-violating call is answered with: the
 *  fixed prefix the log's classifier files by, then the problems in
 *  words the model can act on, then — when the caller has it — the
 *  tool's own definition to call it again by. */
export function schemaViolationMessage(toolName: string, problems: string[], hint?: string): string {
  const head = `${SCHEMA_VIOLATION_PREFIX}（${toolName}）: ${problems.join("; ")}。`;
  return hint
    ? `${head}この定義どおりに直して、もう一度呼んでください（道具の検索は要りません）。\n${hint}`
    : `${head}スキーマに合わせて直してから再試行してください。`;
}
