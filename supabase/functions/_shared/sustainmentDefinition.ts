// =============================================================
// A Sustainment function's definition document, contract `sustainment/v0`
// (PRODUCT.md §9.4): what the function is for, and what it keeps, in the
// resources–events–agents vocabulary of §9.3.
//
// Two layers. Each section is a list of short lines a person can read and
// edit (notes). Beside them, `types`, `norms`, `intakes` and `approvals`
// hold what the kernel reads as values: the kinds of record the function
// keeps with the company's own fields, the rules over them (an expression or
// a value, with the days it is in effect and its version), where records
// come in from (a source's columns read into a type's fields, and which of
// them tell one row from another), and who confirms a type's claims, in
// which steps (the ledger lets only them confirm, and asks them in the
// Inbox). Amounts carry their currency and
// quantities their unit (principle 7); the names, categories, rates and
// thresholds are the company's values, never the vessel's words.
//
// `definitionErrors` is the check a definition passes before it can be
// published: names, field types, references, the expressions' syntax and
// what each intake reads.
//
// Pure: the hooks store this in `sustainment_functions.definition`, the
// page reads it back through `readDefinition`. The API and MCP entry
// (supabase/functions/_shared/sustainmentTools.ts) checks the same shape
// through supabase/functions/_shared/sustainmentDefinition.ts, which is
// this file byte for byte (a test keeps them equal): change this one and
// copy it over. It imports nothing, so the copy runs on Deno as it is.
// =============================================================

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

/** What an intake reads: rows with named columns (a CSV, an export), or
 *  one file that arrived (a PDF, a picture, a mail's text), which the
 *  Sustainment's own AI reads into one claim. */
const INTAKE_READS = ['rows', 'file'] as const;

/** Where records come in from (a statement, an export, a document that
 *  arrived), read as values: each row of the source, or each file, becomes
 *  a claim of one type. What the columns or the document's items are
 *  called, how amounts and days are written, and the currency are the
 *  company's; the kernel only reads them. */
export interface IntakeDef {
  key: string;
  label?: string;
  /** One of INTAKE_READS; `rows` when missing. Anything else is reported
   *  by the check. */
  reads?: string;
  /** The type each row or file becomes. */
  type: string;
  /** Field key → the source's column that holds it; for a file, what the
   *  document calls the item (the words printed beside it). */
  columns: Record<string, string>;
  /** The fields that tell one row of the source from another, so the same
   *  row coming in twice is kept once. Every field it reads when missing.
   *  A file is told apart by its own content, so a file intake has none. */
  row_key?: string[];
  /** The field holding the day it happened (a date or datetime field). */
  occurred?: string;
  /** The currency of money fields that do not fix one (ISO 4217). */
  currency?: string;
  /** The decimal mark amounts are written with: `.` (the default) or `,`. */
  decimal?: string;
  /** How days are written, from yyyy, MM / M, dd / d and separators, e.g.
   *  `dd.MM.yyyy`. Year, month, day in that order when missing. */
  date_format?: string;
  /** What starts the intake without anyone sending it in. Absent: records
   *  come in only when someone (a person, Clay) hands them over. */
  trigger?: IntakeTrigger;
}

/** The kinds of trigger: a mail that arrives in the Space's connected
 *  mailbox, a call to the intake's own webhook, or a time to fetch a file
 *  from an address. Which mailbox, sender, subject or address is the
 *  company's; the kernel only knows the kinds. */
const TRIGGER_KINDS = ['mail', 'webhook', 'schedule'] as const;
/** What a mail trigger reads from a mail: one kind of attachment, any
 *  attachment it can read, or the mail's own text. Absent: its
 *  attachments, or its text when it has none. */
const MAIL_PARTS = ['pdf', 'image', 'text', 'any', 'body'] as const;
/** How often a mail trigger looks, in minutes; the scheduler
 *  (supabase/functions/_shared/sustainmentTriggers.ts) looks every 15 when
 *  the definition does not say. */
const MAIL_EVERY = { min: 5, max: 1440 } as const;

