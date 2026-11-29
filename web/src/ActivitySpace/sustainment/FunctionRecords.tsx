'use client';

import { useState } from 'react';
import { Button } from '@/ui/button';
import { Textarea } from '@/ui/textarea';
import { X } from '@/ui/icons';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { ElementProgressMark } from '@/Function/shared/ElementProgressMark';
import { formatCalendarDay, formatElementDate } from '@/Function/shared/dateUtils';
import type { FieldDef, FunctionDefinition, IntakeDef, TypeDef } from '@/Function/sustainment/definition';
import { historyOf, type LedgerRow, type Stage } from '@/Function/sustainment/ledger';

// A published function as people use it: the claims waiting to be
// confirmed, the ledger of what stands, and one record's detail — its
// values, where it came from, its history — with the two things a person
// does to a claim: confirm it, or cancel it. Every column, label and empty
// state comes from the function's definition (its types, fields and
// intakes), so any function, of any company, opens as a working screen the
// moment it is published, with nothing built for it.

export type RecordView = {
  id: string; type: string | null; fields: Record<string, unknown>; stage: Stage; current: boolean;
  source: LedgerRow['source']; intake: string | null; occurredOn: string | null; recordedAt: string;
  agent: string | null; note: string | null;
  /** Where a claim read out of a file came from: the file, and the fields
   *  the reading was unsure of and left for a person to check. */
  evidence?: { file?: { name?: string }; unsure?: { field: string; why?: string }[]; needs_check?: boolean } | null;
  confirmed: { at: string; source: string; agent: string | null; note: string | null } | null;
  reversed: { at: string; source: string; agent: string | null; note: string | null } | null;
};

/** Pure. How a field's value reads in a cell: money and quantities with
 *  their currency or unit, yes / no, a list joined, nothing as an empty cell. */
function readValue(field: FieldDef | undefined, value: unknown, t: (s: string) => string): string {
  if (value === null || value === undefined || value === '') return '';
  if (typeof value === 'boolean') return value ? t('Yes') : t('No');
  if (typeof value === 'object') {
    const v = value as { amount?: unknown; currency?: unknown; unit?: unknown };
    if (v.amount !== undefined) return [v.amount, v.currency ?? v.unit].filter((x) => x !== undefined && x !== null).join(' ');
    if (Array.isArray(value)) return value.map(String).join(', ');
    return JSON.stringify(value);
  }
  if (field?.type === 'date') return formatCalendarDay(String(value)) ?? String(value);
  if (field?.type === 'datetime') return formatElementDate(String(value)) ?? String(value);
  return String(value);
}


/** The mark a record's stage takes: a claim waits for a person (In Review),
 *  a confirmed record is done, a cancelled one is cancelled. */
function StageMark({ stage, size = 14 }: { stage: Stage; size?: number }) {
  return stage === 'confirmed'
    ? <ElementProgressMark status="done" progress={100} size={size} />
    : stage === 'reversed'
      ? <ElementProgressMark status="cancelled" progress={0} size={size} />
      : <ElementProgressMark status="review" progress={0} size={size} />;
}

const STAGE_WORD: Record<Stage, string> = { claim: 'To confirm', confirmed: 'Confirmed', reversed: 'Cancelled' };

/** Pure. The record's own name: its first field's value, else its type. */
function recordTitle(type: TypeDef | undefined, view: RecordView, t: (s: string) => string): string {
  const first = type?.fields[0];
  const text = first ? readValue(first, view.fields[first.key], t) : '';
  return text || type?.label || type?.key || t('Record');
}

/** Pure. Where a record came from, in one line. */
function originLine(view: Pick<RecordView, 'source' | 'intake' | 'agent'>, intakes: IntakeDef[], t: (s: string, v?: Record<string, string>) => string): string {
  if (view.source === 'intake') {
    const intake = intakes.find((i) => i.key === view.intake);
    return t('Came in through “{intake}”', { intake: intake?.label || view.intake || '' });
  }
  if (view.source === 'ai') return view.agent ? t('Read by {agent}', { agent: view.agent }) : t('Read by AI');
  return t('Entered by a person');
}

/** Pure. Why the ledger refused a person's confirm or cancel, as a message
 *  key the page translates (the database answers in its own English; the
 *  tools say the same in ledgerRefusal). */
export function refusalKey(error: unknown): string {
  const e = (error ?? {}) as { message?: string; code?: string };
  const message = e.message ?? '';
  if (e.code === '23505' || /already confirmed/.test(message)) return 'Someone already confirmed or cancelled this record.';
  if (/has been reversed/.test(message)) return 'This record was already cancelled.';
  if (/is a draft/.test(message)) return 'This function is a draft again, so its records cannot change now.';
  if (/not one of the people who confirm/.test(message)) return 'The definition’s approval does not name you for this step, so you cannot confirm it.';
  if (/confirmed an earlier step/.test(message)) return 'You confirmed an earlier step of this record; the next step is someone else’s.';
  if (e.code === '42501' || /row-level security/.test(message)) return 'You cannot write to this Space’s ledger.';
  return "Couldn't save";
}

