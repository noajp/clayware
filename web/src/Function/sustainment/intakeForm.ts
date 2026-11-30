// An intake as the console's editor holds it while a person changes it, and
// back. Pure. Everything is text in the form; turning it back into an
// IntakeDef only trims and leaves out what is empty, so what is wrong with
// it stays for the definition's check (definitionErrors) to say, the same
// check the tools and publishing use.

import type { FieldDef, FunctionDefinition, IntakeDef, IntakeTrigger } from './definition';

export type IntakeStart = 'none' | 'mail' | 'webhook' | 'schedule';

export interface IntakeForm {
  key: string;
  label: string;
  /** rows or file; anything else is a stored value the form shows with no
   *  choice ticked, kept until the person picks one. */
  reads: string;
  type: string;
  /** Field key → the column, or what the document calls the item. */
  columns: Record<string, string>;
  /** The fields that tell rows apart; none chosen means every field it reads. */
  rowKey: string[];
  occurred: string;
  currency: string;
  decimal: string;
  dateFormat: string;
  /** One of IntakeStart, or a stored kind the vessel does not know, shown
   *  with no choice ticked and kept until the person picks one. */
  start: string;
  from: string;
  subject: string;
  attachment: string;
  every: string;
  cron: string;
  timezone: string;
  url: string;
}

const STARTS: readonly string[] = ['mail', 'webhook', 'schedule'];

/** The form for an intake, or for a new one reading into `type`. */
export function intakeToForm(intake: IntakeDef | null, type = ''): IntakeForm {
  const t: IntakeTrigger | undefined = intake?.trigger;
  return {
    key: intake?.key ?? '',
    label: intake?.label ?? '',
    reads: intake?.reads ?? 'rows',
    type: intake?.type ?? type,
    columns: { ...(intake?.columns ?? {}) },
    rowKey: [...(intake?.row_key ?? [])],
    occurred: intake?.occurred ?? '',
    currency: intake?.currency ?? '',
    decimal: intake?.decimal ?? '',
    dateFormat: intake?.date_format ?? '',
    start: t ? t.on : 'none',
    from: t?.from ?? '',
    subject: t?.subject ?? '',
    attachment: t?.attachment ?? '',
    every: t?.every === undefined ? '' : String(t.every),
    cron: t?.cron ?? '',
    timezone: t?.timezone ?? '',
    url: t?.url ?? '',
  };
}

const given = (value: string): string | undefined => value.trim() || undefined;