export interface IntakeTrigger {
  /** One of TRIGGER_KINDS; anything else is reported by the check. */
  on: string;
  /** mail: the sender's address, or the part after `@`. */
  from?: string;
  /** mail: words the subject contains. */
  subject?: string;
  /** mail: one of MAIL_PARTS. */
  attachment?: string;
  /** mail: minutes between looks (MAIL_EVERY). */
  every?: number;
  /** schedule: when to fetch, as five cron fields (minute hour day month weekday). */
  cron?: string;
  /** schedule: the IANA time zone the cron is read in; UTC when missing. */
  timezone?: string;
  /** schedule: the https address the file is fetched from. */
  url?: string;
}

/** Who may confirm a step, besides named Workers: the Space's owners, or
 *  any member of it. */
const APPROVAL_ROLES = ['owner', 'member'] as const;
/** A claim goes through at most this many steps. */
const MAX_APPROVAL_STEPS = 8;
const WORKER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** One step of an approval: who may confirm the claim at this point. */
export interface ApprovalStep {
  /** What the step is called (the team's word for it). */
  label?: string;
  /** One of APPROVAL_ROLES: the Space's members with that role. */
  role?: string;
  /** Workers (people with an account) who may confirm it, by id. */
  workers?: string[];
  /** Clay, working for someone the step names, may confirm it, when the
   *  claim keeps the rules and it is sure; what it does not confirm waits
   *  on the people above. */
  ai?: boolean;
}

/** Who confirms the claims of one type, in which order (PRODUCT.md §9.2,
 *  §9.4 approvals). A claim of the type is confirmed once its last step
 *  is; the ledger refuses a confirmation from anyone the step does not
 *  name, and each step's people see the claim waiting in their Inbox. A
 *  type with no approval is confirmed once, by any member. */
export interface ApprovalDef {
  key: string;
  label?: string;
  /** The type whose claims it confirms. */
  type: string;
  steps: ApprovalStep[];
}

export interface FunctionDefinition {
  contract: typeof DEFINITION_CONTRACT;
  /** Who uses it and why. */
  intent: string;
  sections: Record<DefinitionSection, string[]>;
  types: TypeDef[];
  norms: NormDef[];
  intakes: IntakeDef[];
  approvals: ApprovalDef[];
}

export type FunctionStatus = 'draft' | 'published';

/** Something that keeps a definition from being published, as an English
 *  message with `{placeholders}` the page translates and fills. */
export interface DefinitionGap { message: string; values?: Record<string, string | number> }

export function emptySections(): Record<DefinitionSection, string[]> {
  return Object.fromEntries(DEFINITION_SECTIONS.map((s) => [s, []])) as unknown as Record<DefinitionSection, string[]>;
}

