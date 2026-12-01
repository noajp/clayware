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
  evidence?: {
    file?: { name?: string }; unsure?: { field: string; why?: string }[]; needs_check?: boolean;
    /** The steps of its type's approval the claim goes through (approvalRoute). */
    route?: { steps?: unknown };
  } | null;
  confirmed: { at: string; source: string; agent: string | null; note: string | null } | null;
  reversed: { at: string; source: string; agent: string | null; note: string | null } | null;
  /** The steps of its type's approval confirmed so far. */
  steps?: { step: number; at: string; source: string; agent: string | null; note: string | null }[];
  /** A proposed correction waiting in its approval: the confirmed record it
   *  would replace, which stands until it is confirmed. */
  proposes?: string | null;
};

/** A claim a person can still confirm or cancel: the ledger's current claim
 *  not yet confirmed, or a proposed correction of a confirmed record. */
export const awaitsJudgment = (v: Pick<RecordView, 'stage' | 'current' | 'proposes'>): boolean =>
  v.stage === 'claim' && (v.current || !!v.proposes);

/** One step of a record's approval, as the panel lists it. */
export type StepLine = {
  n: number; label: string | null; role: string | null; workers: number; ai: boolean;
  done: { at: string; source: string; agent: string | null } | null;
  /** The record does not go through this step: its condition does not hold for it. */
  skipped: boolean;
};

/** Pure. A record's approval, step by step: who confirms each, which are
 *  done, which the record goes through (its route, read as the ledger
 *  reads it: a step without a condition always, every step when none is
 *  left), and the next one, with its place among the steps gone through —
 *  or null when its type has no approval (one confirmation makes it
 *  definite). */
export function approvalProgress(
  def: FunctionDefinition, view: Pick<RecordView, 'type' | 'steps'> & { stage?: Stage; evidence?: RecordView['evidence'] },
): { lines: StepLine[]; next: number | null; at: number | null; total: number } | null {
  const approval = (def.approvals ?? []).find((a) => a.type === view.type && a.steps.length > 0);
  if (!approval) return null;
  const route = view.evidence?.route?.steps;
  const given = Array.isArray(route) ? new Set(route.filter((n): n is number => typeof n === 'number')) : null;
  const picked = approval.steps.map((st, i) => !given || given.has(i + 1) || st.when === undefined);
  const through = picked.some(Boolean) ? picked : picked.map(() => true);
  const done = new Map((view.steps ?? []).map((st) => [st.step, st]));
  const lines: StepLine[] = approval.steps.map((st, i) => {
    const d = done.get(i + 1);
    return {
      n: i + 1, label: st.label ?? null, role: st.role ?? null, workers: st.workers?.length ?? 0, ai: !!st.ai,
      done: d ? { at: d.at, source: d.source, agent: d.agent } : null,
      skipped: !through[i] && !d,
    };
  });
  const last = Math.max(0, ...(view.steps ?? []).map((st) => st.step));
  const onRoute = lines.filter((l) => !l.skipped);
  // A record already definite (confirmed before the approval had these
  // steps, or under fewer) waits on no one, whatever is left undone.
  const next = view.stage && view.stage !== 'claim' ? null : onRoute.find((l) => !l.done && l.n > last)?.n ?? null;
  return { lines, next, at: next === null ? null : onRoute.findIndex((l) => l.n === next) + 1, total: onRoute.length };
}

/** Pure. Whether a claim read out of a file has fields a person must
 *  check against it. */
export function needsCheck(view: Pick<RecordView, 'evidence'>): boolean {
  return !!view.evidence?.needs_check || (view.evidence?.unsure ?? []).length > 0;
}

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
  if (/this proposal corrects has been reversed/.test(message)) return 'The record this corrects was already cancelled or corrected, so this can no longer be confirmed. Cancel it.';
  if (/has been reversed/.test(message)) return 'This record was already cancelled.';
  if (/is a draft/.test(message)) return 'This function is a draft again, so its records cannot change now.';
  if (/not one of the people who confirm/.test(message)) return 'The definition’s approval does not name you for this step, so you cannot confirm it.';
  if (/confirmed an earlier step/.test(message)) return 'You confirmed an earlier step of this record; the next step is someone else’s.';
  if (/stated this claim/.test(message)) return 'You stated this record, so this step is someone else’s to confirm.';
  // Cancelling a confirmed record is left to the people its approval names.
  if (/may cancel a confirmed claim/.test(message)) return 'The definition does not name you among the people who may cancel this confirmed record.';
  if (/Cancelling a confirmed claim .* needs a reason/.test(message)) return 'Cancelling this confirmed record needs a reason.';
  // Cancelling a record that waits for confirmation is that step's judgment.
  if (/not one of the people who decide step/.test(message)) return 'Only the people of the step this record waits at can cancel it before it is confirmed.';
  if (/needs a reason \(note\)/.test(message)) return 'Cancelling a record that waits for confirmation needs a reason.';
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
/** Pure. Who confirms an approval step, in a few words. */
export function whoLine(l: Pick<StepLine, 'role' | 'workers' | 'ai'>, t: (s: string, v?: Record<string, string>) => string): string {
  // The ledger lets the role's members and the named people both confirm.
  const parts = [
    l.role === 'owner' ? t('Space owners') : l.role === 'member' ? t('Space members') : null,
    l.workers > 0 ? t('{count} named people', { count: String(l.workers) }) : null,
  ].filter(Boolean) as string[];
  const who = parts.length ? parts.join(', ') : t('Anyone who may confirm');
  return l.ai ? `${who} ${t('(Clay when sure)')}` : who;
}

