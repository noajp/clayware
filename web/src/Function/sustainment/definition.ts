// =============================================================
// A Sustainment function's definition document, contract `sustainment/v0`
// (PRODUCT.md §9.4): what the function is for, and what it keeps, in the
// resources–events–agents vocabulary of §9.3.
//
// Two layers. Each section is a list of short lines a person can read and
// edit (notes). Beside them, `types` and `norms` hold what the kernel reads
// as values: the kinds of record the function keeps with the company's own
// fields, and the rules over them (an expression or a value, with the days
// it is in effect and its version). Amounts carry their currency and
// quantities their unit (principle 7); the names, categories, rates and
// thresholds are the company's values, never the vessel's words.
//
// `definitionErrors` is the check a definition passes before it can be
// published: names, field types, references and the expressions' syntax.
//
// Pure: the hooks store this in `sustainment_functions.definition`, the
// page reads it back through `readDefinition`. The API and MCP entry
// (supabase/functions/_shared/sustainmentTools.ts) checks the same shape
// through supabase/functions/_shared/sustainmentDefinition.ts, which is
// this file byte for byte (a test keeps them equal): change this one and
// copy it over.
// =============================================================

import { dayIndexOf } from '@/Function/shared/dateUtils';
import { isIdentifier, parseExpression, type Expr } from './expression';

export const DEFINITION_CONTRACT = 'sustainment/v0' as const;

/** The sections, in the order the page shows them. */
export const DEFINITION_SECTIONS = ['things', 'commitments', 'facts', 'matches', 'norms', 'time', 'intake', 'approvals'] as const;
export type DefinitionSection = typeof DEFINITION_SECTIONS[number];

/** Each section's name and the question it answers, in English; the page
 *  translates them. */
export const SECTION_META: Record<DefinitionSection, { label: string; hint: string }> = {
  things: { label: 'Things', hint: 'Parties, resources, places and documents it keeps track of' },
  commitments: { label: 'Commitments', hint: 'What is expected to happen: orders, contracts, budgets' },
  facts: { label: 'Facts', hint: 'What actually happened, with the day it happened' },
  matches: { label: 'Matches', hint: 'Which facts fulfil which commitments' },
  norms: { label: 'Rules', hint: 'Calculations, checks and conditions to keep' },
  time: { label: 'Dates', hint: 'Deadlines, closing days and cycles' },
  intake: { label: 'Intake', hint: 'Where records come in from: email, PDF, statements' },
  approvals: { label: 'Approvals', hint: 'Who confirms what, and in which order' },
};

/** What a type is in §9.3: one of the things, a commitment, or a fact. */
const REA_KINDS = ['party', 'resource', 'place', 'document', 'commitment', 'fact'] as const;

/** The kinds of value a company's field can hold. `money` is an amount
 *  with its currency, `quantity` an amount with its unit, `choice` one of
 *  the company's own options, `ref` a record of another type. */
const FIELD_TYPES = ['text', 'number', 'money', 'quantity', 'date', 'datetime', 'boolean', 'choice', 'ref'] as const;

/** The cycles a rule's value can repeat over (a budget per month). */
const NORM_PERIODS = ['day', 'week', 'month', 'quarter', 'year'] as const;

export interface FieldDef {
  /** The name expressions use: letters, digits and `_`. */
  key: string;
  /** The name people read, in the company's language. */
  label?: string;
  /** One of FIELD_TYPES; anything else is reported by the check. */
  type: string;
  /** A money field held in one currency only (ISO 4217, e.g. `EUR`). */
  currency?: string;
  /** A quantity field's unit. */
  unit?: string;
  /** A choice field's options. */
  options?: string[];
  /** A ref field's type key. */
  ref?: string;
}

export interface TypeDef {
  key: string;
  label?: string;
  /** One of REA_KINDS; anything else is reported by the check. */
  kind: string;
  fields: FieldDef[];
}

/** Amounts are decimal strings, so no amount is rounded on its way in. */
export interface Money { amount: string; currency: string }
export interface Quantity { amount: string; unit: string }
export interface Decimal { amount: string }
export type NormValue = Money | Quantity | Decimal | string | boolean;

export interface NormDef {
  key: string;
  label?: string;
  /** The type it is checked on; its fields are then names in `expr`. */
  on?: string;
  /** A CEL expression (§9.4). */
  expr?: string;
  /** A value the rule holds: a budget, a rate, a threshold. */
  value?: NormValue;
  /** The value holds per this period. */
  per?: string;
  /** First and last day in effect (`yyyy-MM-dd`, both included). Open
   *  when missing. */
  valid_from?: string;
  valid_to?: string;
  /** Versions of one rule share its key and do not overlap in time. */
  version: number;
}