export function emptyDefinition(intent = ''): FunctionDefinition {
  return { contract: DEFINITION_CONTRACT, intent, sections: emptySections(), types: [], norms: [], intakes: [], approvals: [] };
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

/** A number written as a number is kept only while it is exact: past
 *  2^53 it may already have been rounded on its way in, so it reads as no
 *  number and the check asks for it as text. */
const exact = (n: number): string => (Number.isFinite(n) && Math.abs(n) <= Number.MAX_SAFE_INTEGER ? String(n) : '');

function readValue(raw: unknown): NormValue | undefined {
  if (typeof raw === 'string' || typeof raw === 'boolean') return raw;
  if (typeof raw === 'number') return { amount: exact(raw) };
  const obj = record(raw);
  if (!obj) return undefined;
  const amount = typeof obj.amount === 'number' ? exact(obj.amount)
    : typeof obj.amount === 'string' ? obj.amount.trim() : undefined;
  if (amount === undefined) return undefined;
  // A currency or unit that is not text is kept as an empty one, so the
  // check reports it instead of the amount quietly losing it.
  if (obj.currency !== undefined) return { amount, currency: typeof obj.currency === 'string' ? obj.currency.trim() : '' };
  if (obj.unit !== undefined) return { amount, unit: typeof obj.unit === 'string' ? obj.unit.trim() : '' };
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

function readIntake(row: Record<string, unknown>, key: string): IntakeDef {
  const columns: Record<string, string> = {};
  // A column that is not text is kept as an empty one, so the check
  // reports it instead of the field quietly losing its column.
  for (const [field, column] of Object.entries(record(row.columns) ?? {})) {
    if (field.trim()) columns[field.trim()] = typeof column === 'string' ? column.trim() : '';
  }
  return optional({
    key, label: text(row.label), reads: text(row.reads), type: text(row.type) ?? '', columns,
    row_key: Array.isArray(row.row_key) ? lines(row.row_key) : undefined,
    occurred: text(row.occurred), currency: text(row.currency), decimal: text(row.decimal), date_format: text(row.date_format),
    trigger: readTrigger(row.trigger),
  });
}

function readTrigger(raw: unknown): IntakeTrigger | undefined {
  const row = record(raw);
  if (!row) return undefined;
  return optional({
    // A trigger with no kind is kept as an empty one, so the check reports it.
    on: text(row.on) ?? '',
    from: text(row.from), subject: text(row.subject), attachment: text(row.attachment),
    // Minutes that are not a number read as 0, which the check reports.
    every: row.every === undefined ? undefined : typeof row.every === 'number' ? row.every : 0,
    cron: text(row.cron), timezone: text(row.timezone), url: text(row.url),
  });
}

function readApproval(row: Record<string, unknown>, key: string): ApprovalDef {
  const steps: ApprovalStep[] = [];
  // A step that is not an object is kept as an empty one, so the check
  // reports it instead of the approval quietly losing a step.
  for (const raw of Array.isArray(row.steps) ? row.steps : []) {
    const step = record(raw) ?? {};
    steps.push(optional({
      label: text(step.label), role: text(step.role),
      // Ids in lower case, as the database writes a uuid as text.
      workers: Array.isArray(step.workers) ? lines(step.workers).map((w) => w.toLowerCase()) : undefined,
      // Only a plain true lets Clay confirm; anything else leaves it to people.
      ai: step.ai === true ? true : undefined,
    }));
  }
  return optional({ key, label: text(row.label), type: text(row.type) ?? '', steps });
}

/** Pure. Five cron fields, each `*`, numbers, ranges, lists and steps. Which
 *  times they name is the scheduler's to work out. */
const CRON_FIELD = /^(\*|\d{1,2}(-\d{1,2})?)(\/\d{1,2})?(,(\*|\d{1,2}(-\d{1,2})?)(\/\d{1,2})?)*$/;
function cronReadable(cron: string): boolean {
  const fields = cron.trim().split(/\s+/);
  return fields.length === 5 && fields.every((f) => CRON_FIELD.test(f));
}

const MAIL_ADDRESS = /^([^\s@]+@)?[^\s@]+\.[^\s@]+$/;

/** The check of an intake's trigger, as messages with `{intake}`. */
function triggerGaps(intake: IntakeDef, add: (message: string, values: Record<string, string | number>) => void): void {
  const t = intake.trigger;
  if (!t) return;
  const at = { intake: intake.key };
  if (!(TRIGGER_KINDS as readonly string[]).includes(t.on)) {
    add('Intake “{intake}” is started by “{on}”, which is not one of mail, webhook or schedule.', { ...at, on: t.on });
    return;
  }
  const others: Record<string, (keyof IntakeTrigger)[]> = {
    mail: ['cron', 'timezone', 'url'], webhook: ['from', 'subject', 'attachment', 'every', 'cron', 'timezone', 'url'], schedule: ['from', 'subject', 'attachment', 'every'],
  };
  for (const key of others[t.on]) {
    if (t[key] !== undefined) add('Intake “{intake}” is started by {on}, which takes no “{key}”.', { ...at, on: t.on, key });
  }
  if (t.on === 'mail') {
    if (intake.reads !== 'file') add('Intake “{intake}” is started by mail, so it must read a file (reads: file).', at);
    if (t.from === undefined && t.subject === undefined) add('Intake “{intake}” is started by mail and needs a sender or subject words, so it does not take in every mail.', at);
    if (t.from !== undefined && !MAIL_ADDRESS.test(t.from)) add('Intake “{intake}” is started by mail from “{from}”, which is not an address or a domain.', { ...at, from: t.from });
    if (t.subject !== undefined && /["()]/.test(t.subject)) add('Intake “{intake}” is started by mail whose subject words have quotes or brackets; leave them out.', at);
    if (t.attachment !== undefined && !(MAIL_PARTS as readonly string[]).includes(t.attachment)) {
      add('Intake “{intake}” reads “{part}” of a mail, which is not one of pdf, image, text, any or body.', { ...at, part: t.attachment });
    }
    if (t.every !== undefined && !(Number.isInteger(t.every) && t.every >= MAIL_EVERY.min && t.every <= MAIL_EVERY.max)) {
      add('Intake “{intake}” looks for mail every {every} minutes; use a whole number from 5 to 1440.', { ...at, every: t.every });
    }
  }
  if (t.on === 'schedule') {
    if (t.cron === undefined || !cronReadable(t.cron)) add('Intake “{intake}” is started on a schedule and needs five cron fields (minute hour day month weekday).', at);
    if (t.url === undefined || !/^https:\/\/[^\s/]+\.[^\s/]+/.test(t.url)) add('Intake “{intake}” is started on a schedule and needs the https address to fetch from.', at);
    if (t.timezone !== undefined && !/^[A-Za-z_]+(\/[A-Za-z0-9_+-]+)*$/.test(t.timezone)) add('Intake “{intake}” has a time zone “{zone}” that is not an IANA name.', { ...at, zone: t.timezone });
  }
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
    intakes: keyed(obj.intakes, readIntake),
    approvals: keyed(obj.approvals, readApproval),
  };
}

/** The definition with one section's lines replaced, blank lines dropped. */
export function withSection(def: FunctionDefinition, section: DefinitionSection, next: readonly string[]): FunctionDefinition {
  return { ...def, sections: { ...def.sections, [section]: lines([...next]) } };
}

/** The rule in effect on a day (`yyyy-MM-dd`): of the versions with this
 *  key, the one whose days include it. */
export function normOn(def: FunctionDefinition, key: string, day: string): NormDef | null {
  const at = dayOf(day);
  if (at == null) return null;
  return def.norms.find((n) => n.key === key && span(n).from <= at && at <= span(n).to) ?? null;
}

const span = (n: NormDef) => ({
  from: n.valid_from ? dayOf(n.valid_from) ?? -Infinity : -Infinity,
  to: n.valid_to ? dayOf(n.valid_to) ?? Infinity : Infinity,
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

/** A day's written form split into its tokens — yyyy, MM, M, dd, d, and
 *  anything that is not a letter between them — or null unless it uses
 *  each of year, month and day once. The ledger's intake reads days with
 *  the same tokens (supabase/functions/_shared/sustainmentLedger.ts). */
function dateFormatTokens(format: string): string[] | null {
  const tokens = format.match(/yyyy|MM?|dd?|[^A-Za-z]/g) ?? [];
  if (tokens.join('') !== format) return null;
  const count = (re: RegExp) => tokens.filter((t) => re.test(t)).length;
  return count(/^yyyy$/) === 1 && count(/^MM?$/) === 1 && count(/^dd?$/) === 1 ? tokens : null;
}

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
    const from = norm.valid_from === undefined ? null : dayOf(norm.valid_from);
    const to = norm.valid_to === undefined ? null : dayOf(norm.valid_to);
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
      try {
        checkExpr(parsed.expr, scope, types, used, (message, values) => add(message, { rule, ...values }));
      } catch (e) {
        // A long chain such as `a + a + …` is deep without nesting; the
        // check says so rather than failing the save that reads it.
        if (!(e instanceof RangeError)) throw e;
        add('The expression of rule “{rule}” is too long a chain to check; split it into rules.', { rule });
      }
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

  const intakeKeys = new Set<string>();
  for (const intake of def.intakes) {
    const at = { intake: intake.key };
    if (!isIdentifier(intake.key)) add(`The name of intake “{intake}” must use ${IDENT_RULE}.`, at);
    if (intakeKeys.has(intake.key)) add('Two intakes are named “{intake}”.', at);
    intakeKeys.add(intake.key);
    if (intake.reads !== undefined && !(INTAKE_READS as readonly string[]).includes(intake.reads)) {
      add('Intake “{intake}” reads “{reads}”, which is not one of rows or file.', { ...at, reads: intake.reads });
    }
    const readsFile = intake.reads === 'file';
    if (readsFile && intake.row_key !== undefined) {
      add('Intake “{intake}” reads a file, which is told apart by its own content; leave out row_key.', at);
    }
    if (intake.currency !== undefined && !CURRENCY.test(intake.currency)) add('Intake “{intake}” has a currency that is not a three-letter code.', at);
    if (intake.decimal !== undefined && intake.decimal !== '.' && intake.decimal !== ',') {
      add('Intake “{intake}” must write amounts with “.” or “,” as the decimal mark.', at);
    }
    if (intake.date_format !== undefined && !dateFormatTokens(intake.date_format)) {
      add('Intake “{intake}” has a date format that does not use each of yyyy, MM and dd once.', at);
    }
    triggerGaps(intake, add);
    const type = types.get(intake.type);
    if (!type) {
      add('Intake “{intake}” reads into “{type}”, which is not a type.', { ...at, type: intake.type });
      continue;
    }
    const read = Object.keys(intake.columns);
    if (read.length === 0) add('Intake “{intake}” needs at least one column to read.', at);
    for (const key of read) {
      const field = type.fields.find((f) => f.key === key);
      const values = { ...at, type: type.key, field: key };
      if (!field) {
        add('Intake “{intake}” reads into “{field}”, which is not a field of {type}.', values);
        continue;
      }
      if (!intake.columns[key]) add('Intake “{intake}” reads “{field}” from no column.', values);
      if (field.type === 'money' && field.currency === undefined && intake.currency === undefined) {
        add('Intake “{intake}” reads an amount into “{field}” and needs a currency for it.', values);
      }
    }
    if (!readsFile && intake.row_key !== undefined && intake.row_key.length === 0) add('Intake “{intake}” needs at least one field to tell rows apart.', at);
    for (const key of readsFile ? [] : intake.row_key ?? []) {
      if (!read.includes(key)) add('Intake “{intake}” tells rows apart by “{field}”, which it does not read.', { ...at, field: key });
    }
    if (intake.occurred !== undefined) {
      const field = type.fields.find((f) => f.key === intake.occurred);
      if (!field || !read.includes(field.key) || (field.type !== 'date' && field.type !== 'datetime')) {
        add('Intake “{intake}” takes the day it happened from “{field}”, which is not a date it reads.', { ...at, field: intake.occurred });
      }
    }
  }

  const approvalKeys = new Set<string>();
  const approvedTypes = new Set<string>();
  for (const approval of def.approvals) {
    const at = { approval: approval.key };
    if (!isIdentifier(approval.key)) add(`The name of approval “{approval}” must use ${IDENT_RULE}.`, at);
    if (approvalKeys.has(approval.key)) add('Two approvals are named “{approval}”.', at);
    approvalKeys.add(approval.key);
    if (!types.has(approval.type)) add('Approval “{approval}” confirms “{type}”, which is not a type.', { ...at, type: approval.type });
    else if (approvedTypes.has(approval.type)) add('Two approvals confirm type “{type}”; give it one, with its steps in order.', { type: approval.type });
    approvedTypes.add(approval.type);
    if (approval.steps.length === 0) add('Approval “{approval}” needs at least one step.', at);
    if (approval.steps.length > MAX_APPROVAL_STEPS) add('Approval “{approval}” has more than {max} steps.', { ...at, max: MAX_APPROVAL_STEPS });
    // One person confirms one step of a claim, so two steps left to the
    // same one person could never both be confirmed.
    const soleOf = new Map<string, number>();
    approval.steps.forEach((step, i) => {
      const sole = step.role === undefined && step.workers?.length === 1 ? step.workers[0] : undefined;
      if (sole === undefined) return;
      const first = soleOf.get(sole);
      if (first !== undefined) add('Steps {a} and {b} of approval “{approval}” leave it to the same one person, who confirms only one step.', { ...at, a: first, b: i + 1 });
      else soleOf.set(sole, i + 1);
    });
    approval.steps.forEach((step, i) => {
      const values = { ...at, step: i + 1 };
      if (step.role !== undefined && !(APPROVAL_ROLES as readonly string[]).includes(step.role)) {
        add('Step {step} of approval “{approval}” is for “{role}”, which is not owner or member.', { ...values, role: step.role });
      }
      if (step.role === undefined && !step.workers?.length) {
        add('Step {step} of approval “{approval}” names nobody to confirm it: give it a role or Workers.', values);
      }
      for (const worker of step.workers ?? []) {
        if (!WORKER_ID.test(worker)) add('Step {step} of approval “{approval}” names “{worker}”, which is not a Worker id.', { ...values, worker });
      }
    });
  }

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
    case 'index': {
      // One item of a type's records is a record of that type, so the
      // fields read from it are checked too.
      const list = walk(expr.operand);
      walk(expr.index);
      return list.k === 'collection' ? { k: 'record', type: list.type } : VALUE;
    }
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

/** A gap as one English sentence, its placeholders filled. */
export function gapText(gap: DefinitionGap): string {
  return gap.message.replace(/\{(\w+)\}/g, (all, name: string) => (gap.values && name in gap.values ? String(gap.values[name]) : all));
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

/** A calendar day (`yyyy-MM-dd`) as a whole number of days, or null when
 *  it is not one. Read as UTC, so no time zone can move it. */
function dayOf(value: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const time = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value ? time / 86_400_000 : null;
}

// --- expressions ----------------------------------------------------------
//
// Reads a rule's expression (PRODUCT.md §9.4: expressions are CEL). This is
// the parser only: it turns the text into a tree, or says where it stops
// making sense, so a definition can be checked when it is saved. Evaluating
// the tree belongs to the kernel.
//
// The grammar is CEL's (cel-spec, langdef.md) without bytes, raw and
// triple-quoted strings, which a rule does not need. An expression is kept
// to a size a machine can check (principle 8): a length and a nesting limit.

export type Expr =
  | { k: 'lit'; value: string | number | boolean | null; at: number }
  | { k: 'ident'; name: string; at: number }
  | { k: 'select'; operand: Expr; field: string; at: number }
  | { k: 'call'; target: Expr | null; fn: string; args: Expr[]; at: number }
  | { k: 'index'; operand: Expr; index: Expr; at: number }
  | { k: 'list'; items: Expr[]; at: number }
  | { k: 'map'; entries: { key: Expr; value: Expr }[]; at: number }
  | { k: 'unary'; op: '!' | '-'; operand: Expr; at: number }
  | { k: 'binary'; op: string; left: Expr; right: Expr; at: number }
  | { k: 'cond'; test: Expr; then: Expr; otherwise: Expr; at: number };

export type ParseResult = { ok: true; expr: Expr } | { ok: false; error: string; at: number };

const MAX_EXPRESSION_LENGTH = 2000;
const MAX_EXPRESSION_DEPTH = 32;

/** Words CEL keeps for itself: never a name. */
const RESERVED_WORDS = new Set([
  'true', 'false', 'null', 'in', 'as', 'break', 'const', 'continue', 'else', 'for', 'function', 'if',
  'import', 'let', 'loop', 'package', 'namespace', 'return', 'var', 'void', 'while',
]);

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** A name an expression can use: a CEL identifier that is not reserved. */
function isIdentifier(name: string): boolean {
  return IDENT.test(name) && !RESERVED_WORDS.has(name);
}

type Token =
  | { t: 'num'; value: number; at: number }
  | { t: 'str'; value: string; at: number }
  | { t: 'ident'; value: string; at: number }
  | { t: 'op'; value: string; at: number }
  | { t: 'end'; at: number };

class Stop extends Error {
  constructor(message: string, readonly at: number) { super(message); }
}

const OPERATORS = ['&&', '||', '==', '!=', '<=', '>=', '<', '>', '+', '-', '*', '/', '%', '!', '?', ':', '.', ',', '(', ')', '[', ']', '{', '}'];
const ESCAPES: Record<string, string> = { n: '\n', r: '\r', t: '\t', '\\': '\\', "'": "'", '"': '"', '`': '`', '?': '?', a: '\x07', b: '\b', f: '\f', v: '\v' };

function tokenize(src: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') i++; continue; }
    const at = i;
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] ?? ''))) {
      const hex = /^0[xX][0-9a-fA-F]+[uU]?/.exec(src.slice(i));
      if (hex) { out.push({ t: 'num', value: parseInt(hex[0].replace(/[uU]$/, ''), 16), at }); i += hex[0].length; continue; }
      const m = /^(?:[0-9]+(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?|\.[0-9]+(?:[eE][+-]?[0-9]+)?)[uU]?/.exec(src.slice(i))!;
      out.push({ t: 'num', value: Number(m[0].replace(/[uU]$/, '')), at });
      i += m[0].length;
      continue;
    }
    if (c === '"' || c === "'") {
      let value = '';
      i++;
      for (;;) {
        if (i >= src.length || src[i] === '\n') throw new Stop('A text value is not closed.', at);
        const ch = src[i];
        if (ch === c) { i++; break; }
        if (ch === '\\') {
          const next = src[i + 1];
          if (next === 'u' || next === 'x') {
            const len = next === 'u' ? 4 : 2;
            const code = src.slice(i + 2, i + 2 + len);
            if (!new RegExp(`^[0-9a-fA-F]{${len}}$`).test(code)) throw new Stop('An escape in a text value is not valid.', i);
            value += String.fromCharCode(parseInt(code, 16));
            i += 2 + len;
            continue;
          }
          if (next === undefined || !(next in ESCAPES)) throw new Stop('An escape in a text value is not valid.', i);
          value += ESCAPES[next];
          i += 2;
          continue;
        }
        value += ch;
        i++;
      }
      out.push({ t: 'str', value, at });
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i))!;
      out.push({ t: 'ident', value: m[0], at });
      i += m[0].length;
      continue;
    }
    const op = OPERATORS.find((o) => src.startsWith(o, i));
    if (!op) throw new Stop(`“${c}” cannot be used here.`, at);
    out.push({ t: 'op', value: op, at });
    i += op.length;
  }
  out.push({ t: 'end', at: src.length });
  return out;
}

