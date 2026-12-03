'use client';

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Button } from '@/ui/button';
import { Input } from '@/ui/input';
import { Select } from '@/ui/select';
import { Textarea } from '@/ui/textarea';
import { Calendar as CalendarGlyph } from '@/ui/icons';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { ConfirmDialog } from '@/Function/shared/ConfirmDialog';
import { DatePopover } from '@/Function/shared/date';
import { toDateOnlyString } from '@/Function/shared/dateUtils';
import { isSubmitChord } from '@/Function/shared/keyboard';
import { PAGE_FRAME } from '@/Function/shared/PageHead';
import type { FieldDef, TypeDef } from '@/Function/sustainment/definition';
import { changedFields, derivedFields, draftOf, readForm, titleField, typedDay, usualUnit, type FieldDraft } from '@/Function/sustainment/screens';
import { approvalProgress, refusalKey, whoLine } from '../FunctionRecords';
import { PickField } from './PickField';
import { confirmsItself, type AppView, type FunctionApp } from './useFunctionApp';

// A record written by a person: a new one of a type, or a correction of one
// that stands. It is a page of its own, not a dialog: people look things up
// while they write. The fields are the type's, each asked for the way its
// kind of value is written; what a rule of the definition fills is not asked
// for. Nothing is refused as it is typed: what is wrong is said beside its
// field when the form is sent. The ledger checks it as it checks everything
// (rules, references, matches) and keeps who wrote it.

/** What an unfilled currency starts as, where nothing says. */
const LOCALE_CURRENCY: Record<string, string> = { 'ja-JP': 'JPY', 'ko-KR': 'KRW', 'fr-FR': 'EUR', 'es-ES': 'EUR', 'en-US': 'USD' };

/** Choices up to this many are all in view; more are a list to pick from. */
const RADIO_UP_TO = 5;

/** What is being written, kept while the person looks at another page. */
interface Kept { drafts: Record<string, FieldDraft>; note: string }
const kept = new Map<string, Kept>();

/** A field's own size on a phone: big enough to press, and to type in without the page zooming. */
const FIELD_SIZE = 'max-md:h-11 max-md:text-[16px]';

