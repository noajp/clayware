'use client';

import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Button } from '@/ui/button';
import { Input } from '@/ui/input';
import { ArrowLeft, Check, Copy } from '@/ui/icons';
import { FIELD } from '@/shared/designTokens';
import { cn } from '@/lib/utils';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { ConfirmDialog } from '@/Function/shared/ConfirmDialog';
import { formatDateTime } from '@/Function/shared/dateUtils';
import {
  definitionErrors, publishGaps, type DefinitionGap, type FunctionDefinition, type FunctionStatus,
} from '@/Function/sustainment/definition';
import { formToIntake, intakeToForm, sameIntake, withIntake, withoutIntake, type IntakeForm, type IntakeStart } from '@/Function/sustainment/intakeForm';
import { useSustainmentIntakeTrigger, webhookAddress, type IntakeSeen } from '@/hooks/useSustainmentIntakeTrigger';
import type { SustainmentFunction } from '@/types/database';
import { FunctionStatusMark } from '../FunctionPage';

// One intake of a function, edited in the console (PRODUCT.md §9.8): where
// its records come in from (rows with columns, or a file the Sustainment's
// AI reads), the type they become, which column or printed name holds each
// field, how values are written, and what starts it without anyone handing
// records over. Below, once the function is published, how its trigger is
// doing and what it took in. The form only gathers values: the draft is
// written with the same draft-only update the tools make, and what the
// intake still needs comes from the definition's own check.

interface FnDef { fn: SustainmentFunction; def: FunctionDefinition }

const DUPLICATE = 'Two intakes are named “{intake}”.';

/** An English reason from a hook, in the person's language. */
function useReason() {
  const { t } = useI18n();
  return (e: unknown) => t(e instanceof Error ? e.message : (e as { message?: string } | null)?.message ?? "Couldn't save");
}