class Parser {
  private i = 0;
  private depth = 0;
  constructor(private readonly tokens: Token[]) {}

  private peek(): Token { return this.tokens[this.i]; }
  private isOp(value: string): boolean { const t = this.peek(); return t.t === 'op' && t.value === value; }
  private isWord(value: string): boolean { const t = this.peek(); return t.t === 'ident' && t.value === value; }
  private take(): Token { return this.tokens[this.i++]; }
  private expect(value: string): void {
    if (!this.isOp(value)) throw new Stop(`“${value}” is missing.`, this.peek().at);
    this.i++;
  }

  parse(): Expr {
    const expr = this.expr();
    const rest = this.peek();
    if (rest.t !== 'end') throw new Stop('The expression continues after it should have ended.', rest.at);
    return expr;
  }

  private expr(): Expr {
    if (++this.depth > MAX_EXPRESSION_DEPTH) throw new Stop(`The expression nests more than ${MAX_EXPRESSION_DEPTH} levels.`, this.peek().at);
    try {
      const test = this.or();
      if (!this.isOp('?')) return test;
      this.i++;
      const then = this.or();
      this.expect(':');
      return { k: 'cond', test, then, otherwise: this.expr(), at: test.at };
    } finally {
      this.depth--;
    }
  }

  private binaryLevel(next: () => Expr, ops: readonly string[], words: readonly string[] = []): Expr {
    let left = next();
    for (;;) {
      const t = this.peek();
      const op = t.t === 'op' && ops.includes(t.value) ? t.value : t.t === 'ident' && words.includes(t.value) ? t.value : null;
      if (!op) return left;
      this.i++;
      left = { k: 'binary', op, left, right: next(), at: t.at };
    }
  }

