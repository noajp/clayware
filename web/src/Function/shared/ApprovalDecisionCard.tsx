'use client';

import { useId, useMemo, useState } from 'react';
import { AlertCircle, ArrowRight, Check, Loader2, MoreHorizontal } from '@/ui/icons';
import { Button } from '@/ui/button';
import { Textarea } from '@/ui/textarea';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { cn } from '@/lib/utils';
import type { AgentAction } from '@/types/database';
import { CRITICAL_CLASS_LABELS, INTEGRATION_PRESETS } from '@/AIP/connectors/catalog';
import { IntegrationIcon } from '@/AIP/connectors/IntegrationDetailDialog';
import { statusLabel } from '@/shared/designTokens';
import { formatMonthDay } from '@/Function/shared/dateUtils';
import { useApprovalRecords } from '@/hooks/approvalRecordData';
import { callChange, type ApprovalCall, type ApprovalRecords, type CallChange, type ChangeValue } from './approvalChange';
import { approvalHeadline, approvalRows, compensationMarkerOf, rememberChoices, type ApprovalAskReason, type ApprovalRow } from './approvalCardModel';

// The one decision card for the Agent's writes, on every surface that
// decides: the chat, the Element run panel, the Inbox, an Automation's
// waiting row. It reads as what will change and two buttons. Everything
// else a person may want to check — why it is being asked, the exact
// input, the deadline, not being asked again — opens from the "…". Only
// the warning on an operation that cannot be undone always stands.
// A write to Clayware's own records is said by the record's name with its
// values before and after (approvalChange.ts); an outside service's call
// by its labeled fields and content. The decision goes back through the
// callback (agentData's decide functions, bound to exactly this input).

export interface ApprovalDecision {
  note?: string;
  remember?: string[];
}

const WHY_ASKED: Record<Exclude<ApprovalAskReason, 'critical'>, string> = {
  command: 'This command is set to “Asks first”.',
  rule: 'A condition on this command asks for approval.',
  mode: 'This Space asks every time.',
  http: 'This call is a raw HTTP request, which always asks.',
  catalog: 'This operation in Clayware asks for approval first.',
};