/** Minutes as written: a number, or 0 (which the check reports) when it is not one. */
function minutes(value: string): number | undefined {
  const v = value.trim();
  if (!v) return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function triggerOf(form: IntakeForm, base: IntakeDef | null): IntakeTrigger | undefined {
  if (form.start === 'none') return undefined;
  if (!STARTS.includes(form.start)) return base?.trigger;
  const drop = <T extends object>(obj: T): T => Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as T;
  if (form.start === 'mail') {
    return drop({ on: 'mail', from: given(form.from), subject: given(form.subject), attachment: given(form.attachment), every: minutes(form.every) });
  }
  if (form.start === 'schedule') return drop({ on: 'schedule', cron: given(form.cron), timezone: given(form.timezone), url: given(form.url) });
  return { on: 'webhook' };
}

const TRIGGER_KEYS = ['start', 'from', 'subject', 'attachment', 'every', 'cron', 'timezone', 'url'] as const;

/** The intake the form says, written over the one it was read from
 *  (`base`, null for a new one). The form shows the fields of its type
 *  (`fields`): a field left empty is not read. Whatever the person did not
 *  change is kept exactly as it was, including what the form cannot show
 *  (a column of a field the type no longer has, a mode or trigger the
 *  vessel does not know, an empty row_key), so saving never quietly
 *  rewrites the intake and the check still reports what is wrong. */
export function formToIntake(form: IntakeForm, fields: readonly Pick<FieldDef, 'key'>[], base: IntakeDef | null = null): IntakeDef {
  const was = base ? intakeToForm(base) : null;
  const same = (key: keyof IntakeForm) => was !== null && JSON.stringify(form[key]) === JSON.stringify(was[key]);
  const shown = new Set(fields.map((f) => f.key));
  const sameType = base !== null && form.type === base.type;
  const columns: Record<string, string> = {};
  for (const [field, column] of Object.entries(sameType ? base!.columns : {})) {
    // A column the form does not show stays; one it shows stays as written while untouched.
    if (!shown.has(field) || (form.columns[field] ?? '') === column) columns[field] = column;
  }
  for (const f of fields) {
    if (sameType && f.key in base!.columns && (form.columns[f.key] ?? '') === base!.columns[f.key]) continue;
    const column = form.columns[f.key]?.trim();
    if (column) columns[f.key] = column;
    else delete columns[f.key];
  }
  let rowKey: string[] | undefined;
  if (form.reads !== 'file') {
    // A field whose column was just emptied no longer tells rows apart;
    // otherwise untouched ticks keep row_key exactly as it was.
    const cleared = form.rowKey.filter((k) => shown.has(k) && sameType && k in base!.columns && !(k in columns));
    if (!cleared.length && same('rowKey') && sameType) rowKey = base!.row_key;
    else {
      const kept = form.rowKey.filter((k) => !cleared.includes(k) && (!shown.has(k) || k in columns));
      rowKey = kept.length ? kept : undefined;
    }
  } else if (same('reads') && same('rowKey')) {
    rowKey = base!.row_key;
  }
  const keep = <T>(key: keyof IntakeForm, from: T, fresh: T): T => (same(key) ? from : fresh);
  const intake: IntakeDef = {
    key: form.key.trim(),
    label: keep('label', base?.label, given(form.label)),
    // Rows is what an intake reads when it does not say.
    reads: keep('reads', base?.reads, form.reads === 'file' ? 'file' : form.reads === 'rows' ? undefined : form.reads),
    type: form.type,
    columns,
    row_key: rowKey,
    occurred: keep('occurred', base?.occurred, given(form.occurred)),
    currency: keep('currency', base?.currency, given(form.currency)?.toUpperCase()),
    decimal: keep('decimal', base?.decimal, given(form.decimal)),
    date_format: keep('dateFormat', base?.date_format, given(form.dateFormat)),
    trigger: TRIGGER_KEYS.every(same) ? base?.trigger : triggerOf(form, base),
  };
  return Object.fromEntries(Object.entries(intake).filter(([, v]) => v !== undefined)) as unknown as IntakeDef;
}

/** The definition with the intake written: in the place of `replacing`
 *  (its key as it was read), or added at the end when that is null. */
export function withIntake(def: FunctionDefinition, replacing: string | null, intake: IntakeDef): FunctionDefinition {
  const at = replacing === null ? -1 : def.intakes.findIndex((i) => i.key === replacing);
  const intakes = at < 0 ? [...def.intakes, intake] : def.intakes.map((i, n) => (n === at ? intake : i));
  return { ...def, intakes };
}

/** The definition without the intake (the first with the key, as the
 *  editor opens the first). */
export function withoutIntake(def: FunctionDefinition, key: string): FunctionDefinition {
  const at = def.intakes.findIndex((i) => i.key === key);
  return at < 0 ? def : { ...def, intakes: def.intakes.filter((_, n) => n !== at) };
}

/** The same intake, whatever order its keys were stored in (jsonb sorts
 *  them). */
export function sameIntake(a: IntakeDef | null | undefined, b: IntakeDef | null | undefined): boolean {
  const canonical = (v: unknown): unknown => (Array.isArray(v) ? v.map(canonical)
    : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canonical((v as Record<string, unknown>)[k])])) : v);
  return JSON.stringify(canonical(a ?? null)) === JSON.stringify(canonical(b ?? null));
}