export function RecordForm({ app, type, record, preset, onClose, onSaved }: {
  app: FunctionApp;
  type: TypeDef;
  /** The record to correct; a new one when absent. */
  record?: AppView;
  /** Values a new one starts with (the account a deal was added from). */
  preset?: Record<string, unknown>;
  onClose: () => void;
  /** The record as it now stands, where it is known. */
  onSaved: (id: string | null) => void;
}) {
  const { t } = useI18n();
  const base = useId();
  const form = useRef<HTMLFormElement>(null);
  const derived = derivedFields(app.def, type.key);
  const asked = type.fields.filter((f) => !derived.has(f.key));
  const filled = type.fields.filter((f) => derived.has(f.key));
  const ofType = app.records.filter((r) => r.type === type.key);
  const [start] = useState<Record<string, FieldDraft>>(() => Object.fromEntries(asked.map((f) => [
    f.key, draftOf(f, record ? record.fields[f.key] : preset?.[f.key], usualUnit(f, ofType, LOCALE_CURRENCY[app.words.locale] ?? 'USD')),
  ])));
  const keptKey = `${app.fn.id}:${record?.id ?? `new:${type.key}`}`;
  const [drafts, setDrafts] = useState<Record<string, FieldDraft>>(() => ({ ...start, ...(kept.get(keptKey)?.drafts ?? {}) }));
  const [note, setNote] = useState(() => kept.get(keptKey)?.note ?? '');
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const title = titleField(type);
  const label = type.label || type.key;
  const direct = confirmsItself(app.def, type.key);
  const saving = app.ledger.writing;
  // Who the record goes to next, said before it is sent.
  const route = direct ? null : approvalProgress(app.def, { type: type.key, steps: [], stage: 'claim' });
  const first = route?.lines.find((l) => l.n === route.next);
  const dirty = note.trim() !== '' || asked.some((f) => JSON.stringify(drafts[f.key]) !== JSON.stringify(start[f.key]));

  useEffect(() => {
    if (dirty) kept.set(keptKey, { drafts, note }); else kept.delete(keptKey);
  }, [dirty, drafts, note, keptKey]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const set = (key: string, patch: Partial<FieldDraft>) => {
    setDrafts((d) => ({ ...d, [key]: { ...d[key], ...patch } }));
    setProblems((p) => { if (!(key in p)) return p; const { [key]: _gone, ...rest } = p; void _gone; return rest; });
  };
  const leave = () => { kept.delete(keptKey); onClose(); };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;
    const read = readForm(type, drafts, derived);
    setProblems(read.problems);
    setFailure(null);
    const bad = asked.find((f) => read.problems[f.key]);
    if (bad) { document.getElementById(`${base}-${bad.key}`)?.focus(); return; }
    const fields = record ? changedFields(type, record.fields, read.fields, derived) : read.fields;
    if (record && Object.keys(fields).length === 0) { leave(); return; }
    try {
      const done = await app.ledger.write({ ...(record ? { id: record.id } : {}), typeKey: type.key, fields, note, confirm: direct });
      kept.delete(keptKey);
      onSaved(done.id);
    } catch (err) {
      const key = refusalKey(err);
      setFailure(key !== "Couldn't save" ? t(key) : err instanceof Error ? t(err.message) : t("Couldn't save"));
    }
  };

  const wrong = asked.filter((f) => problems[f.key]).length;
  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
      <form ref={form} onSubmit={(e) => void submit(e)} noValidate autoComplete="off" className={PAGE_FRAME}
        onKeyDown={(e) => { if (isSubmitChord(e)) { e.preventDefault(); form.current?.requestSubmit(); } }}>
        <div className="max-w-[720px]">
        <h1 className="text-balance text-2xl font-semibold leading-tight tracking-[-0.012em] text-foreground">{record ? t('Edit {type}', { type: label }) : t('New {type}', { type: label })}</h1>
        {first && <p className="mt-2 text-[13px] text-muted-foreground">{t('Goes to “{step}” to be confirmed: {who}.', { step: first.label || t('Step {n}', { n: String(first.n) }), who: whoLine(first, t) })}</p>}
        <div aria-live="polite">
          {wrong > 0 && <p className="mt-3 text-[13px] text-[var(--status-danger-text)]">{t('{count} fields to fix before saving.', { count: String(wrong) })}</p>}
        </div>
        <div className="mt-6 grid grid-cols-1 gap-x-6 md:grid-cols-2">
          {asked.map((f, i) => (
            <FieldRow key={f.key} app={app} field={f} id={`${base}-${f.key}`} draft={drafts[f.key]} problem={problems[f.key]}
              required={f.key === title?.key} first={i === 0} wide={f.format === 'multiline' || (f.key === title?.key && f.type === 'text')} onChange={(patch) => set(f.key, patch)} />
          ))}
          {record && (
            <div className="md:col-span-2">
              <label htmlFor={`${base}-note`} className="mb-1.5 block text-[13px] font-medium text-foreground">{t('Why it changes (kept with the record)')}</label>
              <Textarea id={`${base}-note`} name="note" rows={2} value={note} className="max-md:text-[16px]" onChange={(e) => setNote(e.target.value)} />
            </div>
          )}
        </div>
        {filled.length > 0 && (
          <p className="mt-5 text-[13px] text-muted-foreground">
            {t('Worked out by the rules when saved: {fields}', { fields: filled.map((f) => f.label || f.key).join(', ') })}
          </p>
        )}
        {failure && <p role="alert" className="mt-5 whitespace-pre-wrap text-[13px] text-[var(--status-danger-text)]">{failure}</p>}
        <div className="mt-7 flex gap-2 max-md:flex-col">
          <Button type="submit" variant="primary" size="md" disabled={saving} aria-busy={saving} className="max-md:h-11">
            {saving ? t('Saving…') : direct ? (record ? t('Save changes') : t('Create {type}', { type: label })) : t('Send to be confirmed')}
          </Button>
          <Button type="button" variant="ghost" size="md" disabled={saving} className="max-md:h-11" onClick={() => (dirty ? setLeaving(true) : leave())}>{t('Cancel')}</Button>
        </div>
        </div>
      </form>
      <ConfirmDialog open={leaving} title={t('Discard what you wrote?')} description={t('It has not been saved.')} confirmLabel={t('Discard')}
        onCancel={() => setLeaving(false)} onConfirm={leave} />
    </div>
  );
}