  private or = (): Expr => this.binaryLevel(this.and, ['||']);
  private and = (): Expr => this.binaryLevel(this.relation, ['&&']);
  private relation = (): Expr => this.binaryLevel(this.addition, ['<', '<=', '>', '>=', '==', '!='], ['in']);
  private addition = (): Expr => this.binaryLevel(this.multiplication, ['+', '-']);
  private multiplication = (): Expr => this.binaryLevel(this.unary, ['*', '/', '%']);

  private unary = (): Expr => {
    const t = this.peek();
    if (t.t === 'op' && (t.value === '!' || t.value === '-')) {
      // Each `!` or `-` is a level too, so a long run of them stays within
      // the nesting limit the check can walk.
      if (++this.depth > MAX_EXPRESSION_DEPTH) throw new Stop(`The expression nests more than ${MAX_EXPRESSION_DEPTH} levels.`, t.at);
      this.i++;
      try {
        return { k: 'unary', op: t.value, operand: this.unary(), at: t.at };
      } finally {
        this.depth--;
      }
    }
    return this.member();
  };

  private member(): Expr {
    let expr = this.primary();
    for (;;) {
      if (this.isOp('.')) {
        this.i++;
        const name = this.take();
        if (name.t !== 'ident') throw new Stop('A name is missing after “.”.', name.at);
        if (RESERVED_WORDS.has(name.value)) throw new Stop(`“${name.value}” is a reserved word.`, name.at);
        if (this.isOp('(')) expr = { k: 'call', target: expr, fn: name.value, args: this.args(')'), at: name.at };
        else expr = { k: 'select', operand: expr, field: name.value, at: name.at };
      } else if (this.isOp('[')) {
        const at = this.take().at;
        const index = this.expr();
        this.expect(']');
        expr = { k: 'index', operand: expr, index, at };
      } else {
        return expr;
      }
    }
  }