export function ApprovalDecisionCard({ action, canDecide, deciding, onDecide, surface, results, canRemember }: {
  action: AgentAction;
  canDecide: boolean;
  deciding?: boolean;
  onDecide: (approve: boolean, opts: ApprovalDecision) => Promise<void>;
  surface: 'chat' | 'panel' | 'inbox' | 'automation';
  /** Per-call outcomes a surface already holds (the chat's, after its
   *  approved calls ran in place). A bare action carries only counts. */
  results?: { name: string; ok: boolean; content: string }[];
  /** Standing approvals change the Space's connection rules: owners
   *  only. Surfaces that know the Space pass whether the viewer owns
   *  it; the chips also need the calls to be rememberable (the display
   *  data encodes that — under the ask-every-time mode it does not). */
  canRemember?: boolean;
}) {
  const { t, locale } = useI18n();
  const rows = useMemo(() => approvalRows(action), [action]);
  const status = action.status;
  const pending = status === 'pending';
  const calls = useMemo<ApprovalCall[]>(() => (action.input?.calls ?? []).map((c) => ({ id: c.id, name: c.name, input: c.input ?? {} })), [action]);
  const { data: records, loading } = useApprovalRecords(action.id, calls);
  const choices = useMemo(
    () => (canDecide && canRemember ? rememberChoices(action) : []),
    [action, canDecide, canRemember],
  );
  const anyCritical = rows.some((r) => r.critical);
  const integrations = [...new Set(rows.map((r) => r.integration))];
  // A plan approval (B8): the action is the whole plan from a plan run —
  // one decision over the listed sequence, critical calls included. Its
  // wording differs from a single ask's on purpose: approving DOES cover
  // the listed critical calls (hash-bound to exactly these), and denying
  // ends the plan rather than sending the agent back to propose again.
  const isPlan = action.tool === 'plan';

  // A compensation batch (B9): this approval is a failed run's
  // rollback, not new work — the note under the header says so, and
  // the deny wording is the rollback's own (denying does not send
  // the agent back to propose again; it leaves the writes standing).
  const compensation = compensationMarkerOf(action);

  // The note and the remember selection belong to one request: a new
  // request starts empty; a decision that fails and comes back keeps
  // what was typed. The records are held as they stood while it waited,
  // so the card still says what changed once the write has run.
  const [note, setNote] = useState('');
  const [remember, setRemember] = useState<string[]>([]);
  const [denying, setDenying] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [asAsked, setAsAsked] = useState<ApprovalRecords | null>(null);
  const [stateFor, setStateFor] = useState(action.id);
  if (action.id !== stateFor) {
    setStateFor(action.id); setNote(''); setRemember([]); setDenying(false); setDetailsOpen(false); setAsAsked(null);
  } else if (pending && records && records !== asAsked) setAsAsked(records);
  const detailsId = useId();

  const base = pending ? records : asAsked ?? records;
  const comparable = pending || !!asAsked;
  const changes = useMemo(
    () => new Map(calls.map((c) => [c.id, callChange(c, base, comparable)])),
    [calls, base, comparable],
  );
  const only = rows.length === 1 ? changes.get(rows[0].id) ?? null : null;
  const headline = only ? changeTitle(only, t)
    : rows.length === 1 ? rows[0].title
      : rows.length && rows.every((r) => r.title === rows[0].title && r.integration === rows[0].integration && !changes.get(r.id))
        ? approvalHeadline(rows, action.summary)
        : t('{n} changes', { n: rows.length });
  // Where it goes, when that is outside Clayware.
  const outside = integrations.filter((name) => name !== 'Clayware');

  // One service whose logo Clayware has is shown by the logo, not its name.
  const service = outside.length === 1 ? INTEGRATION_PRESETS.find((p) => p.name.toLowerCase() === outside[0].toLowerCase() && p.icon) ?? null : null;

  const busy = !!deciding;

  const decide = (approve: boolean) => {
    void onDecide(approve, {
      note: (!approve && note.trim()) || undefined,
      ...(approve && remember.length ? { remember } : {}),
    });
  };

  return (
    <div className={surface === 'chat' ? 'rounded-lg border border-border bg-card px-3 py-2.5 animate-fade-in' : 'px-1 pt-1'}>
      <div className={cn('flex gap-2.5', service ? 'items-center' : 'items-start')}>
        {service && <span role="img" aria-label={service.name} title={service.name} className="flex shrink-0"><IntegrationIcon name={service.name} icon={service.icon} size={32} /></span>}
        <div className="min-w-0 flex-1">
          {loading
            ? <div className="my-1 h-3.5 w-40 animate-pulse rounded bg-muted" />
            : <div className="text-[14px] font-medium leading-5 text-foreground">{headline}</div>}
          {outside.length > 0 && !service && <div className="text-[12px] text-muted-foreground">{outside.join(', ')}</div>}
          {compensation && (
            <div className="text-[12px] text-muted-foreground">
              {t('Compensation for a failed run: approving runs these undo operations to roll back what the failed run wrote.')}
            </div>
          )}
        </div>
        <button type="button" aria-label={t('Details')} title={t('Details')} aria-expanded={detailsOpen} aria-controls={detailsId}
          onClick={() => setDetailsOpen((v) => !v)}
          className={cn('-mr-1 grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-[var(--surface-strong)] hover:text-foreground', detailsOpen && 'bg-[var(--surface-strong)] text-foreground')}>
          <MoreHorizontal size={16} />
        </button>
      </div>

      {anyCritical && (
        <div className="mt-2 rounded-md border border-[var(--status-danger)]/40 bg-[var(--status-danger)]/10 px-2 py-1.5 text-[12px] text-[var(--status-danger)]">
          {[...new Set(rows.flatMap((r) => (r.critical ? [t(CRITICAL_CLASS_LABELS[r.critical])] : [])))].join(' · ')}
          {' — '}
          {t('This cannot be undone.')}
        </div>
      )}

      <div className={cn('mt-2', rows.length > 1 && 'divide-y divide-border')}>
        {!loading && rows.map((r) => (
          <CallSection key={r.id} row={r} change={changes.get(r.id) ?? null} showTitle={rows.length > 1} onMore={() => setDetailsOpen(true)} t={t} />
        ))}
      </div>

      {detailsOpen && (
        <div id={detailsId} className="mt-2 space-y-2 border-t border-border pt-2 text-[12px] text-muted-foreground animate-fade-in">
          <p>
            {isPlan
              ? t('This is a plan: the agent worked through the task without writing anything. Approving applies exactly the calls listed here.')
              : t('Approving runs exactly this input. If it changes, this approval no longer counts.')}
          </p>
          {[...new Set(rows.flatMap((r) => (r.askReason && r.askReason !== 'critical' ? [r.askReason] : [])))].map((reason) => (
            <p key={reason}>{t(WHY_ASKED[reason])}</p>
          ))}
          {pending && action.expires_at && (
            <p>{t('Waiting for a decision until {time}', { time: new Date(action.expires_at).toLocaleString(locale) })}</p>
          )}
          {pending && choices.length > 0 && (
            <div>
              <div>{t('Don’t ask again for {target} when these fields match exactly:', { target: `${rows[0].integration} · ${rows[0].operation}` })}</div>
              <div className="mt-1 flex flex-wrap gap-1">
                {choices.map((c) => {
                  const on = remember.includes(c.field);
                  return (
                    <button key={c.field} type="button" aria-pressed={on}
                      onClick={() => setRemember((prev) => (on ? prev.filter((f) => f !== c.field) : [...prev, c.field]))}
                      className={cn('max-w-full truncate rounded-[var(--control-tab-radius)] border px-2 py-0.5 text-[12px]',
                        on ? 'border-[var(--accent-default)] bg-[var(--accent-default)]/10 text-foreground' : 'border-[var(--border-default)] text-muted-foreground hover:bg-muted/40')}>
                      {c.field} = {c.value}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          {rows.map((r) => (
            <div key={r.id}>
              <div className="break-all font-mono text-[11px]">{r.integration} · {r.operation}</div>
              {r.detail && <div className="break-all font-mono text-[11px]">{r.detail}</div>}
              {r.destination !== r.integration && <div className="break-all font-mono text-[11px]">{r.destination}</div>}
              <pre className="mt-1 max-h-60 overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted/50 p-2 font-mono text-[11px] leading-relaxed">{JSON.stringify(r.raw, null, 2)}</pre>
            </div>
          ))}
        </div>
      )}

      {pending && canDecide && !denying && (
        <div className="mt-3">
          {remember.length > 0 && (
            <div className="mb-2 text-[12px] text-muted-foreground">{t('Approving saves this condition on the connector; any other value, operation, or connector asks again.')}</div>
          )}
          <div className="flex items-center gap-1.5">
            <Button variant="primary" size="sm" disabled={busy || loading} onClick={() => decide(true)}>
              {busy && <Loader2 size={14} className="animate-spin" />}
              {t('Approve and run')}
            </Button>
            <Button variant="secondary" size="sm" disabled={busy} onClick={() => setDenying(true)}>{t('Deny')}</Button>
          </div>
        </div>
      )}
      {pending && canDecide && denying && (
        <div className="mt-3">
          <Textarea autoFocus value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={2000}
            placeholder={compensation || isPlan ? t('Reason (optional)') : t('What should change? (optional)')}
            aria-label={compensation || isPlan ? t('Reason (optional)') : t('What should change? (optional)')} className="bg-transparent text-[13px]" />
          {(compensation || isPlan) && (
            <div className="mt-1 text-[12px] text-muted-foreground">{compensation ? t('Denying leaves the failed run\'s writes as they are; nothing is rolled back.') : t('Denying ends this plan. The plan stays in the record; nothing in it runs.')}</div>
          )}
          <div className="mt-2 flex items-center gap-1.5">
            <Button variant="secondary" size="sm" disabled={busy} onClick={() => decide(false)}>
              {busy && <Loader2 size={14} className="animate-spin" />}
              {t('Deny')}
            </Button>
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => setDenying(false)}>{t('Back')}</Button>
          </div>
        </div>
      )}

      {pending && !canDecide && surface !== 'chat' && (
        <p className="mt-2 text-[12px] text-muted-foreground">
          {surface === 'inbox'
            ? t('Only the person who started this conversation can decide this approval.')
            : t('Waiting for the person who started this run to approve.')}
        </p>
      )}

      {/* Settled states: the outcome in place of the buttons. The Inbox
          keeps its own status line above the card, so it does not
          repeat it here. */}
      {surface !== 'inbox' && status === 'approved' && (
        <div className="mt-2 flex items-center gap-1.5 text-[12px] text-muted-foreground">
          <Loader2 size={12} className="shrink-0 animate-spin" />{t('Working…')}
        </div>
      )}
      {surface !== 'inbox' && status === 'rejected' && (
        <div className="mt-2 text-[12px] text-muted-foreground">{compensation ? t('You denied this compensation. The failed run\'s writes were not rolled back.') : isPlan ? t('You denied this plan. Nothing in it was run.') : t('You denied this operation. It was not run.')}</div>
      )}
      {surface !== 'inbox' && status === 'expired' && (
        <div className="mt-2 text-[12px] text-muted-foreground">{t('This approval expired undecided. It was not run.')}</div>
      )}
      {surface !== 'inbox' && status === 'failed' && !results?.length && (
        <div className="mt-2 text-[12px] text-[var(--status-danger)]">{t('Approved, but the run failed')}</div>
      )}
      {surface !== 'inbox' && status === 'executed' && !results?.length && (
        <div className="mt-2 flex items-center gap-1.5 text-[12px] text-muted-foreground"><Check size={12} className="shrink-0" />{t('Approved and run')}</div>
      )}
      {(status === 'executed' || status === 'failed') && results && results.length > 0 && (
        <ul className="mt-2 space-y-0.5">
          {results.map((r, i) => {
            const row = rows[i];
            const Icon = r.ok ? Check : AlertCircle;
            return (
              <li key={i} className={`flex min-w-0 items-start gap-1.5 text-[12px] ${r.ok ? 'text-muted-foreground' : 'text-[var(--status-danger)]'}`}>
                <Icon size={12} className="mt-0.5 shrink-0" />
                <span className="min-w-0">
                  {row && changes.get(row.id) && r.ok
                    ? (rows.length > 1 ? changeTitle(changes.get(row.id)!, t) : t('Approved and run'))
                    : <>{row && <span className="font-medium">{row.title} — </span>}<span className="break-words">{r.content.slice(0, 160)}</span></>}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

type T = (key: string, vars?: Record<string, string | number>) => string;

function changeTitle({ title }: CallChange, t: T): string {
  return t(title.key, title.status ? { ...title.vars, status: statusLabel(title.status) } : title.vars);
}

function valueText(v: ChangeValue): string {
  if (v.value === null) return '—';
  if (v.kind === 'day') return formatMonthDay(v.value) ?? v.value;
  return v.kind === 'status' ? statusLabel(v.value) : v.value;
}

/** What one call changes: each value before and after, or the labeled
 *  fields of a call to an outside service, and the text it writes. */
function CallSection({ row, change, showTitle, onMore, t }: {
  row: ApprovalRow;
  change: CallChange | null;
  showTitle: boolean;
  onMore: () => void;
  t: T;
}) {
  const body = change ? change.body : row.preview;
  return (
    <div className={showTitle ? 'py-2 first:pt-0 last:pb-0' : undefined}>
      {showTitle && <div className="mb-1 text-[13px] font-medium text-foreground">{change ? changeTitle(change, t) : row.title}</div>}
      {change ? (
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-0.5 text-[13px]">
          {change.lines.map((l) => (
            <div key={l.label} className="contents">
              <dt className="text-muted-foreground">{t(l.label)}</dt>
              <dd className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 tabular-nums text-foreground">
                {l.before && (
                  <>
                    <span className="text-muted-foreground">{valueText(l.before)}</span>
                    <ArrowRight size={12} aria-label={t('changes to')} className="self-center text-muted-foreground" />
                  </>
                )}
                <span className={cn('min-w-0 break-words', l.before && 'font-medium')}>{valueText(l.after)}</span>
              </dd>
            </div>
          ))}
        </dl>
      ) : row.fields.length > 0 && (
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-0.5 text-[13px]">
          {row.fields.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-muted-foreground">{k}</dt>
              <dd className="min-w-0 break-words text-foreground">{v}</dd>
            </div>
          ))}
        </dl>
      )}
      {body && (
        <div className="mt-1.5 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted/50 px-2.5 py-2 text-[13px] leading-relaxed text-foreground">{body}</div>
      )}
      {!change && row.more > 0 && (
        <button type="button" onClick={onMore} className="mt-1 rounded text-[12px] text-muted-foreground transition-colors hover:text-foreground">
          {t('+{n} more fields in the raw input', { n: row.more })}
        </button>
      )}
    </div>
  );
}
