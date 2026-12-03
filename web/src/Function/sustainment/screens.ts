import type { AmountValue, FieldDef, FunctionDefinition, RecordLookup, ScreenDef, ScreenFilter, ScreenMetric, TypeDef, ViewOrder } from './definition';
import type { claimViews } from './ledger';

// A function's screens as people use them (PRODUCT.md §9.8): which lists,
// boards and calendars it has, what each shows, and how a record reads and
// is written on them. Everything here is worked out from the definition, so
// any company's function opens as an application. The parts that draw it
// are in ActivitySpace/sustainment/app.

type ClaimView = ReturnType<typeof claimViews>[number];
/** A record as the screens read it. */
export type AppRecord = Pick<ClaimView, 'id' | 'type' | 'fields' | 'stage' | 'current' | 'occurredOn' | 'recordedAt' | 'source' | 'restatedBy'>;

/** Where a screen stands in the sidebar: the work people do, the master
 *  data it refers to, and what the ledger works out. */
export type ScreenGroup = 'work' | 'masters' | 'reports';

export interface Screen {
  /** Names the screen in the app's address. */
  key: string;
  label: string;
  icon: string | null;
  group: ScreenGroup;
  type: TypeDef | null;
  view: string | null;
  layout: 'table' | 'board' | 'calendar';
  columns: string[];
  groupBy: string | null;
  date: string | null;
  order: ViewOrder[];
  filter: ScreenFilter[];
  metrics: ScreenMetric[];
  totals: string[];
  labels: Record<string, string>;
}

const AMOUNTS = ['money', 'quantity', 'number'];
const MASTER_KINDS = ['party', 'resource', 'place'];

/** Pure. The field a record of the type is called by: the one the type
 *  names, else its first text field, else its first field. */
export function titleField(type: TypeDef): FieldDef | undefined {
  return (type.title ? type.fields.find((f) => f.key === type.title) : undefined)
    ?? type.fields.find((f) => f.type === 'text' && f.format !== 'multiline')
    ?? type.fields[0];
}

const typeGroup = (type: TypeDef): ScreenGroup => (MASTER_KINDS.includes(type.kind) ? 'masters' : 'work');

/** The most columns a list opens with besides the record's name. */
const MAX_COLUMNS = 7;

/** Pure. The columns a list of the type opens with: everything but its name
 *  and its long text, what money it is about before the rest is cut. */
export function defaultColumns(type: TypeDef): string[] {
  const title = titleField(type)?.key;
  const rest = type.fields.filter((f) => f.key !== title && f.format !== 'multiline');
  if (rest.length <= MAX_COLUMNS) return rest.map((f) => f.key);
  const rank = (f: FieldDef) => (f.type === 'money' ? 0 : f.type === 'choice' || f.type === 'date' ? 1 : f.type === 'ref' ? 2 : 3);
  const kept = new Set([...rest].sort((a, b) => rank(a) - rank(b)).slice(0, MAX_COLUMNS).map((f) => f.key));
  return rest.filter((f) => kept.has(f.key)).map((f) => f.key);
}

/** Pure. The order a list opens in: the newest by its own date. */
function defaultOrder(type: TypeDef): ViewOrder[] {
  const date = type.fields.find((f) => f.type === 'date' || f.type === 'datetime');
  return date && typeGroup(type) === 'work' ? [{ column: date.key, desc: true }] : [];
}

