'use client';

import { useId, useRef, useState, type FormEvent } from 'react';
import { Button } from '@/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/ui/dialog';
import { Input } from '@/ui/input';
import { Textarea } from '@/ui/textarea';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { DateField } from '@/Function/shared/date';
import { isSubmitChord } from '@/Function/shared/keyboard';
import type { FieldDef, TypeDef } from '@/Function/sustainment/definition';
import { changedFields, derivedFields, draftOf, readForm, titleField, usualUnit, type FieldDraft } from '@/Function/sustainment/screens';
import { approvalProgress, refusalKey, whoLine } from '../FunctionRecords';
import { PickField } from './PickField';
import { confirmsItself, type AppView, type FunctionApp } from './useFunctionApp';

// A record written by a person: a new one of a type, or a correction of one
// that stands. The fields are the type's, each asked for the way its kind of
// value is written; what a rule of the definition fills is not asked for.
// The ledger checks it as it checks everything (rules, references, matches)
// and keeps who wrote it; a correction leaves the record it corrects in the
// history.

/** What an unfilled currency starts as, where nothing says. */
const LOCALE_CURRENCY: Record<string, string> = { 'ja-JP': 'JPY', 'ko-KR': 'KRW', 'fr-FR': 'EUR', 'es-ES': 'EUR', 'en-US': 'USD' };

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
  const [drafts, setDrafts] = useState<Record<string, FieldDraft>>(() => Object.fromEntries(asked.map((f) => [
    f.key, draftOf(f, record ? record.fields[f.key] : preset?.[f.key], usualUnit(f, ofType, LOCALE_CURRENCY[app.words.locale] ?? 'USD')),
  ])));
  const [note, setNote] = useState('');
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<string | null>(null);
  const title = titleField(type);
  const label = type.label || type.key;
  const direct = confirmsItself(app.def, type.key);
  // Who the record goes to next, said before it is sent.
  const route = direct ? null : approvalProgress(app.def, { type: type.key, steps: [], stage: 'claim' });
  const first = route?.lines.find((l) => l.n === route.next);

  const set = (key: string, patch: Partial<FieldDraft>) => {
    setDrafts((d) => ({ ...d, [key]: { ...d[key], ...patch } }));
    setProblems((p) => { if (!(key in p)) return p; const { [key]: _gone, ...rest } = p; void _gone; return rest; });
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (app.ledger.writing) return;
    const read = readForm(type, drafts, derived);
    setProblems(read.problems);
    setFailure(null);
    const bad = asked.find((f) => read.problems[f.key]);
    if (bad) { document.getElementById(`${base}-${bad.key}`)?.focus(); return; }
    const fields = record ? changedFields(type, record.fields, read.fields, derived) : read.fields;
    if (record && Object.keys(fields).length === 0) { onClose(); return; }
    try {
      const done = await app.ledger.write({ ...(record ? { id: record.id } : {}), typeKey: type.key, fields, note, confirm: direct });
      onSaved(done.id);
    } catch (err) {
      const key = refusalKey(err);
      setFailure(key !== "Couldn't save" ? t(key) : err instanceof Error ? t(err.message) : t("Couldn't save"));
    }
  };

  return (
    <Dialog open onOpenChange={(next) => { if (!next && !app.ledger.writing) onClose(); }}>
      <DialogContent className="flex max-h-[min(760px,88vh)] flex-col gap-0 p-0 sm:max-w-[640px]" onInteractOutside={(e) => e.preventDefault()}>
        <form ref={form} onSubmit={(e) => void submit(e)} noValidate className="flex min-h-0 flex-1 flex-col"
          onKeyDown={(e) => { if (isSubmitChord(e)) { e.preventDefault(); form.current?.requestSubmit(); } }}>
          <div className="px-5 pb-3 pt-5">
            <DialogTitle className="text-[15px]">{record ? t('Edit {type}', { type: label }) : t('New {type}', { type: label })}</DialogTitle>
            <DialogDescription className={first ? 'mt-1.5 text-[12px]' : 'sr-only'}>
              {first ? t('Goes to “{step}” to be confirmed: {who}.', { step: first.label || t('Step {n}', { n: String(first.n) }), who: whoLine(first, t) }) : t('The fields of {type}', { type: label })}
            </DialogDescription>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-4">
            <div className="grid grid-cols-1 gap-x-4 gap-y-3.5 sm:grid-cols-2">
              {asked.map((f, i) => {
                const id = `${base}-${f.key}`;
                const problem = problems[f.key];
                const wide = f.format === 'multiline' || (f.key === title?.key && f.type === 'text');
                return (
                  <div key={f.key} className={`min-w-0 ${wide ? 'sm:col-span-2' : ''}`}>
                    <label htmlFor={id} className="mb-1.5 block text-[12px] font-medium text-muted-foreground">
                      {f.label || f.key}{f.key === title?.key && <span aria-hidden className="ml-0.5 text-[var(--status-danger-text)]">*</span>}
                    </label>
                    <FieldInput app={app} field={f} id={id} draft={drafts[f.key]} autoFocus={i === 0} invalid={!!problem}
                      describedBy={problem ? `${id}-problem` : undefined} onChange={(patch) => set(f.key, patch)} />
                    {problem && <p id={`${id}-problem`} role="alert" className="mt-1 text-[12px] text-[var(--status-danger-text)]">{t(problem)}</p>}
                  </div>
                );
              })}
              {record && (
                <div className="sm:col-span-2">
                  <label htmlFor={`${base}-note`} className="mb-1.5 block text-[12px] font-medium text-muted-foreground">{t('Why it changes (kept with the record)')}</label>
                  <Textarea id={`${base}-note`} rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
                </div>
              )}
            </div>
            {filled.length > 0 && (
              <p className="mt-4 text-[12px] text-muted-foreground">
                {t('Worked out by the rules when saved: {fields}', { fields: filled.map((f) => f.label || f.key).join(', ') })}
              </p>
            )}
          </div>
          {failure && <p role="alert" className="whitespace-pre-wrap border-t border-[var(--border-subtle)] px-5 py-2.5 text-[13px] text-[var(--status-danger-text)]">{failure}</p>}
          <div className="flex justify-end gap-2 border-t border-[var(--border-subtle)] px-5 py-3">
            <Button type="button" variant="ghost" size="md" disabled={app.ledger.writing} onClick={onClose}>{t('Cancel')}</Button>
            <Button type="submit" variant="primary" size="md" disabled={app.ledger.writing}>
              {app.ledger.writing ? t('Saving…') : direct ? (record ? t('Save changes') : t('Create {type}', { type: label })) : t('Send to be confirmed')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function FieldInput({ app, field, id, draft, autoFocus, invalid, describedBy, onChange }: {
  app: FunctionApp;
  field: FieldDef;
  id: string;
  draft: FieldDraft;
  autoFocus: boolean;
  invalid: boolean;
  describedBy?: string;
  onChange: (patch: Partial<FieldDraft>) => void;
}) {
  const { t } = useI18n();
  const label = field.label || field.key;
  const common = { id, 'aria-invalid': invalid || undefined, 'aria-describedby': describedBy, autoFocus } as const;
  const pick = (options: { value: string; label: string }[]) => (
    <PickField id={id} value={draft.text} options={options} label={label} invalid={invalid} describedBy={describedBy}
      placeholder={t('Choose')} onChange={(text) => onChange({ text })} />
  );
  switch (field.type) {
    case 'choice': return pick((field.options ?? []).map((o) => ({ value: o, label: o })));
    case 'boolean': return pick([{ value: 'true', label: t('Yes') }, { value: 'false', label: t('No') }]);
    case 'ref':
      return pick(app.records.filter((r) => r.type === field.ref).map((r) => ({ value: r.id, label: app.nameOf(r) }))
        .sort((a, b) => a.label.localeCompare(b.label, app.words.locale, { numeric: true })));
    case 'date':
      return <DateField id={id} withYear value={draft.text || null} onChange={(next) => onChange({ text: next ?? '' })} size="md" variant="secondary" block clearable
        placeholder={t('Set date')} aria-label={label} />;
    case 'datetime': {
      const [day = '', time = ''] = draft.text.split('T');
      return (
        <div className="flex gap-2">
          <DateField id={id} withYear value={day || null} onChange={(next) => onChange({ text: next ? `${next}T${time || '09:00'}` : '' })} size="md" variant="secondary" block clearable
            placeholder={t('Set date')} aria-label={label} />
          <Input type="time" value={time} disabled={!day} aria-label={t('Time of {field}', { field: label })} className="w-[112px] shrink-0"
            onChange={(e) => onChange({ text: `${day}T${e.target.value || '00:00'}` })} />
        </div>
      );
    }
    case 'money':
      return (
        <div className="flex items-center gap-2">
          <Input {...common} inputMode="decimal" value={draft.text} className="text-right tabular-nums" onChange={(e) => onChange({ text: e.target.value })} />
          {field.currency
            ? <span className="shrink-0 text-[12px] text-muted-foreground">{field.currency}</span>
            : <Input value={draft.unit} maxLength={3} aria-label={t('Currency of {field}', { field: label })} className="w-16 shrink-0"
                onChange={(e) => onChange({ unit: e.target.value.toUpperCase() })} />}
        </div>
      );
    case 'quantity':
      return (
        <div className="flex items-center gap-2">
          <Input {...common} inputMode="decimal" value={draft.text} className="text-right tabular-nums" onChange={(e) => onChange({ text: e.target.value })} />
          {field.unit || (field.units ?? []).length < 2
            ? <span className="shrink-0 text-[12px] text-muted-foreground">{field.unit ?? field.units?.[0]}</span>
            : <PickField value={draft.unit} options={(field.units ?? []).map((u) => ({ value: u, label: u }))} label={t('Unit of {field}', { field: label })}
                placeholder={t('Choose')} onChange={(unit) => onChange({ unit })} className="w-24 shrink-0" />}
        </div>
      );
    case 'number':
      return <Input {...common} inputMode="decimal" value={draft.text} className="text-right tabular-nums" onChange={(e) => onChange({ text: e.target.value })} />;
    default:
      return field.format === 'multiline'
        ? <Textarea {...common} rows={4} value={draft.text} onChange={(e) => onChange({ text: e.target.value })} />
        : <Input {...common} type={field.format === 'email' ? 'email' : field.format === 'phone' ? 'tel' : field.format === 'url' ? 'url' : 'text'}
            value={draft.text} onChange={(e) => onChange({ text: e.target.value })} />;
  }
}