export interface FunctionDefinition {
  contract: typeof DEFINITION_CONTRACT;
  /** Who uses it and why. */
  intent: string;
  sections: Record<DefinitionSection, string[]>;
  types: TypeDef[];
  norms: NormDef[];
}

export type FunctionStatus = 'draft' | 'published';

/** Something that keeps a definition from being published, as an English
 *  message with `{placeholders}` the page translates and fills. */
export interface DefinitionGap { message: string; values?: Record<string, string | number> }

export function emptySections(): Record<DefinitionSection, string[]> {
  return Object.fromEntries(DEFINITION_SECTIONS.map((s) => [s, []])) as unknown as Record<DefinitionSection, string[]>;
}

export function emptyDefinition(intent = ''): FunctionDefinition {
  return { contract: DEFINITION_CONTRACT, intent, sections: emptySections(), types: [], norms: [] };
}

const lines = (value: unknown): string[] => (Array.isArray(value)
  ? value.filter((v): v is string => typeof v === 'string').map((v) => v.trim()).filter(Boolean)
  : []);

const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;

const text = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed || undefined;
};

/** Rows of objects with a key; anything else is dropped. */
function keyed<T>(value: unknown, read: (row: Record<string, unknown>, key: string) => T): T[] {
  if (!Array.isArray(value)) return [];
  const out: T[] = [];
  for (const raw of value) {
    const row = record(raw);
    const key = row ? text(row.key) : undefined;
    if (row && key) out.push(read(row, key));
  }
  return out;
}

const optional = <T extends object>(obj: T): T =>
  Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as T;

function readField(row: Record<string, unknown>, key: string): FieldDef {
  return optional({
    key, label: text(row.label), type: text(row.type) ?? '',
    currency: text(row.currency), unit: text(row.unit), ref: text(row.ref),
    options: Array.isArray(row.options) ? lines(row.options) : undefined,
  });
}

function readType(row: Record<string, unknown>, key: string): TypeDef {
  return optional({ key, label: text(row.label), kind: text(row.kind) ?? '', fields: keyed(row.fields, readField) });
}

function readValue(raw: unknown): NormValue | undefined {
  if (typeof raw === 'string' || typeof raw === 'boolean') return raw;
  if (typeof raw === 'number') return Number.isFinite(raw) ? { amount: String(raw) } : undefined;
  const obj = record(raw);
  if (!obj) return undefined;
  const amount = typeof obj.amount === 'number' && Number.isFinite(obj.amount) ? String(obj.amount)
    : typeof obj.amount === 'string' ? obj.amount.trim() : undefined;
  if (amount === undefined) return undefined;
  if (typeof obj.currency === 'string') return { amount, currency: obj.currency.trim() };
  if (typeof obj.unit === 'string') return { amount, unit: obj.unit.trim() };
  return { amount };
}

function readNorm(row: Record<string, unknown>, key: string): NormDef {
  return optional({
    key, label: text(row.label), on: text(row.on), expr: text(row.expr), value: readValue(row.value),
    per: text(row.per), valid_from: text(row.valid_from), valid_to: text(row.valid_to),
    // A version that is not a number reads as 0, which the check reports.
    version: row.version === undefined ? 1 : typeof row.version === 'number' ? row.version : 0,
  });
}

/** Reads a stored definition. Anything missing or malformed reads as empty,
 *  so a row written by an older or broken client still opens. A typed row
 *  without a key is dropped; a row with a key is kept as written, so the
 *  check can say what is wrong with it. */
export function readDefinition(raw: unknown): FunctionDefinition {
  const obj = record(raw) ?? {};
  const rawSections = record(obj.sections) ?? {};
  const sections = emptySections();
  for (const s of DEFINITION_SECTIONS) sections[s] = lines(rawSections[s]);
  return {
    contract: DEFINITION_CONTRACT,
    intent: typeof obj.intent === 'string' ? obj.intent : '',
    sections,
    types: keyed(obj.types, readType),
    norms: keyed(obj.norms, readNorm),
  };
}

/** The definition with one section's lines replaced, blank lines dropped. */
export function withSection(def: FunctionDefinition, section: DefinitionSection, next: readonly string[]): FunctionDefinition {
  return { ...def, sections: { ...def.sections, [section]: lines([...next]) } };
}