  /** A comma-separated list after an opening bracket, a trailing comma allowed. */
  private args(close: string): Expr[] {
    this.i++;
    const items: Expr[] = [];
    while (!this.isOp(close)) {
      items.push(this.expr());
      if (!this.isOp(',')) break;
      this.i++;
    }
    this.expect(close);
    return items;
  }

  private primary(): Expr {
    const t = this.peek();
    if (t.t === 'num') { this.i++; return { k: 'lit', value: t.value, at: t.at }; }
    if (t.t === 'str') { this.i++; return { k: 'lit', value: t.value, at: t.at }; }
    if (t.t === 'ident') {
      this.i++;
      if (t.value === 'true' || t.value === 'false') return { k: 'lit', value: t.value === 'true', at: t.at };
      if (t.value === 'null') return { k: 'lit', value: null, at: t.at };
      if (RESERVED_WORDS.has(t.value)) throw new Stop(`“${t.value}” is a reserved word.`, t.at);
      if (this.isOp('(')) return { k: 'call', target: null, fn: t.value, args: this.args(')'), at: t.at };
      return { k: 'ident', name: t.value, at: t.at };
    }
    if (t.t === 'op' && t.value === '(') {
      this.i++;
      const inner = this.expr();
      this.expect(')');
      return inner;
    }
    if (t.t === 'op' && t.value === '[') return { k: 'list', items: this.args(']'), at: t.at };
    if (t.t === 'op' && t.value === '{') {
      this.i++;
      const entries: { key: Expr; value: Expr }[] = [];
      while (!this.isOp('}')) {
        const key = this.expr();
        this.expect(':');
        entries.push({ key, value: this.expr() });
        if (!this.isOp(',')) break;
        this.i++;
      }
      this.expect('}');
      return { k: 'map', entries, at: t.at };
    }
    if (t.t === 'end') throw new Stop('The expression ends too early.', t.at);
    if (this.isWord('in')) throw new Stop('“in” needs a value on its left.', t.at);
    throw new Stop(`“${t.t === 'op' ? t.value : ''}” cannot start a value.`, t.at);
  }
}

/** Parses one expression. A failure says why and at which character. */
export function parseExpression(src: string): ParseResult {
  if (!src.trim()) return { ok: false, error: 'The expression is empty.', at: 0 };
  if (src.length > MAX_EXPRESSION_LENGTH) return { ok: false, error: `The expression is longer than ${MAX_EXPRESSION_LENGTH} characters.`, at: MAX_EXPRESSION_LENGTH };
  try {
    return { ok: true, expr: new Parser(tokenize(src)).parse() };
  } catch (e) {
    if (e instanceof Stop) return { ok: false, error: e.message, at: e.at };
    throw e;
  }
}