/** Pure. A key's words, for a column nobody has named. */
export const wordsOf = (key: string): string => {
  const words = key.replace(/_/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** Pure. The columns added up where the screen does not say: those its
 *  figures add up, amounts a match or a rule works with, and, for a type
 *  that holds no quantity or number to multiply, its money. A price beside
 *  a quantity is left out: its sum means nothing. */
export function defaultTotals(def: FunctionDefinition, type: TypeDef, metrics: readonly ScreenMetric[] = []): string[] {
  const named = new Set([
    ...metrics.map((m) => m.sum ?? ''),
    ...def.matches.flatMap((m) => [
      ...(m.type === type.key ? [m.amount] : []),
      ...[m.commitment, m.fact].filter((side) => def.types.find((x) => x.key === m.type)?.fields.find((f) => f.key === side.field)?.ref === type.key).map((side) => side.amount),
    ]),
    ...def.norms.filter((n) => n.on === type.key && n.derive).map((n) => n.derive!),
  ]);
  const counted = type.fields.some((f) => f.type === 'quantity' || f.type === 'number');
  return type.fields.filter((f) => AMOUNTS.includes(f.type) && (named.has(f.key) ? f.type !== 'number' || metrics.some((m) => m.sum === f.key) : f.type === 'money' && !counted)).map((f) => f.key);
}

function fromType(def: FunctionDefinition, type: TypeDef, s?: ScreenDef): Screen {
  return {
    key: s?.key ?? `type:${type.key}`, label: s?.label || type.label || wordsOf(type.key), icon: s?.icon ?? null,
    group: typeGroup(type), type, view: null,
    layout: s?.layout === 'board' || s?.layout === 'calendar' ? s.layout : 'table',
    columns: s?.columns?.filter((c) => type.fields.some((f) => f.key === c)) ?? defaultColumns(type),
    groupBy: s?.group ?? null, date: s?.date ?? null,
    order: s?.order?.length ? s.order : defaultOrder(type), filter: s?.filter ?? [], metrics: s?.metrics ?? [],
    totals: s?.totals ?? defaultTotals(def, type, s?.metrics), labels: {},
  };
}

function fromView(def: FunctionDefinition, key: string, s?: ScreenDef): Screen | null {
  const view = def.views.find((v) => v.key === key);
  if (!view) return null;
  // The names its export writes the columns under, where nothing else names them.
  const exported = Object.fromEntries((view.export?.columns ?? []).filter((c) => c.name).map((c) => [c.column, c.name!]));
  // Stored, an object keeps no order: the export's is the one someone chose.
  const listed = (view.export?.columns ?? []).map((c) => c.column).filter((c) => c in view.columns);
  return {
    key: s?.key ?? `view:${key}`, label: s?.label || view.label || wordsOf(key), icon: s?.icon ?? null,
    group: 'reports', type: null, view: key, layout: 'table', columns: s?.columns ?? [...new Set([...listed, ...Object.keys(view.columns)])],
    groupBy: null, date: null, order: [], filter: [], metrics: [], totals: s?.totals ?? [], labels: { ...exported, ...(s?.labels ?? {}) },
  };
}

/** Pure. Every screen of a function: those its definition declares, in
 *  their order, then one for each type and view no declared screen shows,
 *  so nothing the function keeps is out of reach: the work first, then the
 *  matches (they are read from their two sides), then the master data. The
 *  lines an allocation works out stand under the record they split, not on
 *  a list of their own. */
export function screensOf(def: FunctionDefinition): Screen[] {
  const declared = def.screens.map((s) => {
    if (s.view !== undefined) return fromView(def, s.view, s);
    const type = def.types.find((x) => x.key === s.type);
    return type ? fromType(def, type, s) : null;
  }).filter((s): s is Screen => s !== null);
  const shown = new Set(declared.map((s) => (s.type ? `type:${s.type.key}` : `view:${s.view}`)));
  const lines = new Set(def.allocations.map((a) => a.to));
  const matched = new Set(def.matches.map((m) => m.type));
  const rest = def.types.filter((x) => !shown.has(`type:${x.key}`) && !lines.has(x.key));
  const place = (x: TypeDef) => (matched.has(x.key) ? 1 : typeGroup(x) === 'work' ? 0 : 2);
  return [
    ...declared,
    ...[0, 1, 2].flatMap((n) => rest.filter((x) => place(x) === n)).map((x) => fromType(def, x)),
    ...def.views.filter((v) => !shown.has(`view:${v.key}`)).map((v) => fromView(def, v.key)!),
  ];
}

/** Pure. The screen a record of the type is opened on. */
export function screenOfType(screens: readonly Screen[], typeKey: string | null): Screen | null {
  return screens.find((s) => s.type?.key === typeKey && s.layout === 'table' && !s.filter.length)
    ?? screens.find((s) => s.type?.key === typeKey) ?? null;
}

// ── Reading values ──────────────────────────────────────────────────────────

/** What the value texts need: the words for yes and no, the locale, a day
 *  as people read it, and the name of the record a reference points at. */
export interface ValueWords {
  locale: string;
  yes: string;
  no: string;
  day: (value: string) => string;
  time: (value: string) => string;
  ref?: (id: string) => string | null;
}

const decimals = (amount: string): number => (/\.(\d+)$/.exec(amount)?.[1].length ?? 0);
const isDecimal = (v: string): boolean => /^-?\d+(\.\d+)?$/.test(v);

/** Pure. A decimal string with its digits grouped. One too long for a
 *  number to hold exactly is shown as it is written. */
function formatNumber(amount: string, locale: string): string {
  if (!isDecimal(amount) || amount.replace(/\D/g, '').length > 15) return amount;
  const places = decimals(amount);
  return new Intl.NumberFormat(locale, { minimumFractionDigits: places, maximumFractionDigits: places }).format(Number(amount));
}

/** Pure. An amount with its currency as the locale writes it. */
function formatMoney(amount: string, currency: string, locale: string): string {
  if (!isDecimal(amount) || amount.replace(/\D/g, '').length > 15) return `${amount}\u00a0${currency}`;
  try {
    const usual = new Intl.NumberFormat(locale, { style: 'currency', currency });
    const places = Math.max(decimals(amount), usual.resolvedOptions().minimumFractionDigits ?? 0);
    return new Intl.NumberFormat(locale, {
      style: 'currency', currency, currencyDisplay: 'narrowSymbol', minimumFractionDigits: places, maximumFractionDigits: places,
      // Some locales write a full-width sign, which does not line up with the digits.
    }).format(Number(amount)).replace('￥', '¥');
  } catch {
    return `${formatNumber(amount, locale)}\u00a0${currency}`;
  }
}

/** Pure. An amount, with its currency or unit, as text. */
export function formatAmount(v: { amount: string; currency?: string; unit?: string }, locale: string): string {
  if (v.currency) return formatMoney(v.amount, v.currency, locale);
  // The unit stays on the number's line.
  return [formatNumber(v.amount, locale), v.unit].filter(Boolean).join('\u00a0');
}

const amountIn = (value: unknown): { amount: string; currency?: string; unit?: string } | null => {
  const o = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
  if (!o || (typeof o.amount !== 'string' && typeof o.amount !== 'number')) return null;
  return {
    amount: String(o.amount),
    ...(typeof o.currency === 'string' ? { currency: o.currency } : {}), ...(typeof o.unit === 'string' ? { unit: o.unit } : {}),
  };
};

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Pure. How a value reads, as text; '' when there is none. A view's values
 *  have no field and are read by their shape. */
export function valueText(field: Pick<FieldDef, 'type'> | undefined, value: unknown, w: ValueWords): string {
  if (value === null || value === undefined || value === '') return '';
  if (typeof value === 'boolean') return value ? w.yes : w.no;
  const amount = amountIn(value);
  if (amount) return formatAmount(amount, w.locale);
  if (Array.isArray(value)) return value.map((v) => valueText(undefined, v, w)).filter(Boolean).join(', ');
  if (typeof value === 'object') return JSON.stringify(value);
  const s = String(value);
  if (field?.type === 'ref') return w.ref?.(s) ?? '';
  if (field?.type === 'date' || (!field && DAY.test(s))) return w.day(s);
  if (field?.type === 'datetime') return w.time(s);
  if (field?.type === 'number' || (!field && typeof value === 'number')) return formatNumber(s, w.locale);
  return s;
}

/** Pure. Whether a field's values line up on the right. */
export const isNumeric = (field: Pick<FieldDef, 'type'> | undefined): boolean => !!field && AMOUNTS.includes(field.type);

/** Pure. The records now standing, found by any id in their line: a
 *  reference keeps the id of the record it was written against, which may
 *  since have been corrected. */
export function standingIndex<T extends AppRecord>(records: readonly T[]): (id: string) => T | null {
  const byId = new Map(records.map((r) => [r.id, r]));
  const memo = new Map<string, T | null>();
  const find = (id: string): T | null => {
    const hit = memo.get(id);
    if (hit !== undefined) return hit;
    const queue = [byId.get(id)];
    const seen = new Set<string>();
    let found: T | null = null;
    while (queue.length) {
      const r = queue.shift();
      if (!r || seen.has(r.id)) continue;
      seen.add(r.id);
      if (r.current) { found = r; break; }
      for (const next of r.restatedBy) queue.push(byId.get(next));
    }
    // A reference to a record that no longer stands still has a name to read.
    const out = found ?? byId.get(id) ?? null;
    memo.set(id, out);
    return out;
  };
  return find;
}

/** Pure. A record's name: its title field's value, followed through a
 *  reference; when that is empty, the first text or reference it holds, else
 *  the name of its type. */
export function recordName(def: FunctionDefinition, record: Pick<AppRecord, 'type' | 'fields'>, w: ValueWords): string {
  const type = def.types.find((x) => x.key === record.type);
  const title = type ? titleField(type) : undefined;
  const others = type?.fields.filter((f) => f !== title && (f.type === 'text' || f.type === 'ref') && f.format !== 'multiline') ?? [];
  for (const f of title ? [title, ...others] : others) {
    const text = valueText(f, record.fields[f.key], w);
    if (text) return text;
  }
  return type?.label || record.type || '';
}

/** Pure. The words with references read as the names of their records. A
 *  reference inside a name is not followed further than one step, so a
 *  ring of references ends. */
export function withRefs<T extends AppRecord>(def: FunctionDefinition, standing: (id: string) => T | null, w: Omit<ValueWords, 'ref'>): ValueWords {
  const flat: ValueWords = { ...w, ref: () => null };
  return { ...w, ref: (id) => { const r = standing(id); return r ? recordName(def, r, flat) : null; } };
}

// ── Listing ─────────────────────────────────────────────────────────────────

/** Pure. A stored value as a filter's values are written. */
const filterValue = (value: unknown): string => (value === null || value === undefined ? '' : typeof value === 'boolean' ? String(value) : String(value));

export function matchesFilters(record: Pick<AppRecord, 'fields'>, filters: readonly ScreenFilter[]): boolean {
  return filters.every((f) => f.is.includes(filterValue(record.fields[f.field])));
}

/** Pure. Whether every word of the query is somewhere in the record. */
export function matchesSearch(type: TypeDef, record: Pick<AppRecord, 'fields'>, query: string, w: ValueWords): boolean {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = type.fields.map((f) => valueText(f, record.fields[f.key], w)).join('\n').toLowerCase();
  return words.every((word) => hay.includes(word));
}

/** Pure. Two decimal strings by size, exactly. */
function compareDecimal(a: string, b: string): number {
  const places = Math.max(decimals(a), decimals(b));
  const x = scaled(a, places);
  const y = scaled(b, places);
  return x < y ? -1 : x > y ? 1 : 0;
}

function scaled(amount: string, places: number): bigint {
  const negative = amount.startsWith('-');
  const [whole, frac = ''] = amount.replace('-', '').split('.');
  const n = BigInt(whole + frac.padEnd(places, '0'));
  return negative ? -n : n;
}

function unscaled(n: bigint, places: number): string {
  const digits = (n < BigInt(0) ? -n : n).toString().padStart(places + 1, '0');
  const body = places ? `${digits.slice(0, -places)}.${digits.slice(-places)}` : digits;
  return n < BigInt(0) ? `-${body}` : body;
}

function compareValues(field: FieldDef, a: unknown, b: unknown, w: ValueWords): number {
  if (AMOUNTS.includes(field.type)) {
    const x = amountIn(a) ?? { amount: String(a) };
    const y = amountIn(b) ?? { amount: String(b) };
    const unit = (x.currency ?? x.unit ?? '').localeCompare(y.currency ?? y.unit ?? '');
    if (unit) return unit;
    return isDecimal(x.amount) && isDecimal(y.amount) ? compareDecimal(x.amount, y.amount) : 0;
  }
  // A choice orders as its options are listed: the company's own order.
  if (field.type === 'choice') return (field.options ?? []).indexOf(String(a)) - (field.options ?? []).indexOf(String(b));
  if (field.type === 'ref') return valueText(field, a, w).localeCompare(valueText(field, b, w), w.locale, { numeric: true });
  if (field.type === 'date' || field.type === 'datetime') return String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0;
  return String(a).localeCompare(String(b), w.locale, { numeric: true });
}

/** Pure. The records in order; one with no value comes last either way, and
 *  records equal on every key stay newest first. */
export function sortRecords<T extends AppRecord>(type: TypeDef, records: readonly T[], order: readonly ViewOrder[], w: ValueWords): T[] {
  const keys = order.map((o) => ({ field: type.fields.find((f) => f.key === o.column), desc: o.desc === true }))
    .filter((k): k is { field: FieldDef; desc: boolean } => !!k.field);
  const empty = (v: unknown) => v === null || v === undefined || v === '';
  return [...records].sort((a, b) => {
    for (const { field, desc } of keys) {
      const x = a.fields[field.key];
      const y = b.fields[field.key];
      if (empty(x) || empty(y)) { if (empty(x) !== empty(y)) return empty(x) ? 1 : -1; continue; }
      const c = compareValues(field, x, y, w);
      if (c) return desc ? -c : c;
    }
    return a.recordedAt < b.recordedAt ? 1 : a.recordedAt > b.recordedAt ? -1 : 0;
  });
}

/** Pure. The sum of a field over the records, exactly, one per currency or
 *  unit. */
export function sumField(field: FieldDef, records: readonly Pick<AppRecord, 'fields'>[]): AmountValue[] {
  const totals = new Map<string, { amount: string; currency?: string; unit?: string }>();
  for (const r of records) {
    const raw = r.fields[field.key];
    const v = amountIn(raw) ?? (field.type === 'number' && raw !== undefined && raw !== null ? { amount: String(raw) } : null);
    if (!v || !isDecimal(v.amount)) continue;
    const key = v.currency ?? v.unit ?? '';
    const so = totals.get(key);
    if (!so) { totals.set(key, v); continue; }
    const places = Math.max(decimals(so.amount), decimals(v.amount));
    totals.set(key, { ...so, amount: unscaled(scaled(so.amount, places) + scaled(v.amount, places), places) });
  }
  return [...totals.values()] as AmountValue[];
}

/** Pure. A figure over the records, as text: their count, or a field's sum. */
export function metricText(type: TypeDef, metric: ScreenMetric, records: readonly AppRecord[], locale: string): string {
  const rows = metric.filter?.length ? records.filter((r) => matchesFilters(r, metric.filter!)) : records;
  if (metric.sum === undefined) return formatNumber(String(rows.length), locale);
  const field = type.fields.find((f) => f.key === metric.sum);
  const sums = field ? sumField(field, rows) : [];
  return sums.length ? sums.map((s) => formatAmount(s, locale)).join(' + ') : '0';
}

/** Pure. A figure's name: its own, else what it adds up or counts. */
export function metricLabel(type: TypeDef, metric: ScreenMetric): string {
  return metric.label || (metric.sum ? type.fields.find((f) => f.key === metric.sum)?.label : undefined) || type.label || type.key;
}

/** Pure. A board's columns: a choice's options in their order, yes and no,
 *  or the records a reference points at; then the records with no value. */
export function boardColumns<T extends AppRecord>(field: FieldDef, records: readonly T[], w: ValueWords): { value: string | null; label: string; records: T[] }[] {
  const of = (v: string) => records.filter((r) => filterValue(r.fields[field.key]) === v);
  const values = field.type === 'choice' ? field.options ?? []
    : field.type === 'boolean' ? ['true', 'false']
      : [...new Set(records.map((r) => filterValue(r.fields[field.key])).filter(Boolean))];
  const label = (v: string) => (field.type === 'boolean' ? (v === 'true' ? w.yes : w.no) : field.type === 'ref' ? w.ref?.(v) || v : v);
  const known = new Set(values);
  const none = records.filter((r) => !known.has(filterValue(r.fields[field.key])));
  return [
    ...values.map((value) => ({ value, label: label(value), records: of(value) })),
    ...(none.length ? [{ value: null, label: '', records: none }] : []),
  ];
}

/** Pure. The fields a list can be narrowed by: choices, yes/no and references. */
export const filterableFields = (type: TypeDef): FieldDef[] => type.fields.filter((f) => ['choice', 'boolean', 'ref'].includes(f.type));

/** Pure. The records of other types that point at this one, one list per
 *  type and field: an account's deals, an invoice's payments. */
export function relatedLists<T extends AppRecord>(def: FunctionDefinition, record: Pick<AppRecord, 'id' | 'type'>, records: readonly T[], standing: (id: string) => T | null): { type: TypeDef; field: FieldDef; records: T[] }[] {
  return def.types.flatMap((type) => type.fields
    .filter((f) => f.type === 'ref' && f.ref === record.type)
    .map((field) => ({
      type, field,
      records: records.filter((r) => r.type === type.key && r.current && typeof r.fields[field.key] === 'string'
        && standing(r.fields[field.key] as string)?.id === record.id),
    })));
}

/** Pure. What the definition's matches read from the records on screen. */
export function lookupOf<T extends AppRecord>(records: readonly T[], standing: (id: string) => T | null): RecordLookup {
  return {
    record: (id) => { const r = standing(id); return r?.current && r.type ? { type: r.type, id: r.id, fields: r.fields, stage: r.stage } : null; },
    records: (type) => records.filter((r) => r.current && r.type === type).map((r) => ({ id: r.id, fields: r.fields, stage: r.stage })),
  };
}

// ── Writing ─────────────────────────────────────────────────────────────────

/** A field as a form holds it while it is being written. */
export interface FieldDraft { text: string; unit: string }

/** Pure. The fields a rule of the definition fills: shown, not asked for. */
export function derivedFields(def: FunctionDefinition, typeKey: string): Set<string> {
  return new Set(def.norms.filter((n) => n.on === typeKey && n.derive).map((n) => n.derive!));
}

/** Pure. The currency or unit a field's value is in when nobody says: its
 *  own, else the one its records are in most. */
export function usualUnit(field: FieldDef, records: readonly Pick<AppRecord, 'fields'>[], fallback = ''): string {
  if (field.type === 'money' && field.currency) return field.currency;
  if (field.type === 'quantity') return field.unit ?? field.units?.[0] ?? '';
  const counts = new Map<string, number>();
  for (const r of records) {
    const c = amountIn(r.fields[field.key])?.currency;
    if (c) counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? fallback;
}

/** Pure. A stored value as its form field starts. */
export function draftOf(field: FieldDef, value: unknown, unit: string): FieldDraft {
  const amount = amountIn(value);
  if (amount) return { text: amount.amount, unit: amount.currency ?? amount.unit ?? unit };
  if (value === null || value === undefined) return { text: '', unit };
  // A stored instant, as the form's local day and time.
  if (field.type === 'datetime' && typeof value === 'string') {
    const d = new Date(value);
    if (!Number.isNaN(d.getTime())) {
      const two = (n: number) => String(n).padStart(2, '0');
      return { text: `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`, unit };
    }
  }
  return { text: String(value), unit };
}

/** Pure. A number as people type one (`1,200`, `１２００`), as a decimal
 *  string; null when it is not a number. */
function typedAmount(text: string): string | null {
  const plain = text.normalize('NFKC').replace(/[,\s'’_]/g, '').replace(/^[+]/, '').replace(/^−/, '-');
  if (!/^-?(\d+(\.\d*)?|\.\d+)$/.test(plain)) return null;
  const [whole, frac] = plain.replace('-', '').split('.');
  const body = `${(whole || '0').replace(/^0+(?=\d)/, '')}${frac ? `.${frac}` : ''}`;
  return plain.startsWith('-') && /[1-9]/.test(body) ? `-${body}` : body;
}

/** Pure. A day as people type one (`2026/12/3`, `20261203`, full-width
 *  digits, `2026年12月3日`), year first, as yyyy-MM-dd; null when it names no
 *  day of the calendar. */
export function typedDay(text: string): string | null {
  const plain = text.normalize('NFKC').trim();
  const m = /^(\d{4})[-/.年\s]\s*(\d{1,2})[-/.月\s]\s*(\d{1,2})日?$/.exec(plain) ?? /^(\d{4})(\d{2})(\d{2})$/.exec(plain);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const at = new Date(Date.UTC(y, mo - 1, d));
  if (at.getUTCFullYear() !== y || at.getUTCMonth() !== mo - 1 || at.getUTCDate() !== d) return null;
  return `${m[1]}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** Pure. A form's field as the ledger holds it, or why it cannot be (a
 *  message the page translates). Nothing written is no value. */
function valueOfDraft(field: FieldDef, draft: FieldDraft): { value: unknown } | { problem: string } {
  const text = field.type === 'text' ? draft.text : draft.text.trim();
  if (!text.trim()) return { value: undefined };
  switch (field.type) {
    case 'money': {
      const amount = typedAmount(text);
      if (amount === null) return { problem: 'Enter an amount in numbers.' };
      const currency = draft.unit.trim().toUpperCase();
      if (!/^[A-Z]{3}$/.test(currency)) return { problem: 'Enter a three-letter currency, such as USD.' };
      return { value: { amount, currency } };
    }
    case 'quantity': {
      const amount = typedAmount(text);
      if (amount === null) return { problem: 'Enter a quantity in numbers.' };
      return { value: { amount, unit: draft.unit } };
    }
    case 'number': {
      const amount = typedAmount(text);
      return amount === null ? { problem: 'Enter a number.' } : { value: amount };
    }
    case 'boolean': return { value: text === 'true' };
    case 'date': {
      const day = typedDay(text);
      return day ? { value: day } : { problem: 'Enter a day that exists, year first, such as 2026-12-31.' };
    }
    case 'datetime': {
      const [typed, time = ''] = text.split('T');
      const day = typedDay(typed);
      if (!day) return { problem: 'Enter a day that exists, year first, such as 2026-12-31.' };
      if (!/^\d{2}:\d{2}$/.test(time)) return { problem: 'Enter the time too.' };
      return { value: new Date(`${day}T${time}`).toISOString() };
    }
    case 'text':
      if (field.format === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text.trim())) return { problem: 'Enter the whole mail address, such as name@example.com.' };
      return { value: text.trim() };
    default: return { value: text };
  }
}

/** Pure. A whole form as the ledger takes it: the fields with a value, and
 *  what is wrong by field. The record's name cannot be left empty. */
export function readForm(type: TypeDef, drafts: Readonly<Record<string, FieldDraft>>, skip: ReadonlySet<string>): { fields: Record<string, unknown>; problems: Record<string, string> } {
  const fields: Record<string, unknown> = {};
  const problems: Record<string, string> = {};
  const title = titleField(type);
  for (const f of type.fields) {
    if (skip.has(f.key)) continue;
    const read = valueOfDraft(f, drafts[f.key] ?? { text: '', unit: '' });
    if ('problem' in read) { problems[f.key] = read.problem; continue; }
    if (read.value !== undefined) fields[f.key] = read.value;
    else if (f.key === title?.key) problems[f.key] = 'Fill this in: the record is listed by it.';
  }
  return { fields, problems };
}

/** Pure. What an edit changes: the fields that differ, null for one that
 *  was cleared. */
export function changedFields(type: TypeDef, before: Readonly<Record<string, unknown>>, after: Readonly<Record<string, unknown>>, skip: ReadonlySet<string>): Record<string, unknown> {
  const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  const sorted = (v: unknown) => (amountIn(v) ?? v);
  return Object.fromEntries(type.fields.filter((f) => !skip.has(f.key))
    .filter((f) => !same(sorted(before[f.key]), sorted(after[f.key])))
    .map((f) => [f.key, after[f.key] ?? null]));
}

/** Pure. A list as a CSV file people open in a spreadsheet: amounts and
 *  their currencies in columns of their own. */
export function recordsCsv(type: TypeDef, columns: readonly string[], records: readonly AppRecord[], w: ValueWords): string {
  const fields = columns.map((c) => type.fields.find((f) => f.key === c)).filter((f): f is FieldDef => !!f);
  const cell = (s: string) => {
    // A cell a spreadsheet would run as a formula is kept as text.
    const safe = /^[=+@\t\r]/.test(s) || (/^-/.test(s) && !isDecimal(s)) ? `'${s}` : s;
    return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const head = fields.flatMap((f) => [f.label || f.key, ...(f.type === 'money' || f.type === 'quantity' ? [f.type === 'money' ? 'currency' : 'unit'] : [])]);
  const rows = records.map((r) => fields.flatMap((f) => {
    const v = r.fields[f.key];
    if (f.type === 'money' || f.type === 'quantity') { const a = amountIn(v); return [a?.amount ?? '', a?.currency ?? a?.unit ?? '']; }
    if (f.type === 'date' || f.type === 'datetime' || f.type === 'number') return [v === undefined || v === null ? '' : String(v)];
    return [valueText(f, v, w)];
  }));
  return `${[head, ...rows].map((row) => row.map(cell).join(',')).join('\r\n')}\r\n`;
}