/** The rule in effect on a day (`yyyy-MM-dd`): of the versions with this
 *  key, the one whose days include it. */
export function normOn(def: FunctionDefinition, key: string, day: string): NormDef | null {
  const at = dayIndexOf(day);
  if (at == null) return null;
  return def.norms.find((n) => n.key === key && span(n).from <= at && at <= span(n).to) ?? null;
}

const span = (n: NormDef) => ({
  from: n.valid_from ? dayIndexOf(n.valid_from) ?? -Infinity : -Infinity,
  to: n.valid_to ? dayIndexOf(n.valid_to) ?? Infinity : Infinity,
});

// --- the check ----------------------------------------------------------

/** Functions an expression can call on its own, CEL's and the aggregates
 *  §9.4 adds. */
const FUNCTIONS = new Set([
  'size', 'int', 'uint', 'double', 'string', 'bool', 'timestamp', 'duration', 'dyn', 'type', 'matches', 'has',
  'sum', 'count', 'min', 'max', 'avg', 'abs', 'round',
]);
/** Functions called on a value (`x.contains(y)`). */
const METHODS = new Set([
  'size', 'contains', 'startsWith', 'endsWith', 'matches',
  'getFullYear', 'getMonth', 'getDayOfMonth', 'getDate', 'getDayOfWeek', 'getDayOfYear',
  'getHours', 'getMinutes', 'getSeconds', 'getMilliseconds',
]);
/** CEL's macros: the first argument names each item of the list. */
const MACROS = new Set(['all', 'exists', 'exists_one', 'filter', 'map']);

/** What a name in an expression stands for. */
type Binding =
  | { k: 'collection'; type: TypeDef }
  | { k: 'record'; type: TypeDef }
  | { k: 'norm'; key: string }
  | { k: 'value' };

const VALUE: Binding = { k: 'value' };
const DECIMAL = /^-?\d+(\.\d+)?$/;
const CURRENCY = /^[A-Z]{3}$/;

const IDENT_RULE = 'letters, digits and _, starting with a letter';

/** Everything that keeps the typed part of a definition from being read by
 *  the kernel. Empty when it can be published. */
