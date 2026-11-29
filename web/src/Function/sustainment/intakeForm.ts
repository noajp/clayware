// An intake as the console's editor holds it while a person changes it, and
// back. Pure. Everything is text in the form; turning it back into an
// IntakeDef only trims and leaves out what is empty, so what is wrong with
// it stays for the definition's check (definitionErrors) to say, the same
// check the tools and publishing use.

import type { FieldDef, FunctionDefinition, IntakeDef, IntakeTrigger } from './definition';

export type IntakeReads = 'rows' | 'file';
export type IntakeStart = 'none' | 'mail' | 'webhook' | 'schedule';

export interface IntakeForm {
  key: string;
  label: string;
  reads: IntakeReads;
  type: string;
  /** Field key → the column, or what the document calls the item. */
  columns: Record<string, string>;
  /** The fields that tell rows apart; none chosen means every field it reads. */
  rowKey: string[];
  occurred: string;
  currency: string;
  decimal: string;
  dateFormat: string;
  start: IntakeStart;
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
    reads: intake?.reads === 'file' ? 'file' : 'rows',
    type: intake?.type ?? type,
    columns: { ...(intake?.columns ?? {}) },
    rowKey: [...(intake?.row_key ?? [])],
    occurred: intake?.occurred ?? '',
    currency: intake?.currency ?? '',
    decimal: intake?.decimal ?? '',
    dateFormat: intake?.date_format ?? '',
    // A trigger of a kind the vessel does not know (written by hand) reads
    // as none here, and saving the form leaves it out: it never ran.
    start: t && STARTS.includes(t.on) ? t.on as IntakeStart : 'none',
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

function triggerOf(form: IntakeForm): IntakeTrigger | undefined {
  if (form.start === 'none') return undefined;
  const drop = <T extends object>(obj: T): T => Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as T;
  if (form.start === 'mail') {
    return drop({ on: 'mail', from: given(form.from), subject: given(form.subject), attachment: given(form.attachment), every: minutes(form.every) });
  }
  if (form.start === 'schedule') return drop({ on: 'schedule', cron: given(form.cron), timezone: given(form.timezone), url: given(form.url) });
  return { on: 'webhook' };
}

/** The intake the form says, reading the fields of its type (`fields`):
 *  a field left empty is not read, and a column of a field the type does
 *  not have (the type was changed) is left out. */
export function formToIntake(form: IntakeForm, fields: readonly Pick<FieldDef, 'key'>[]): IntakeDef {
  const columns: Record<string, string> = {};
  for (const f of fields) {
    const column = form.columns[f.key]?.trim();
    if (column) columns[f.key] = column;
  }
  const rowKey = form.reads === 'rows' ? form.rowKey.filter((k) => k in columns) : [];
  const intake: IntakeDef = {
    key: form.key.trim(),
    label: given(form.label),
    // Rows is what an intake reads when it does not say.
    reads: form.reads === 'file' ? 'file' : undefined,
    type: form.type,
    columns,
    row_key: rowKey.length ? rowKey : undefined,
    occurred: given(form.occurred),
    currency: given(form.currency)?.toUpperCase(),
    decimal: given(form.decimal),
    date_format: given(form.dateFormat),
    trigger: triggerOf(form),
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

/** The definition without the intake. */
export function withoutIntake(def: FunctionDefinition, key: string): FunctionDefinition {
  return { ...def, intakes: def.intakes.filter((i) => i.key !== key) };
}