/** One field: its name, what to write, the control, and what is wrong with it. */
function FieldRow({ app, field, id, draft, problem, required, first, wide, onChange }: {
  app: FunctionApp;
  field: FieldDef;
  id: string;
  draft: FieldDraft;
  problem?: string;
  required: boolean;
  /** The form's first field: focused where a keyboard is at hand. */
  first: boolean;
  wide: boolean;
  onChange: (patch: Partial<FieldDraft>) => void;
}) {
  const { t } = useI18n();
  const label = field.label || field.key;
  const group = (field.type === 'choice' && (field.options ?? []).length <= RADIO_UP_TO) || field.type === 'boolean';
  const help = field.help ?? (field.type === 'date' || field.type === 'datetime' ? t('Year first, such as {example}', { example: toDateOnlyString(new Date()) }) : null);
  const describedBy = [help ? `${id}-help` : null, problem ? `${id}-problem` : null].filter(Boolean).join(' ') || undefined;
  const name = (
    <>
      {label}
      {required && <span className="ml-1.5 text-[12px] font-normal text-[var(--status-danger-text)]">{t('Required')}</span>}
    </>
  );
  useEffect(() => {
    // A phone's keyboard would cover the form before it is read.
    if (first && window.matchMedia('(pointer: fine)').matches) document.getElementById(id)?.focus();
  }, [first, id]);
  return (
    // Three rows shared with the field beside it — its name, the control, what
    // is wrong — so two controls stand on one line whatever is above them.
    <div className={`row-span-3 grid min-w-0 grid-rows-subgrid pb-5 ${wide || (group && (field.options ?? []).length > 3) ? 'md:col-span-2' : ''}`}
      {...(group ? { role: 'group', 'aria-labelledby': `${id}-name`, 'aria-describedby': describedBy } : {})}>
      <div className="self-end pb-1.5">
        {group ? <span id={`${id}-name`} className="block text-[13px] font-medium text-foreground">{name}</span>
          : <label htmlFor={id} className="block text-[13px] font-medium text-foreground">{name}</label>}
        {help && <p id={`${id}-help`} className="text-[12px] text-muted-foreground">{help}</p>}
      </div>
      <FieldInput app={app} field={field} id={id} draft={draft} required={required} invalid={!!problem} describedBy={describedBy} onChange={onChange} />
      <div>{problem && <p id={`${id}-problem`} className="mt-1.5 text-[12px] text-[var(--status-danger-text)]">{t(problem)}</p>}</div>
    </div>
  );
}