/** Pure. The type a record is read with: its definition's, or — for a type
 *  taken out of the definition after records were kept — one made from the
 *  record's own values, so no record goes unseen. */
export function typeForRecord(types: TypeDef[], key: string | null, sample: Record<string, unknown> | undefined): TypeDef {
  const found = types.find((x) => x.key === key);
  if (found) return found;
  return { key: key ?? '', label: key ?? '', kind: '', fields: Object.keys(sample ?? {}).map((k) => ({ key: k, type: 'text' })) };
}

/** Pure. Who confirmed or cancelled a record, in one line. */
function actorLine(source: LedgerRow['source'], agent: string | null, t: (s: string, v?: Record<string, string>) => string): string {
  if (source === 'person') return t('By a person');
  return agent ? t('By {agent}', { agent }) : t('By AI');
}

/** The most columns a table opens with besides its name: past these, a
 *  record's other values are in its detail. */
const MAX_COLUMNS = 5;
const NARROW_COLUMNS = 3;
/** Every column's width: the list tables' pitch (listTable/columnWidths). */
const PITCH = 104;
const MARK_WIDTH = 28;
/** The least the name column is ever given. */
const NAME_MIN = 200;

export function RecordTable({ type, views, intakes, selectedId, onSelect, empty, narrow = false }: {
  type: TypeDef;
  views: RecordView[];
  intakes: IntakeDef[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** What the table says when it has no rows. */
  empty: string;
  /** A record's detail is open beside the table: fewer columns, since the
   *  detail shows every value. */
  narrow?: boolean;
}) {
  const { t } = useI18n();
  const [name, ...rest] = type.fields;
  const columns = rest.slice(0, narrow ? NARROW_COLUMNS : MAX_COLUMNS);
  return (
    <div className="min-w-0 overflow-x-auto">
      {/* The name keeps at least NAME_MIN; past that the other columns
          scroll sideways rather than squeeze it out. */}
      <table className="w-full table-fixed border-collapse text-[13px]"
        style={{ minWidth: MARK_WIDTH + NAME_MIN + (columns.length + 1) * PITCH }}>
        <colgroup>
          <col style={{ width: MARK_WIDTH }} />
          <col />
          {columns.map((c) => <col key={c.key} style={{ width: PITCH }} />)}
          <col style={{ width: PITCH }} />
        </colgroup>
        <thead>
          <tr className="h-8 border-b border-[var(--border-default)] text-left text-[12px] font-normal text-muted-foreground">
            <th scope="col"><span className="sr-only">{t('Stage')}</span></th>
            <th scope="col" className="truncate pr-3 font-normal">{name?.label || name?.key || type.label || type.key}</th>
            {columns.map((c) => <th key={c.key} scope="col" className="truncate pr-3 font-normal">{c.label || c.key}</th>)}
            <th scope="col" className="truncate font-normal">{t('Recorded')}</th>
          </tr>
        </thead>
        <tbody>
          {views.length === 0 ? (
            <tr><td colSpan={columns.length + 3} className="py-6 text-center text-muted-foreground">{empty}</td></tr>
          ) : views.map((v) => {
            const selected = v.id === selectedId;
            return (
              <tr key={v.id} aria-selected={selected}
                className={`h-9 cursor-pointer border-b border-[var(--border-subtle)] transition-colors ${selected ? 'bg-[var(--accent-default)]/15 dark:bg-[var(--accent-default)]/20' : 'hover:bg-foreground/[0.06]'}`}
                onClick={() => onSelect(v.id)}>
                <td className="pl-1"><StageMark stage={v.stage} /></td>
                <td className="truncate pr-3">
                  <button type="button" className="block h-9 w-full truncate text-left text-foreground focus-visible:outline-none focus-visible:underline"
                    onClick={(e) => { e.stopPropagation(); onSelect(v.id); }}
                    title={originLine(v, intakes, t)}>
                    {recordTitle(type, v, t)}
                  </button>
                </td>
                {columns.map((c) => (
                  <td key={c.key} className="truncate pr-3 text-foreground">{readValue(c, v.fields[c.key], t)}</td>
                ))}
                <td className="truncate text-muted-foreground">{formatElementDate(v.recordedAt) ?? ''}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const ACTION_WORD: Record<LedgerRow['action'], string> = { assert: 'Recorded', confirm: 'Confirmed', reverse: 'Cancelled' };

export function RecordPanel({ view, rows, def, busy, onConfirm, onCancel, onClose }: {
  view: RecordView;
  rows: LedgerRow[];
  def: FunctionDefinition;
  busy: boolean;
  onConfirm: () => Promise<void>;
  onCancel: (note: string) => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const type = typeForRecord(def.types, view.type, view.fields);
  const [cancelling, setCancelling] = useState(false);
  const [note, setNote] = useState('');
  const [failure, setFailure] = useState<string | null>(null);
  const run = async (work: () => Promise<void>) => {
    setFailure(null);
    try { await work(); setCancelling(false); setNote(''); } catch (e) {
      setFailure(t(refusalKey(e)));
    }
  };
  const open = view.stage === 'claim' && view.current;
  const history = historyOf(rows, view.id);

  return (
    <section aria-label={t('Record')} className="rounded-[var(--radius-md)] border border-[var(--border-default)] bg-[var(--surface-raised)] p-4 text-[13px]">
      <div className="flex items-start gap-2">
        <span className="mt-0.5 shrink-0"><StageMark stage={view.stage} /></span>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-[14px] font-semibold text-foreground">{recordTitle(type, view, t)}</h2>
          <p className="break-words text-[12px] text-muted-foreground">{t(STAGE_WORD[view.stage])} · {originLine(view, def.intakes, t)}</p>
        </div>
        <Button type="button" variant="ghost" size="icon-sm" className="shrink-0" aria-label={t('Close')} onClick={onClose}><X size={14} /></Button>
      </div>

      <dl className="mt-3 grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-x-3 gap-y-1.5">
        {(type?.fields ?? []).map((f) => (
          <div key={f.key} className="contents">
            <dt className="truncate text-muted-foreground">{f.label || f.key}</dt>
            <dd className="break-words text-foreground">{readValue(f, view.fields[f.key], t) || <span className="text-muted-foreground">—</span>}</dd>
          </div>
        ))}
        {/* The day it happened, unless one of its own date fields already says it. */}
        {view.occurredOn && !(type?.fields ?? []).some((f) => f.type === 'date' && view.fields[f.key] === view.occurredOn) && (
          <div className="contents">
            <dt className="text-muted-foreground">{t('Happened on')}</dt>
            <dd className="text-foreground">{formatCalendarDay(view.occurredOn)}</dd>
          </div>
        )}
      </dl>
      {view.evidence?.file?.name && (
        <p className="mt-2 text-muted-foreground">{t('Read from “{file}”', { file: view.evidence.file.name })}</p>
      )}
      {(view.evidence?.unsure ?? []).length > 0 && (
        <div className="mt-2 rounded-[var(--radius-sm)] border border-[var(--border-default)] px-2.5 py-2">
          <p className="font-medium text-foreground">{t('Check these against the file')}</p>
          <ul className="mt-1 list-disc pl-4 text-muted-foreground">
            {view.evidence!.unsure!.map((u) => {
              const f = type.fields.find((x) => x.key === u.field);
              return <li key={u.field}>{f?.label || u.field}{u.why ? ` — ${u.why}` : ''}</li>;
            })}
          </ul>
        </div>
      )}
      {view.note && view.note !== view.evidence?.file?.name && <p className="mt-2 whitespace-pre-wrap text-muted-foreground">{view.note}</p>}
      {view.stage === 'claim' && !view.current && (
        <p className="mt-2 text-muted-foreground">{t('A newer claim replaced this one. Open it from the list.')}</p>
      )}

      {open && (
        <div className="mt-4 flex flex-col gap-2">
          {cancelling ? (
            <>
              <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)}
                aria-label={t('Why it is cancelled')} placeholder={t('Why it is cancelled (kept with the record)')} />
              <div className="flex gap-2">
                <Button type="button" variant="secondary" size="sm" disabled={busy}
                  onClick={() => void run(() => onCancel(note))}>{t('Cancel this record')}</Button>
                <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => setCancelling(false)}>{t('Back')}</Button>
              </div>
            </>
          ) : (
            <div className="flex gap-2">
              <Button type="button" variant="primary" size="sm" disabled={busy}
                onClick={() => void run(onConfirm)}>{t('Confirm this record')}</Button>
              <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => setCancelling(true)}>{t('Cancel it…')}</Button>
            </div>
          )}
        </div>
      )}
      {failure && <p role="alert" className="mt-2 text-[var(--status-danger)]">{failure}</p>}

      <h3 className="mt-4 text-[12px] font-semibold text-foreground">{t('History')}</h3>
      <ol className="mt-1 flex flex-col gap-1">
        {history.map((r) => (
          <li key={r.id} className="flex items-baseline gap-2 text-[12px]">
            <span className="text-foreground">{t(ACTION_WORD[r.action])}</span>
            <span className="min-w-0 flex-1 truncate text-muted-foreground">
              {r.action === 'assert'
                ? originLine({ source: r.source, intake: r.intake_key, agent: r.agent }, def.intakes, t)
                : actorLine(r.source, r.agent, t)}
              {r.note && r.action !== 'assert' ? ` — ${r.note}` : ''}
            </span>
            <span className="shrink-0 tabular-nums text-muted-foreground">{formatElementDate(r.recorded_at)}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