/** A claim whose reading left fields for a person to check. */
function CheckChip() {
  const { t } = useI18n();
  return (
    <span className="ml-2 inline-flex h-[18px] items-center rounded-full border border-[var(--element-status-review)] px-1.5 align-middle text-[11px] text-[var(--element-status-review-text)]">
      {t('Needs a check')}
    </span>
  );
}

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
                    {v.stage === 'claim' && needsCheck(v) && <CheckChip />}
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

export function RecordPanel({ view, rows, def, busy, onConfirm, onCancel, onClose, bare = false }: {
  view: RecordView;
  rows: LedgerRow[];
  def: FunctionDefinition;
  busy: boolean;
  onConfirm: () => Promise<void>;
  onCancel: (note: string) => Promise<void>;
  /** Absent where the panel is the page (the Inbox), not a side column. */
  onClose?: () => void;
  /** Drawn without its own frame, inside a page that has one. */
  bare?: boolean;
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
  const open = awaitsJudgment(view);
  const approval = approvalProgress(def, view);
  const history = historyOf(rows, view.id);

  return (
    <section aria-label={t('Record')} className={bare ? 'text-[13px]' : 'rounded-[var(--radius-md)] border border-[var(--border-default)] bg-[var(--surface-raised)] p-4 text-[13px]'}>
      <div className="flex items-start gap-2">
        <span className="mt-0.5 shrink-0"><StageMark stage={view.stage} /></span>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-[14px] font-semibold text-foreground">{recordTitle(type, view, t)}</h2>
          <p className="break-words text-[12px] text-muted-foreground">{t(STAGE_WORD[view.stage])} · {originLine(view, def.intakes, t)}</p>
        </div>
        {onClose && <Button type="button" variant="ghost" size="icon-sm" className="shrink-0" aria-label={t('Close')} onClick={onClose}><X size={14} /></Button>}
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
      {view.proposes && view.stage === 'claim' && (
        <p className="mt-2 text-muted-foreground">{t('This corrects a confirmed record, which stands until this is confirmed; confirming it replaces that record.')}</p>
      )}
      {!awaitsJudgment(view) && view.stage === 'claim' && (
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
                onClick={() => void run(onConfirm)}>
                {approval && approval.total > 1 && approval.at
                  ? t('Confirm step {n} of {total}', { n: String(approval.at), total: String(approval.total) })
                  : t('Confirm this record')}
              </Button>
              <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => setCancelling(true)}>{t('Cancel it…')}</Button>
            </div>
          )}
        </div>
      )}
      {failure && <p role="alert" className="mt-2 text-[var(--status-danger)]">{failure}</p>}

      {approval && (
        <>
          <h3 className="mt-4 text-[12px] font-semibold text-foreground">{t('Approval')}</h3>
          <ol className="mt-1 flex flex-col gap-1">
            {approval.lines.map((l) => (
              <li key={l.n} className="flex items-baseline gap-2 text-[12px]">
                <span className="shrink-0"><StageMark stage={l.done ? 'confirmed' : 'claim'} size={12} /></span>
                <span className="min-w-0 flex-1">
                  <span className="text-foreground">{l.label || t('Step {n}', { n: String(l.n) })}</span>
                  <span className="text-muted-foreground"> · {whoLine(l, t)}</span>
                </span>
                <span className="shrink-0 text-muted-foreground">
                  {l.done ? `${actorLine(l.done.source as LedgerRow['source'], l.done.agent, t)} · ${formatElementDate(l.done.at) ?? ''}`
                    : view.stage !== 'claim' || l.skipped ? '—'
                    : l.n === approval.next ? t('Waiting') : t('Comes later')}
                </span>
              </li>
            ))}
          </ol>
        </>
      )}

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