export function definitionErrors(def: FunctionDefinition): DefinitionGap[] {
  const gaps: DefinitionGap[] = [];
  const add = (message: string, values: Record<string, string | number>) => gaps.push({ message, values });
  const types = new Map<string, TypeDef>();

  for (const type of def.types) {
    if (!isIdentifier(type.key)) add(`The name of type “{type}” must use ${IDENT_RULE}.`, { type: type.key });
    if (types.has(type.key)) add('Two types are named “{type}”.', { type: type.key });
    else types.set(type.key, type);
    if (!(REA_KINDS as readonly string[]).includes(type.kind)) {
      add('Type “{type}” must be one of: {kinds}.', { type: type.key, kinds: REA_KINDS.join(', ') });
    }
  }

  for (const type of def.types) {
    const seen = new Set<string>();
    for (const f of type.fields) {
      const values = { type: type.key, field: f.key };
      if (!isIdentifier(f.key)) add(`The name of field “{type}.{field}” must use ${IDENT_RULE}.`, values);
      if (seen.has(f.key)) add('Type “{type}” has two fields named “{field}”.', values);
      seen.add(f.key);
      if (!(FIELD_TYPES as readonly string[]).includes(f.type)) {
        add('Field “{type}.{field}” must be one of: {fieldTypes}.', { ...values, fieldTypes: FIELD_TYPES.join(', ') });
      }
      if (f.type === 'money' && f.currency !== undefined && !CURRENCY.test(f.currency)) {
        add('Field “{type}.{field}” has a currency that is not a three-letter code.', values);
      }
      if (f.type === 'quantity' && !f.unit) add('Field “{type}.{field}” is a quantity and needs a unit.', values);
      if (f.type === 'choice') {
        const options = f.options ?? [];
        if (options.length === 0) add('Field “{type}.{field}” needs at least one choice.', values);
        const dupe = options.find((o, i) => options.indexOf(o) !== i);
        if (dupe) add('Field “{type}.{field}” lists “{option}” twice.', { ...values, option: dupe });
      }
      if (f.type === 'ref' && !(f.ref && types.has(f.ref))) {
        add('Field “{type}.{field}” refers to “{ref}”, which is not a type.', { ...values, ref: f.ref ?? '' });
      }
    }
  }

  const normKeys = new Set(def.norms.map((n) => n.key));
  const versions = new Map<string, NormDef[]>();
  const refersTo = new Map<string, Set<string>>();

  for (const norm of def.norms) {
    const rule = norm.key;
    if (!isIdentifier(rule)) add(`The name of rule “{rule}” must use ${IDENT_RULE}.`, { rule });
    if (types.has(rule)) add('Rule “{rule}” has the same name as a type.', { rule });
    if (!Number.isInteger(norm.version) || norm.version < 1) add('Rule “{rule}” needs a version that is a whole number from 1.', { rule });
    const same = versions.get(rule) ?? [];
    if (same.some((n) => n.version === norm.version)) add('Rule “{rule}” has two versions numbered {version}.', { rule, version: norm.version });
    same.push(norm);
    versions.set(rule, same);

    if (norm.expr === undefined && norm.value === undefined) add('Rule “{rule}” needs an expression or a value.', { rule });
    const v = norm.value;
    if (v !== undefined && typeof v === 'object') {
      if (!DECIMAL.test(v.amount)) add('Rule “{rule}” has an amount that is not a number.', { rule });
      if ('currency' in v && !CURRENCY.test(v.currency)) add('Rule “{rule}” has a currency that is not a three-letter code.', { rule });
      if ('unit' in v && !v.unit) add('Rule “{rule}” has a quantity without a unit.', { rule });
    }
    if (norm.per !== undefined && !(NORM_PERIODS as readonly string[]).includes(norm.per)) {
      add('Rule “{rule}” must repeat per one of: {periods}.', { rule, periods: NORM_PERIODS.join(', ') });
    }
    const from = norm.valid_from === undefined ? null : dayIndexOf(norm.valid_from);
    const to = norm.valid_to === undefined ? null : dayIndexOf(norm.valid_to);
    if (norm.valid_from !== undefined && from == null) add('Rule “{rule}” starts on a day that is not a calendar day (yyyy-MM-dd).', { rule });
    if (norm.valid_to !== undefined && to == null) add('Rule “{rule}” ends on a day that is not a calendar day (yyyy-MM-dd).', { rule });
    if (from != null && to != null && to < from) add('Rule “{rule}” ends before it starts.', { rule });

    const on = norm.on === undefined ? undefined : types.get(norm.on);
    if (norm.on !== undefined && !on) add('Rule “{rule}” is checked on “{on}”, which is not a type.', { rule, on: norm.on });

    if (norm.expr !== undefined) {
      const parsed = parseExpression(norm.expr);
      if (!parsed.ok) {
        add('The expression of rule “{rule}” cannot be read at character {at}: {error}', { rule, at: parsed.at + 1, error: parsed.error });
        continue;
      }
      const scope = new Map<string, Binding>();
      for (const t of types.values()) scope.set(t.key, { k: 'collection', type: t });
      for (const key of normKeys) if (!types.has(key)) scope.set(key, { k: 'norm', key });
      if (on) for (const f of on.fields) scope.set(f.key, fieldBinding(f, types));
      const used = new Set<string>();
      checkExpr(parsed.expr, scope, types, used, (message, values) => add(message, { rule, ...values }));
      const edges = refersTo.get(rule) ?? new Set<string>();
      for (const u of used) edges.add(u);
      refersTo.set(rule, edges);
    }
  }

  for (const [rule, same] of versions) {
    const sorted = [...same].sort((a, b) => span(a).from - span(b).from);
    for (let i = 1; i < sorted.length; i++) {
      if (span(sorted[i]).from <= span(sorted[i - 1]).to) {
        add('Versions {a} and {b} of rule “{rule}” are in effect on the same days.', { rule, a: sorted[i - 1].version, b: sorted[i].version });
      }
    }
  }

  const circle = findCircle(refersTo);
  if (circle) add('Rules {rules} refer to each other in a circle, so they never finish.', { rules: circle.join(' → ') });

  return gaps;
}

function fieldBinding(f: FieldDef, types: Map<string, TypeDef>): Binding {
  const target = f.type === 'ref' && f.ref ? types.get(f.ref) : undefined;
  return target ? { k: 'record', type: target } : VALUE;
}

/** Walks an expression, reporting names it cannot resolve. Collects the
 *  rules it uses into `used`. */