function FieldInput({ app, field, id, draft, required, invalid, describedBy, onChange }: {
  app: FunctionApp;
  field: FieldDef;
  id: string;
  draft: FieldDraft;
  required: boolean;
  invalid: boolean;
  describedBy?: string;
  onChange: (patch: Partial<FieldDraft>) => void;
}) {
  const { t } = useI18n();
  const label = field.label || field.key;
  const common = { id, name: field.key, autoComplete: 'off', required, 'aria-invalid': invalid || undefined, 'aria-describedby': describedBy } as const;
  const number = (
    <Input {...common} inputMode="decimal" value={draft.text} className={`text-right tabular-nums ${FIELD_SIZE}`} onChange={(e) => onChange({ text: e.target.value })} />
  );
  switch (field.type) {
    case 'choice':
      return (field.options ?? []).length <= RADIO_UP_TO
        ? <Radios id={id} name={id} value={draft.text} options={(field.options ?? []).map((o) => ({ value: o, label: o }))} onChange={(text) => onChange({ text })} />
        : <PickField id={id} value={draft.text} options={(field.options ?? []).map((o) => ({ value: o, label: o }))} label={label} invalid={invalid} describedBy={describedBy}
            placeholder={t('Choose')} className={`w-full ${FIELD_SIZE}`} onChange={(text) => onChange({ text })} />;
    case 'boolean':
      return <Radios id={id} name={id} value={draft.text} options={[{ value: 'true', label: t('Yes') }, { value: 'false', label: t('No') }]} onChange={(text) => onChange({ text })} />;
    case 'ref':
      return (
        <PickField id={id} value={draft.text} label={label} invalid={invalid} describedBy={describedBy} placeholder={t('Choose')} className={`w-full ${FIELD_SIZE}`}
          options={app.records.filter((r) => r.type === field.ref).map((r) => ({ value: r.id, label: app.nameOf(r) }))
            .sort((a, b) => a.label.localeCompare(b.label, app.words.locale, { numeric: true }))}
          onChange={(text) => onChange({ text })} />
      );
    case 'date':
      return <DayInput {...common} label={label} value={draft.text} onChange={(text) => onChange({ text })} />;
    case 'datetime': {
      const [day = '', time = ''] = draft.text.split('T');
      const put = (d: string, h: string) => onChange({ text: d || h ? `${d}T${h}` : '' });
      return (
        <div className="flex gap-2">
          <DayInput {...common} label={label} value={day} onChange={(next) => put(next, time)} />
          <Input type="time" value={time} name={`${field.key}_time`} aria-label={t('Time of {field}', { field: label })} className={`w-[120px] shrink-0 ${FIELD_SIZE}`}
            onChange={(e) => put(day, e.target.value)} />
        </div>
      );
    }
    case 'money':
      return (
        <div className="flex items-center gap-2">
          {number}
          {field.currency
            ? <span className="shrink-0 text-[13px] text-muted-foreground">{field.currency}</span>
            : <Input value={draft.unit} maxLength={3} spellCheck={false} autoComplete="off" aria-label={t('Currency of {field}', { field: label })} className={`w-[68px] shrink-0 ${FIELD_SIZE}`}
                onChange={(e) => onChange({ unit: e.target.value.toUpperCase() })} />}
        </div>
      );
    case 'quantity':
      return (
        <div className="flex items-center gap-2">
          {number}
          {field.unit || (field.units ?? []).length < 2
            ? <span className="shrink-0 text-[13px] text-muted-foreground">{field.unit ?? field.units?.[0]}</span>
            : (
              <Select value={draft.unit} aria-label={t('Unit of {field}', { field: label })} className="w-24 shrink-0" onChange={(e) => onChange({ unit: e.target.value })}>
                {(field.units ?? []).map((u) => <option key={u} value={u}>{u}</option>)}
              </Select>
            )}
        </div>
      );
    case 'number':
      return number;
    default:
      return field.format === 'multiline'
        ? <Textarea {...common} rows={5} value={draft.text} className="max-md:text-[16px]" onChange={(e) => onChange({ text: e.target.value })} />
        : <Input {...common} value={draft.text} className={FIELD_SIZE} onChange={(e) => onChange({ text: e.target.value })}
            type={field.format === 'email' ? 'email' : field.format === 'phone' ? 'tel' : field.format === 'url' ? 'url' : 'text'}
            spellCheck={field.format ? false : undefined} />;
  }
}

/** A few choices, all in view. */
function Radios({ id, name, value, options, onChange }: {
  /** The first one's, so the form can put the focus here. */
  id: string;
  name: string;
  value: string;
  options: readonly { value: string; label: string }[];
  onChange: (value: string) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap items-center gap-x-1 gap-y-1">
      {options.map((o, i) => (
        <label key={o.value} className={`flex h-8 cursor-pointer items-center gap-2 rounded-md border px-2.5 text-[13px] transition-colors max-md:h-11 max-md:text-[16px] ${value === o.value
          ? 'border-[var(--accent-default)] bg-[var(--accent-subtle)] text-foreground' : 'border-[var(--border-default)] text-foreground hover:border-[var(--border-strong)]'}`}>
          <input id={i === 0 ? id : undefined} type="radio" name={name} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)} className="size-4 accent-[var(--accent-default)]" />
          {o.label}
        </label>
      ))}
      {value && <Button type="button" variant="ghost" size="sm" className="text-muted-foreground max-md:h-11" onClick={() => onChange('')}>{t('Clear')}</Button>}
    </div>
  );
}

/** A day, typed or picked. What is typed is put in one form as the field is left. */
function DayInput({ label, value, onChange, ...props }: { label: string; value: string; onChange: (text: string) => void } & Omit<React.ComponentProps<'input'>, 'value' | 'onChange'>) {
  const { t } = useI18n();
  return (
    <div className="flex min-w-0 flex-1 items-center gap-1">
      <Input {...props} inputMode="numeric" value={value} className={`tabular-nums ${FIELD_SIZE}`} onChange={(e) => onChange(e.target.value)}
        onBlur={() => { const day = typedDay(value); if (day && day !== value) onChange(day); }} />
      <DatePopover value={typedDay(value)} onChange={(next) => onChange(next ?? '')} align="end">
        <Button type="button" variant="secondary" size="icon-md" aria-label={t('Pick {field} from a calendar', { field: label })} className="shrink-0 max-md:size-11"><CalendarGlyph size={16} /></Button>
      </DatePopover>
    </div>
  );
}