export function IntakeEditor({ defs, functionId, intakeKey, onSave, onStatus, onSaved, onBack, onOpenFunction }: {
  defs: FnDef[];
  functionId: string;
  /** The intake as it is keyed in the definition; null adds one. */
  intakeKey: string | null;
  onSave: (functionId: string, def: FunctionDefinition) => Promise<void>;
  onStatus: (functionId: string, status: FunctionStatus) => Promise<void>;
  /** The intake was written (or removed, with key null). */
  onSaved: (functionId: string, key: string | null) => void;
  onBack: () => void;
  onOpenFunction: (fn: SustainmentFunction) => void;
}) {
  const { t } = useI18n();
  const reason = useReason();
  const isNew = intakeKey === null;
  const [fnId, setFnId] = useState(functionId);
  const current = defs.find((d) => d.fn.id === fnId) ?? defs.find((d) => d.fn.id === functionId) ?? null;
  const saved = current && intakeKey ? current.def.intakes.find((i) => i.key === intakeKey) ?? null : null;
  const [form, setForm] = useState<IntakeForm>(() => intakeToForm(saved, current?.def.types[0]?.key ?? ''));
  const [baseline, setBaseline] = useState(() => JSON.stringify(form));
  // The intake as the form was filled from it: a save over a change made
  // since (by Clay, the CLI, another screen) is refused, not written over.
  const [opened, setOpened] = useState(saved);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [result, setResult] = useState<{ gaps: DefinitionGap[] } | null>(null);
  const [publishMissing, setPublishMissing] = useState<DefinitionGap[]>([]);
  const [confirm, setConfirm] = useState<'remove' | 'leave' | null>(null);
  const keyInput = useRef<HTMLInputElement>(null);
  const dirty = JSON.stringify(form) !== baseline;

  // Leaving the page with changes not saved asks first.
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  if (!current) return <p className="text-[13px] text-muted-foreground">{t('This function is no longer here.')}</p>;
  const { fn, def } = current;
  const draft = fn.status === 'draft';
  const type = def.types.find((x) => x.key === form.type) ?? null;
  const fields = type?.fields ?? [];
  const set = <K extends keyof IntakeForm>(key: K, value: IntakeForm[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    setResult(null);
    setPublishMissing([]);
  };

  /** Writes the draft; the definition it wrote, or null when it did not. */
  const save = async (): Promise<FunctionDefinition | null> => {
    setFailure(null);
    setPublishMissing([]);
    if (!isNew && !sameIntake(saved, opened)) {
      setFailure(t('This intake changed after you opened it. Go back to Intakes and open it again.'));
      return null;
    }
    const intake = formToIntake(form, fields, saved);
    if (!intake.key) {
      setFailure(t('Write a key for the intake.'));
      keyInput.current?.focus();
      return null;
    }
    const next = withIntake(def, isNew ? null : intakeKey, intake);
    const errors = definitionErrors(next).filter((g) => g.values?.intake === intake.key);
    // Two intakes with one name could no longer be told apart here.
    if (isNew && errors.some((g) => g.message === DUPLICATE)) {
      setFailure(t(DUPLICATE, { intake: intake.key }));
      keyInput.current?.focus();
      return null;
    }
    setBusy(true);
    try {
      await onSave(fn.id, next);
      // The form now shows what was saved (a cleared column, a currency in capitals).
      const shown = intakeToForm(intake);
      setForm(shown);
      setBaseline(JSON.stringify(shown));
      setOpened(intake);
      setResult({ gaps: errors });
      onSaved(fn.id, intake.key);
      return next;
    } catch (e) {
      setFailure(reason(e));
      return null;
    } finally {
      setBusy(false);
    }
  };

  const submit = (e: FormEvent) => { e.preventDefault(); void save(); };

  const publish = async () => {
    const written = dirty ? await save() : def;
    if (!written) return;
    const missing = publishGaps(written);
    setPublishMissing(missing);
    if (missing.length) return;
    setBusy(true);
    try { await onStatus(fn.id, 'published'); setResult(null); } catch (e) { setFailure(reason(e)); } finally { setBusy(false); }
  };

  const toDraft = async () => {
    setBusy(true);
    setFailure(null);
    try { await onStatus(fn.id, 'draft'); } catch (e) { setFailure(reason(e)); } finally { setBusy(false); }
  };

  const remove = async () => {
    if (!intakeKey) return;
    setBusy(true);
    try {
      await onSave(fn.id, withoutIntake(def, intakeKey));
      setBaseline(JSON.stringify(form));
      onSaved(fn.id, null);
    } catch (e) {
      setFailure(reason(e));
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  };

  const title = isNew ? t('New intake') : saved?.label || intakeKey || '';
  const file = form.reads === 'file';

  return (
    <section aria-label={title} className="max-w-3xl">
      <button type="button" onClick={() => (dirty ? setConfirm('leave') : onBack())}
        className="-ml-1 mb-2 inline-flex h-8 items-center gap-1 rounded-sm px-1 text-[12px] text-muted-foreground outline-none hover:text-foreground focus-visible:bg-[var(--surface-strong)]">
        <ArrowLeft size={14} />{t('Intakes')}
      </button>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h2 className="truncate text-[15px] font-semibold text-foreground">{title}</h2>
          <p className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
            <button type="button" onClick={() => onOpenFunction(fn)}
              className="inline-flex h-7 items-center gap-1 rounded-sm text-foreground outline-none hover:underline focus-visible:bg-[var(--surface-strong)]">
              <FunctionStatusMark status={fn.status} size={14} />{fn.name}
            </button>
            <span>· {draft ? t('Draft') : t('Published')}</span>
          </p>
        </div>
        {draft
          ? <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={() => void publish()}>{t('Publish the function')}</Button>
          : <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={() => void toDraft()}>{t('Edit as draft')}</Button>}
      </div>

      {!draft && (
        <p className="mb-4 text-[13px] text-muted-foreground">
          {t('Read only while the function is published.')}
        </p>
      )}

      {publishMissing.length > 0 && (
        <div role="alert" className="mb-4 text-[13px] text-[var(--status-danger)]">
          <p className="font-medium">{t('Not published yet. It still needs:')}</p>
          <ul className="mt-1 list-disc pl-5">{publishMissing.map((g, i) => <li key={i}>{t(g.message, g.values)}</li>)}</ul>
        </div>
      )}

      {/* Outside the form's fieldset: picking a published function (which
          locks the form) must not lock the way back to a draft. */}
      {isNew && defs.length > 1 && (
        <Row label={t('Function')} htmlFor="intake-function" className="mb-4">
          <Select id="intake-function" value={fnId} disabled={busy} onChange={(v) => {
            setFnId(v);
            const nextDef = defs.find((d) => d.fn.id === v)?.def;
            setForm((f) => ({ ...f, type: nextDef?.types.some((x) => x.key === f.type) ? f.type : nextDef?.types[0]?.key ?? '' }));
          }}>
            {defs.map((d) => <option key={d.fn.id} value={d.fn.id}>{d.fn.name}{d.fn.status === 'published' ? ` (${t('Published')})` : ''}</option>)}
          </Select>
        </Row>
      )}

      <form onSubmit={submit} noValidate aria-label={t('Intake settings')}>
        {/* A published function's intake is read, not changed: its values keep
            their full contrast instead of fading like empty fields. */}
        <fieldset disabled={!draft || busy} className={cn('flex flex-col divide-y divide-[var(--border-subtle)] border-y border-[var(--border-subtle)]',
          !draft && '[&_input:disabled]:cursor-default [&_input:disabled]:opacity-100 [&_select:disabled]:cursor-default [&_select:disabled]:opacity-100')}>
          <Group title={t('What it reads')}>
            <Row label={t('Name')} htmlFor="intake-label">
              <Input id="intake-label" value={form.label} onChange={(e) => set('label', e.target.value)}
                placeholder={t('e.g. Residence certificates by mail')} className="text-[15px] leading-6 md:text-[13px]" />
            </Row>
            <Row label={t('Key')} htmlFor="intake-key" hint={isNew ? t('Letters, digits and _; the tools and the CLI use it') : undefined}>
              {isNew ? (
                <Input ref={keyInput} id="intake-key" value={form.key} onChange={(e) => set('key', e.target.value)}
                  placeholder="residence_mail" spellCheck={false} autoComplete="off" className="font-mono text-[15px] leading-6 md:text-[13px]" />
              ) : <span className="flex h-8 items-center font-mono text-[13px] text-foreground">{intakeKey}</span>}
            </Row>
            <Choices legend={t('Reads')} name="intake-reads" value={form.reads} onChange={(v) => set('reads', v)} options={[
              { value: 'rows', label: t('Rows'), hint: t('A CSV or an export, one record per row') },
              { value: 'file', label: t('A file'), hint: t('A PDF, a picture or a mail, read by the Sustainment’s AI into one record') },
            ]} />
            <Row label={t('Becomes')} htmlFor="intake-type">
              {def.types.length === 0 ? (
                <span className="flex min-h-8 items-center text-[13px] text-muted-foreground">{t('This function keeps no types yet. Add them to its definition.')}</span>
              ) : (
                <Select id="intake-type" value={form.type} onChange={(v) => set('type', v)}>
                  {!type && <option value={form.type}>{form.type || t('Choose a type')}</option>}
                  {def.types.map((x) => <option key={x.key} value={x.key}>{x.label || x.key}</option>)}
                </Select>
              )}
            </Row>
          </Group>

          {type && (
            <Group title={file ? t('Names on the document') : t('Columns')}
              hint={file ? t('The words printed beside each item. Empty fields are not read.') : t('Empty fields are not read.')}>
              <div role="table" aria-label={file ? t('Names on the document') : t('Columns')} className="text-[13px]">
                <div role="row" className={cn('grid items-center gap-x-3 pb-1 text-[12px] text-muted-foreground', file ? 'grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]' : 'grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_64px] md:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_112px]')}>
                  <span role="columnheader">{t('Field')}</span>
                  <span role="columnheader">{file ? t('Name on the document') : t('Column in the source')}</span>
                  {!file && <span role="columnheader" className="text-center md:whitespace-nowrap">{t('Tells rows apart')}</span>}
                </div>
                {fields.map((f) => {
                  const column = form.columns[f.key] ?? '';
                  return (
                    <div role="row" key={f.key} className={cn('grid items-center gap-x-3 py-1', file ? 'grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]' : 'grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_64px] md:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_112px]')}>
                      <span role="cell" className="min-w-0">
                        <span className="block break-words text-foreground">{f.label || f.key}</span>
                        <span className="block break-all font-mono text-[11px] text-muted-foreground">{f.key} · {f.type}</span>
                      </span>
                      <span role="cell" className="min-w-0">
                        <Input value={column} aria-label={t('{field}: where it is read from', { field: f.label || f.key })}
                          onChange={(e) => set('columns', { ...form.columns, [f.key]: e.target.value })}
                          placeholder={t('Not read')} className="text-[15px] leading-6 md:text-[13px]" />
                      </span>
                      {!file && (
                        <span role="cell" className="flex justify-center">
                          <label className="flex size-11 cursor-pointer items-center justify-center rounded-sm hover:bg-[var(--surface-strong)] md:size-8">
                            <input type="checkbox" checked={form.rowKey.includes(f.key)} disabled={!column.trim()}
                              aria-label={t('{field} tells rows apart', { field: f.label || f.key })}
                              onChange={(e) => set('rowKey', e.target.checked ? [...form.rowKey, f.key] : form.rowKey.filter((k) => k !== f.key))}
                              className="size-4 accent-[var(--accent-default)]" />
                          </label>
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
              {!file && form.rowKey.length === 0 && <p className="mt-1 text-[12px] text-muted-foreground">{t('None ticked: every field read tells rows apart.')}</p>}
              {fields.some((f) => f.type === 'date' || f.type === 'datetime') && (
                <Row label={t('Day it happened')} htmlFor="intake-occurred" className="mt-3">
                  <Select id="intake-occurred" value={form.occurred} onChange={(v) => set('occurred', v)}>
                    <option value="">{t('Not taken from the source')}</option>
                    {fields.filter((f) => f.type === 'date' || f.type === 'datetime').map((f) => <option key={f.key} value={f.key}>{f.label || f.key}</option>)}
                  </Select>
                </Row>
              )}
            </Group>
          )}

          <Group title={t('How values are written')}>
            <Row label={t('Currency')} htmlFor="intake-currency" hint={t('For amounts that do not fix one')}>
              <Input id="intake-currency" value={form.currency} onChange={(e) => set('currency', e.target.value)}
                placeholder="JPY" maxLength={3} spellCheck={false} autoComplete="off" className="w-24 font-mono text-[15px] leading-6 md:text-[13px]" />
            </Row>
            <Row label={t('Decimal mark')} htmlFor="intake-decimal">
              <Select id="intake-decimal" value={form.decimal} onChange={(v) => set('decimal', v)} className="w-56">
                <option value="">{t('Point (1,234.56)')}</option>
                <option value=",">{t('Comma (1.234,56)')}</option>
              </Select>
            </Row>
            <Row label={t('Date format')} htmlFor="intake-date" hint={t('Year, month, day when empty')}>
              <Input id="intake-date" value={form.dateFormat} onChange={(e) => set('dateFormat', e.target.value)}
                placeholder="dd.MM.yyyy" spellCheck={false} autoComplete="off" className="w-40 font-mono text-[15px] leading-6 md:text-[13px]" />
            </Row>
          </Group>

          <Group title={t('What starts it')}>
            <Choices legend={t('Starts')} name="intake-start" value={form.start} onChange={(v) => set('start', v as IntakeStart)} options={[
              { value: 'none', label: t('When someone hands records over'), hint: t('A person or Clay sends them in') },
              { value: 'mail', label: t('A mail arrives'), hint: t('In the Space’s connected Gmail; only an intake that reads a file') },
              { value: 'webhook', label: t('An outside system sends them'), hint: t('To this intake’s own address, with a token') },
              { value: 'schedule', label: t('At set times'), hint: t('Fetches a file from an https address') },
            ]} />
            {form.start === 'mail' && <>
              <Row label={t('From')} htmlFor="intake-from" hint={t('An address, or the part after @')}>
                <Input id="intake-from" value={form.from} onChange={(e) => set('from', e.target.value)}
                  placeholder="city.example.jp" type="text" inputMode="email" spellCheck={false} autoComplete="off" className="text-[15px] leading-6 md:text-[13px]" />
              </Row>
              <Row label={t('Subject contains')} htmlFor="intake-subject">
                <Input id="intake-subject" value={form.subject} onChange={(e) => set('subject', e.target.value)}
                  placeholder={t('e.g. Residence certificate')} className="text-[15px] leading-6 md:text-[13px]" />
              </Row>
              <Row label={t('Reads from the mail')} htmlFor="intake-part">
                <Select id="intake-part" value={form.attachment} onChange={(v) => set('attachment', v)}>
                  <option value="">{t('Its attachments, or its text when it has none')}</option>
                  <option value="pdf">{t('PDF attachments')}</option>
                  <option value="image">{t('Picture attachments')}</option>
                  <option value="text">{t('Text attachments')}</option>
                  <option value="any">{t('Any attachment it can read')}</option>
                  <option value="body">{t('The mail’s own text')}</option>
                </Select>
              </Row>
              <Row label={t('Looks every')} htmlFor="intake-every" hint={t('Minutes, 5 to 1440; 15 when empty')}>
                <Input id="intake-every" value={form.every} onChange={(e) => set('every', e.target.value)}
                  placeholder="15" inputMode="numeric" className="w-24 text-[15px] leading-6 md:text-[13px]" />
              </Row>
            </>}
            {form.start === 'schedule' && <>
              <Row label={t('When')} htmlFor="intake-cron" hint={t('Five cron fields: minute hour day month weekday')}>
                <Input id="intake-cron" value={form.cron} onChange={(e) => set('cron', e.target.value)}
                  placeholder="0 9 * * 1-5" spellCheck={false} autoComplete="off" className="w-48 font-mono text-[15px] leading-6 md:text-[13px]" />
              </Row>
              <Row label={t('Time zone')} htmlFor="intake-zone" hint={t('UTC when empty')}>
                <Input id="intake-zone" value={form.timezone} onChange={(e) => set('timezone', e.target.value)}
                  placeholder="Asia/Tokyo" spellCheck={false} autoComplete="off" className="w-48 font-mono text-[15px] leading-6 md:text-[13px]" />
              </Row>
              <Row label={t('Fetches from')} htmlFor="intake-url">
                <Input id="intake-url" value={form.url} onChange={(e) => set('url', e.target.value)}
                  placeholder="https://example.com/export.csv" type="url" spellCheck={false} autoComplete="off" className="font-mono text-[15px] leading-6 md:text-[13px]" />
              </Row>
            </>}
            {form.start === 'webhook' && draft && (
              <p className="text-[12px] text-muted-foreground">{t('The address and token come after publishing.')}</p>
            )}
          </Group>
        </fieldset>

        {failure && <p role="alert" className="mt-3 text-[13px] text-[var(--status-danger)]">{failure}</p>}
        {result && !failure && <SaveResult gaps={result.gaps} />}
        {draft && (
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Button type="submit" variant="primary" size="sm" disabled={busy}>{busy ? t('Saving…') : t('Save')}</Button>
            {!isNew && (
              <Button type="button" variant="ghost" size="sm" disabled={busy} className="text-muted-foreground" onClick={() => setConfirm('remove')}>
                {t('Remove intake')}
              </Button>
            )}
          </div>
        )}
      </form>

      {/* Only the kinds the vessel runs have a status; another kind is reported by the check. */}
      {saved?.trigger && ['mail', 'webhook', 'schedule'].includes(saved.trigger.on) && (
        <TriggerStatus fn={fn} intakeKey={saved.key} kind={saved.trigger.on} onOpenFunction={() => onOpenFunction(fn)} />
      )}

      <ConfirmDialog open={confirm === 'remove'} title={t('Remove “{name}”?', { name: saved?.label || intakeKey || '' })}
        description={t('Records already taken in stay. Nothing comes in through it after it is removed and the function is published.')}
        confirmLabel="Remove" busy={busy} onCancel={() => setConfirm(null)} onConfirm={() => void remove()} />
      <ConfirmDialog open={confirm === 'leave'} title={t('Leave without saving?')}
        description={t('The changes to this intake are not saved.')}
        confirmLabel="Leave" onCancel={() => setConfirm(null)} onConfirm={() => { setConfirm(null); onBack(); }} />
    </section>
  );
}

/** What the check says about the intake just saved. */
function SaveResult({ gaps }: { gaps: DefinitionGap[] }) {
  const { t } = useI18n();
  return (
    <div role="status" className="mt-3 text-[13px]">
      {gaps.length === 0 ? (
        <p className="flex items-center gap-1.5 text-foreground"><Check size={14} />{t('Saved. The vessel can read this intake.')}</p>
      ) : (
        <div className="text-muted-foreground">
          <p>{t('Saved as a draft. Before it can be published, this intake still needs:')}</p>
          <ul className="mt-1 list-disc pl-5">{gaps.map((g, i) => <li key={i}>{t(g.message, g.values)}</li>)}</ul>
        </div>
      )}
    </div>
  );
}

function Group({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <div className="py-4">
      <h3 className="text-[13px] font-semibold text-foreground">{title}</h3>
      {hint && <p className="text-[12px] text-muted-foreground">{hint}</p>}
      <div className="mt-2 flex flex-col gap-2.5">{children}</div>
    </div>
  );
}

function Row({ label, htmlFor, hint, className, children }: { label: string; htmlFor: string; hint?: string; className?: string; children: ReactNode }) {
  return (
    <div className={cn('grid gap-x-6 gap-y-1 md:grid-cols-[168px_minmax(0,1fr)] md:items-start', className)}>
      <div className="md:pt-1.5">
        <label htmlFor={htmlFor} className="block text-[13px] text-foreground">{label}</label>
        {hint && <p className="text-[12px] leading-[16px] text-muted-foreground">{hint}</p>}
      </div>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

function Select({ id, value, onChange, disabled, className, children }: { id: string; value: string; onChange: (value: string) => void; disabled?: boolean; className?: string; children: ReactNode }) {
  return (
    <select id={id} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}
      className={cn(FIELD.base, 'h-8 w-full max-w-md px-2 text-[15px] leading-6 text-foreground outline-none md:text-[13px]', className)}>
      {children}
    </select>
  );
}

function Choices<V extends string>({ legend, name, value, onChange, options }: {
  legend: string;
  name: string;
  /** A stored value none of the options is leaves every choice unticked. */
  value: string;
  onChange: (value: V) => void;
  options: { value: V; label: string; hint: string }[];
}) {
  return (
    <fieldset className="grid gap-x-6 gap-y-1 md:grid-cols-[168px_minmax(0,1fr)]">
      <legend className="float-left text-[13px] text-foreground md:pt-1.5">{legend}</legend>
      <div className="flex min-w-0 flex-col gap-0.5 md:col-start-2">
        {options.map((o) => (
          <label key={o.value} className="-mx-2 flex cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 hover:bg-[var(--surface-strong)] has-[:focus-visible]:bg-[var(--surface-strong)]">
            <input type="radio" name={name} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)}
              className="mt-0.5 size-4 shrink-0 accent-[var(--accent-default)]" />
            <span className="min-w-0">
              <span className="block text-[13px] text-foreground">{o.label}</span>
              <span className="block text-[12px] text-muted-foreground">{o.hint}</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

const OUTCOME: Record<IntakeSeen['outcome'], string> = {
  inserted: 'Taken in', skipped: 'Already in', failed: 'Failed', ignored: 'Nothing to read',
};

/** What a seen row was: a mail, a call to the webhook, or a fetched file. */
function seenKind(ref: string): string {
  if (ref.startsWith('mail:')) return 'Mail';
  if (ref.startsWith('webhook:')) return 'Webhook call';
  return 'Fetched file';
}

/** How the intake's trigger is doing, and what it took in lately. */
function TriggerStatus({ fn, intakeKey, kind, onOpenFunction }: {
  fn: SustainmentFunction;
  intakeKey: string;
  kind: string;
  onOpenFunction: () => void;
}) {
  const { t } = useI18n();
  const reason = useReason();
  const published = fn.status === 'published';
  const { trigger: row, seen: mine, loading, error, issueToken, issuing } = useSustainmentIntakeTrigger(fn.id, intakeKey, published);
  const [issued, setIssued] = useState<{ token: string; url: string } | null>(null);
  const [issueFailure, setIssueFailure] = useState<string | null>(null);
  const [confirmIssue, setConfirmIssue] = useState(false);
  const headingId = useId();

  const issue = async () => {
    setIssueFailure(null);
    try { setIssued(await issueToken()); } catch (e) { setIssueFailure(reason(e)); } finally { setConfirmIssue(false); }
  };

  let body: ReactNode;
  if (!published) {
    body = <p className="text-[13px] text-muted-foreground">{t('Starts when the function is published.')}</p>;
  } else if (error) {
    body = <p role="alert" className="text-[13px] text-[var(--status-danger)]">{t('Could not load how it is running. Try again.')}</p>;
  } else if (loading) {
    body = <p className="text-[13px] text-muted-foreground">{t('Loading…')}</p>;
  } else if (!row) {
    body = <p className="text-[13px] text-muted-foreground">{t('Not running. Take the function back to a draft and publish it again to start it.')}</p>;
  } else {
    const facts: [string, ReactNode][] = [
      [t('State'), row.enabled ? t('Running') : t('Stopped')],
      [t('Acts as'), row.owner_name ?? (row.owner_id ? t('Member') : t('Nobody'))],
    ];
    if (kind !== 'webhook') facts.push([t('Next look'), row.enabled && row.next_at ? formatDateTime(row.next_at) : '—']);
    facts.push([t('Last looked'), row.last_run_at ? formatDateTime(row.last_run_at) : t('Not yet')]);
    body = (
      <>
        <dl className="grid grid-cols-[120px_minmax(0,1fr)] gap-x-4 gap-y-1 text-[13px]">
          {facts.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-muted-foreground">{k}</dt>
              <dd className="min-w-0 text-foreground">{v}</dd>
            </div>
          ))}
          {row.last_error && (
            <div className="contents">
              <dt className="text-muted-foreground">{t('Last failure')}</dt>
              <dd role="alert" className="min-w-0 break-words text-[var(--status-danger)]">
                {row.last_error}
                {row.last_error_at && <span className="block text-[12px] text-muted-foreground">{formatDateTime(row.last_error_at)}</span>}
              </dd>
            </div>
          )}
        </dl>

        {kind === 'webhook' && (
          <div className="mt-4 flex flex-col gap-2 text-[13px]">
            <div className="grid grid-cols-[120px_minmax(0,1fr)] items-center gap-x-4">
              <span className="text-muted-foreground">{t('Address')}</span>
              <CopyLine value={webhookAddress(row.id)} label={t('Copy the address')} />
            </div>
            {issued ? (
              <div className="grid grid-cols-[120px_minmax(0,1fr)] items-start gap-x-4">
                <span className="pt-1.5 text-muted-foreground">{t('Token')}</span>
                <div className="min-w-0">
                  <CopyLine value={issued.token} label={t('Copy the token')} />
                  <p className="mt-1 text-[12px] text-muted-foreground">{t('Shown only now. Send it in the x-clayware-token header.')}</p>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <Button type="button" variant="secondary" size="sm" disabled={issuing} onClick={() => setConfirmIssue(true)}>
                  {issuing ? t('Issuing…') : t('Issue a token')}
                </Button>
                <span className="text-[12px] text-muted-foreground">{t('Any token issued before stops working.')}</span>
              </div>
            )}
            {issueFailure && <p role="alert" className="text-[var(--status-danger)]">{issueFailure}</p>}
          </div>
        )}

        <h4 className="mt-5 text-[13px] font-semibold text-foreground">{t('Recently handled')}</h4>
        {mine.length === 0 ? (
          <p className="mt-1 text-[13px] text-muted-foreground">{t('Nothing has come in yet.')}</p>
        ) : (
          <table className="mt-1 w-full table-fixed border-y border-[var(--border-subtle)] text-[13px]">
            <thead>
              <tr className="text-left text-[12px] text-muted-foreground">
                <th scope="col" className="w-[34%] py-1.5 pr-3 font-medium">{t('When')}</th>
                <th scope="col" className="w-[26%] py-1.5 pr-3 font-medium">{t('What')}</th>
                <th scope="col" className="py-1.5 font-medium">{t('Result')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)]">
              {mine.map((s) => (
                <tr key={s.ref}>
                  <td className="py-1.5 pr-3 align-top tabular-nums text-muted-foreground">{formatDateTime(s.created_at)}</td>
                  <td className="py-1.5 pr-3 align-top text-foreground">{t(seenKind(s.ref))}</td>
                  <td className="py-1.5 align-top">
                    <span className={s.outcome === 'failed' ? 'text-[var(--status-danger)]' : 'text-foreground'}>{t(OUTCOME[s.outcome])}</span>
                    {s.record_ids.length > 0 && (
                      <button type="button" onClick={onOpenFunction}
                        className="ml-2 rounded-sm text-muted-foreground underline-offset-2 outline-none hover:text-foreground hover:underline focus-visible:bg-[var(--surface-strong)]">
                        {t('Records: {count}', { count: String(s.record_ids.length) })}
                      </button>
                    )}
                    {s.detail && <span className="block break-words text-[12px] text-muted-foreground">{s.detail}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </>
    );
  }

  return (
    <section aria-labelledby={headingId} className="mt-8">
      <h3 id={headingId} className="mb-2 text-[13px] font-semibold text-foreground">{t('How it is running')}</h3>
      {body}
      <ConfirmDialog open={confirmIssue} title={t('Issue a new token?')}
        description={t('Any token issued before stops working, and calls with it are refused. The new token acts as you.')}
        confirmLabel="Issue" busy={issuing} onCancel={() => setConfirmIssue(false)} onConfirm={() => void issue()} />
    </section>
  );
}

function CopyLine({ value, label }: { value: string; label: string }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex min-w-0 items-center gap-1">
      <code className="min-w-0 flex-1 truncate rounded-md bg-[var(--surface-muted)] px-2 py-1 font-mono text-[12px] text-foreground" title={value}>{value}</code>
      <button type="button" aria-label={label} title={label}
        onClick={() => { void navigator.clipboard?.writeText(value).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }); }}
        className="flex size-8 shrink-0 items-center justify-center rounded-sm text-muted-foreground outline-none hover:bg-[var(--surface-strong)] hover:text-foreground focus-visible:bg-[var(--surface-strong)]">
        {copied ? <Check size={14} /> : <Copy size={14} />}
      </button>
      <span className="sr-only" aria-live="polite">{copied ? t('Copied') : ''}</span>
    </div>
  );
}