function checkExpr(
  expr: Expr, scope: Map<string, Binding>, types: Map<string, TypeDef>, used: Set<string>,
  report: (message: string, values: Record<string, string | number>) => void,
): Binding {
  const walk = (e: Expr, s: Map<string, Binding> = scope): Binding => checkExpr(e, s, types, used, report);
  switch (expr.k) {
    case 'lit':
      return VALUE;
    case 'ident': {
      const b = scope.get(expr.name);
      if (!b) {
        report('Rule “{rule}” uses “{name}”, which is not a type, a field or a rule.', { name: expr.name });
        return VALUE;
      }
      if (b.k === 'norm') used.add(b.key);
      return b;
    }
    case 'select': {
      const owner = walk(expr.operand);
      if (owner.k !== 'collection' && owner.k !== 'record') return VALUE;
      const f = owner.type.fields.find((x) => x.key === expr.field);
      if (!f) {
        report('Rule “{rule}” uses “{type}.{field}”, which is not a field of {type}.', { type: owner.type.key, field: expr.field });
        return VALUE;
      }
      return fieldBinding(f, types);
    }
    case 'call': {
      if (expr.target && MACROS.has(expr.fn)) {
        const list = walk(expr.target);
        const [item, ...rest] = expr.args;
        if (!item || item.k !== 'ident' || rest.length === 0) {
          report('Rule “{rule}” calls “{fn}” without a name for each item and a condition.', { fn: expr.fn });
          return VALUE;
        }
        const inner = new Map(scope);
        inner.set(item.name, list.k === 'collection' ? { k: 'record', type: list.type } : VALUE);
        for (const a of rest) walk(a, inner);
        return expr.fn === 'filter' && list.k === 'collection' ? list : VALUE;
      }
      if (!(expr.target ? METHODS : FUNCTIONS).has(expr.fn)) {
        report('Rule “{rule}” calls “{fn}”, which is not a function rules can use.', { fn: expr.fn });
      }
      if (expr.target) walk(expr.target);
      for (const a of expr.args) walk(a);
      return VALUE;
    }
    case 'index':
      walk(expr.operand);
      walk(expr.index);
      return VALUE;
    case 'list':
      for (const item of expr.items) walk(item);
      return VALUE;
    case 'map':
      for (const { key, value } of expr.entries) { walk(key); walk(value); }
      return VALUE;
    case 'unary':
      walk(expr.operand);
      return VALUE;
    case 'binary':
      walk(expr.left);
      walk(expr.right);
      return VALUE;
    case 'cond':
      walk(expr.test);
      walk(expr.then);
      walk(expr.otherwise);
      return VALUE;
  }
}

/** One circle of rules that use each other, if there is one. */
function findCircle(edges: Map<string, Set<string>>): string[] | null {
  const state = new Map<string, 'open' | 'done'>();
  const path: string[] = [];
  const visit = (node: string): string[] | null => {
    if (state.get(node) === 'done') return null;
    if (state.get(node) === 'open') return [...path.slice(path.indexOf(node)), node];
    state.set(node, 'open');
    path.push(node);
    for (const next of edges.get(node) ?? []) {
      const found = visit(next);
      if (found) return found;
    }
    path.pop();
    state.set(node, 'done');
    return null;
  };
  for (const node of edges.keys()) {
    const found = visit(node);
    if (found) return found;
  }
  return null;
}

/** What still has to be done before a function can be published: an
 *  intent, something it keeps, something that happens to it, and a typed
 *  part the kernel can read. */
export function publishGaps(def: FunctionDefinition): DefinitionGap[] {
  const gaps: DefinitionGap[] = [];
  if (!def.intent.trim()) gaps.push({ message: 'Write what this function is for.' });
  const events = def.types.filter((t) => t.kind === 'commitment' || t.kind === 'fact').length;
  if (def.sections.things.length + def.types.length - events === 0) gaps.push({ message: 'Add at least one thing it keeps track of.' });
  const happens = def.sections.commitments.length + def.sections.facts.length + events;
  if (happens === 0) gaps.push({ message: 'Add at least one commitment or fact.' });
  return [...gaps, ...definitionErrors(def)];
}

/** The order_index that puts a new row after the last one. */
export function nextOrder(rows: readonly { order_index: number | null }[]): number {
  let last = 0;
  for (const r of rows) if (r.order_index != null && r.order_index > last) last = r.order_index;
  return last + 1;
}

/** A status change as the row stores it: publishing stamps the time, going
 *  back to a draft clears it. */
export function statusPatch(status: FunctionStatus, now = new Date()): { status: FunctionStatus; published_at: string | null } {
  return { status, published_at: status === 'published' ? now.toISOString() : null };
}
