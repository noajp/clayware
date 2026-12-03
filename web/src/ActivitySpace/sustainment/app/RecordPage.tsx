'use client';

import { useMemo, useState } from 'react';
import { Button } from '@/ui/button';
import { Textarea } from '@/ui/textarea';
import { ChevronDown, ChevronUp, Pencil, Plus } from '@/ui/icons';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { PAGE_FRAME, PageSection } from '@/Function/shared/PageHead';
import { projectMatches, type FieldDef, type TypeDef } from '@/Function/sustainment/definition';
import { historyOf } from '@/Function/sustainment/ledger';
import { defaultColumns, defaultTotals, formatAmount, lookupOf, relatedLists, titleField } from '@/Function/sustainment/screens';
import {
  actorLine, approvalProgress, awaitsJudgment, needsCheck, originLine, refusalKey, STAGE_WORD, StageMark, typeForRecord, whoLine,
} from '../FunctionRecords';
import { formatDateTime } from '@/Function/shared/dateUtils';
import { FieldValue } from './FieldValue';
import { RecordForm } from './RecordForm';
import { RecordTable } from './RecordTable';
import type { AppView, FunctionApp } from './useFunctionApp';

// One record's own page: what it is called and where it stands, the figures
// and dates it is about, every value, the records that point at it (an
// account's deals, an invoice's payments) with what is left to match, and on
// the right who confirms it and everything that happened to it. What a
// person does to it — confirm, edit, cancel — is at the top.

/** The most related records listed before the rest are left to their screen. */
const RELATED_ROWS = 8;

export function RecordPage({ app, record, siblings, onOpen }: {
  app: FunctionApp;
  record: AppView;
  /** The list it was opened from, for going to the one before and after. */
  siblings: readonly string[];
  onOpen: (id: string) => void;
}) {
  const { t } = useI18n();
  const { def, words } = app;
  const type = typeForRecord(def.types, record.type, record.fields);
  const known = def.types.includes(type);
  const published = app.fn.status === 'published';
  const open = published && awaitsJudgment(record);
  const approval = approvalProgress(def, record);
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState<{ type: TypeDef; preset: Record<string, unknown> } | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [note, setNote] = useState('');
  const [failure, setFailure] = useState<string | null>(null);
  const proposals = app.waiting.filter((v) => v.proposes === record.id);
  const at = siblings.indexOf(record.id);
  const editable = published && known && record.stage !== 'reversed' && (record.current || !!record.proposes) && proposals.length === 0;
  const cancellable = published && record.stage !== 'reversed' && (record.current || !!record.proposes);

  const run = async (work: () => Promise<void>) => {
    setFailure(null);
    try { await work(); setCancelling(false); setNote(''); } catch (e) { setFailure(t(refusalKey(e))); }
  };

  const title = titleField(type);
  const name = known ? app.nameOf(record) : type.label || t('Record');
  // What the record is about, at a glance: its amounts, its state, its dates.
  const keyFields = [...type.fields.filter((f) => f.type === 'money'), ...type.fields.filter((f) => f.type === 'choice'), ...type.fields.filter((f) => f.type === 'date')]
    .filter((f) => f.key !== title?.key && record.fields[f.key] !== undefined && record.fields[f.key] !== null && record.fields[f.key] !== '').slice(0, 4);
  const related = useMemo(() => relatedLists(def, record, app.records, app.standing), [def, record, app.records, app.standing]);
  const matched = useMemo(() => {
    if (!def.matches.length || !record.current) return [];
    try {
      const lookup = lookupOf(app.records, app.standing);
      return projectMatches(def, lookup).flatMap((p) => [...p.commitments, ...p.facts].filter((s) => s.id === record.id && s.matched && s.left)
        .map((s) => ({ key: p.match, label: p.label, matched: s.matched!, left: s.left! })));
    } catch { return []; }
  }, [def, record, app.records, app.standing]);

  return (
    <div className="min-h-0 flex-1 overflow-auto">
      <div className={PAGE_FRAME}>
        <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
          <div className="min-w-0 flex-1 basis-full md:basis-0">
            <h1 className="break-words text-2xl font-semibold leading-tight tracking-[-0.012em] text-foreground">{name}</h1>
            <p className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-muted-foreground">
              <span className="inline-flex items-center gap-1.5 font-medium text-foreground"><StageMark stage={record.stage} />{t(STAGE_WORD[record.stage])}</span>
              <span>{type.label || type.key}</span>
              <span>{originLine(record, def.intakes, t)}</span>
              {record.evidence?.file?.name && <span>{t('Read from “{file}”', { file: record.evidence.file.name })}</span>}
            </p>
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            {siblings.length > 1 && at >= 0 && (
              <span className="mr-1 flex items-center">
                <Button type="button" variant="ghost" size="icon-sm" aria-label={t('Previous record')} disabled={at === 0} onClick={() => onOpen(siblings[at - 1])}><ChevronUp size={14} /></Button>
                <Button type="button" variant="ghost" size="icon-sm" aria-label={t('Next record')} disabled={at === siblings.length - 1} onClick={() => onOpen(siblings[at + 1])}><ChevronDown size={14} /></Button>
              </span>
            )}
            {cancellable && !cancelling && <Button type="button" variant="ghost" size="sm" className="text-muted-foreground" disabled={app.ledger.busy} onClick={() => setCancelling(true)}>{t('Cancel it…')}</Button>}
            {editable && <Button type="button" variant="secondary" size="sm" onClick={() => setEditing(true)}><Pencil size={13} />{t('Edit')}</Button>}
            {open && (
              <Button type="button" variant="primary" size="sm" disabled={app.ledger.busy} onClick={() => void run(() => app.ledger.confirm(record.id))}>
                {approval && approval.total > 1 && approval.at ? t('Confirm step {n} of {total}', { n: String(approval.at), total: String(approval.total) }) : t('Confirm it')}
              </Button>
            )}
          </div>
        </div>

        {failure && <p role="alert" className="mt-3 text-[13px] text-[var(--status-danger-text)]">{failure}</p>}
        {cancelling && (
          <div className="mt-4 max-w-xl rounded-[var(--radius-md)] border border-[var(--border-default)] p-3">
            <Textarea rows={2} value={note} autoFocus onChange={(e) => setNote(e.target.value)}
              aria-label={t('Why it is cancelled')} placeholder={t('Why it is cancelled (kept with the record)')} />
            <div className="mt-2 flex gap-2">
              <Button type="button" variant="danger" size="sm" disabled={app.ledger.busy} onClick={() => void run(() => app.ledger.cancel(record.id, note))}>{t('Cancel this record')}</Button>
              <Button type="button" variant="ghost" size="sm" disabled={app.ledger.busy} onClick={() => setCancelling(false)}>{t('Back')}</Button>
            </div>
          </div>
        )}
        {record.proposes && record.stage === 'claim' && (
          <Notice>
            {t('This corrects a confirmed record, which stands until this is confirmed; confirming it replaces that record.')}
            <NoticeLink onClick={() => onOpen(record.proposes!)}>{t('Open the record it corrects')}</NoticeLink>
          </Notice>
        )}
        {proposals.map((p) => (
          <Notice key={p.id}>
            {t('A correction of this record waits to be confirmed.')}
            <NoticeLink onClick={() => onOpen(p.id)}>{t('Open the correction')}</NoticeLink>
          </Notice>
        ))}
        {needsCheck(record) && record.stage === 'claim' && (
          <Notice>
            <span className="font-medium">{t('Check these against the file')}</span>{': '}
            {(record.evidence?.unsure ?? []).map((u) => `${type.fields.find((f) => f.key === u.field)?.label || u.field}${u.why ? ` (${u.why})` : ''}`).join(', ')}
          </Notice>
        )}

        {(keyFields.length > 0 || matched.length > 0) && (
          <dl className="mt-5 flex flex-wrap overflow-hidden rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-muted)]/50">
            {keyFields.map((f) => (
              <Figure key={f.key} label={f.label || f.key}><FieldValue field={f} value={record.fields[f.key]} words={words} /></Figure>
            ))}
            {matched.map((m) => [
              <Figure key={`${m.key}-done`} label={t('Matched')}>{formatAmount(m.matched, words.locale)}</Figure>,
              <Figure key={`${m.key}-left`} label={t('Left')}>{formatAmount(m.left, words.locale)}</Figure>,
            ])}
          </dl>
        )}

        <div className="mt-7 grid grid-cols-1 items-start gap-8 lg:grid-cols-[minmax(0,1fr)_300px]">
          <div className="flex min-w-0 flex-col gap-8">
            <PageSection title={t('Details')}>
              <dl className="grid grid-cols-1 gap-x-10 sm:grid-cols-2">
                {type.fields.map((f) => <Detail key={f.key} app={app} field={f} value={record.fields[f.key]} onOpen={onOpen} />)}
                {record.occurredOn && !type.fields.some((f) => f.type === 'date' && record.fields[f.key] === record.occurredOn) && (
                  <DetailRow label={t('Happened on')}>{words.day(record.occurredOn)}</DetailRow>
                )}
              </dl>
              {record.note && record.note !== record.evidence?.file?.name && <p className="mt-3 whitespace-pre-wrap text-[13px] text-muted-foreground">{record.note}</p>}
            </PageSection>
            {related.map(({ type: other, field, records }) => {
              const several = related.filter((r) => r.type.key === other.key).length > 1;
              const columns = defaultColumns(other).filter((c) => c !== field.key).slice(0, 4);
              return (
                <PageSection key={`${other.key}:${field.key}`} title={`${other.label || other.key}${several ? ` · ${field.label || field.key}` : ''}`}
                  action={(
                    <>
                      <span className="mr-1 text-[12px] tabular-nums text-muted-foreground">{records.length}</span>
                      {published && record.current && (
                        <Button type="button" variant="ghost" size="sm" onClick={() => setAdding({ type: other, preset: { [field.key]: record.id } })}><Plus size={13} />{t('Add')}</Button>
                      )}
                    </>
                  )}>
                  {records.length === 0 ? <p className="text-[13px] text-muted-foreground">{t('None yet')}</p> : (
                    <div className="overflow-x-auto">
                      <RecordTable app={app} type={other} columns={columns} records={records.slice(0, RELATED_ROWS)} onOpen={onOpen} inset={false}
                        totals={records.length <= RELATED_ROWS ? defaultTotals(def, other) : []} empty={null} />
                      {records.length > RELATED_ROWS && <p className="mt-2 text-[12px] text-muted-foreground">{t('{count} more', { count: String(records.length - RELATED_ROWS) })}</p>}
                    </div>
                  )}
                </PageSection>
              );
            })}
          </div>
          <aside className="flex min-w-0 flex-col gap-7">
            {approval && <ApprovalSteps app={app} record={record} />}
            <RecordHistory app={app} record={record} type={type} />
          </aside>
        </div>
      </div>
      {editing && known && (
        <RecordForm app={app} type={type} record={record} onClose={() => setEditing(false)} onSaved={(id) => { setEditing(false); if (id) onOpen(id); }} />
      )}
      {adding && (
        <RecordForm app={app} type={adding.type} preset={adding.preset} onClose={() => setAdding(null)} onSaved={() => setAdding(null)} />
      )}
    </div>
  );
}

function Notice({ children }: { children: React.ReactNode }) {
  return <p className="mt-4 rounded-[var(--radius-sm)] border border-[var(--element-status-review)]/50 px-3 py-2 text-[13px] leading-[20px] text-foreground">{children}</p>;
}

function NoticeLink({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return <button type="button" onClick={onClick} className="ml-2 rounded-sm text-[var(--accent-text)] outline-none hover:underline focus-visible:underline">{children}</button>;
}

function Figure({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-[136px] max-w-[320px] px-4 py-3">
      <dt className="truncate text-[12px] text-muted-foreground">{label}</dt>
      <dd className="mt-1 truncate text-[16px] font-semibold tabular-nums leading-[22px] text-foreground">{children}</dd>
    </div>
  );
}

function DetailRow({ label, wide = false, children }: { label: string; wide?: boolean; children: React.ReactNode }) {
  return (
    <div className={`grid min-w-0 grid-cols-[136px_minmax(0,1fr)] gap-x-3 border-b border-[var(--border-subtle)] py-2 text-[13px] leading-[20px] ${wide ? 'sm:col-span-2' : ''}`}>
      <dt className="truncate text-muted-foreground" title={label}>{label}</dt>
      <dd className="min-w-0 break-words text-foreground">{children}</dd>
    </div>
  );
}

function Detail({ app, field, value, onOpen }: { app: FunctionApp; field: FieldDef; value: unknown; onOpen: (id: string) => void }) {
  return (
    <DetailRow label={field.label || field.key} wide={field.format === 'multiline'}>
      <FieldValue field={field} value={value} words={app.words} onOpenRef={onOpen} dash />
    </DetailRow>
  );
}

function ApprovalSteps({ app, record }: { app: FunctionApp; record: AppView }) {
  const { t } = useI18n();
  const approval = approvalProgress(app.def, record);
  if (!approval) return null;
  return (
    <PageSection title={t('Approval')}>
      <ol className="flex flex-col gap-2.5 text-[13px]">
        {approval.lines.map((l) => (
          <li key={l.n} className="flex items-start gap-2">
            <span className="mt-[3px] shrink-0"><StageMark stage={l.done ? 'confirmed' : l.skipped ? 'reversed' : 'claim'} size={14} /></span>
            <span className="min-w-0 flex-1">
              <span className="block text-foreground">{l.label || t('Step {n}', { n: String(l.n) })}</span>
              <span className="block text-[12px] text-muted-foreground">
                {l.done ? `${actorLine(l.done.source as AppView['source'], l.done.agent, t)}, ${formatDateTime(l.done.at)}`
                  : `${whoLine(l, t)}, ${l.skipped ? t('Not needed') : record.stage !== 'claim' ? '—' : l.n === approval.next ? t('Waiting') : t('Comes later')}`}
              </span>
            </span>
          </li>
        ))}
      </ol>
    </PageSection>
  );
}

const ACTION_WORD = { assert: 'Recorded', confirm: 'Confirmed', reverse: 'Cancelled' } as const;

/** Everything that happened to it, newest first, with what each correction changed. */
function RecordHistory({ app, record, type }: { app: FunctionApp; record: AppView; type: TypeDef }) {
  const { t } = useI18n();
  const rows = useMemo(() => {
    const all = historyOf(app.ledger.rows, record.id);
    // The cancellation a correction comes with is the correction itself, said once.
    const corrected = new Set(all.filter((r) => r.action === 'assert' && r.target_id).map((r) => `${r.target_id}:${r.recorded_at}`));
    return all.filter((r) => r.action !== 'reverse' || !corrected.has(`${r.target_id}:${r.recorded_at}`));
  }, [app.ledger.rows, record.id]);
  const byId = useMemo(() => new Map(app.ledger.rows.map((r) => [r.id, r])), [app.ledger.rows]);
  const read = (f: FieldDef, value: unknown) => {
    const text = f.type === 'ref' && typeof value === 'string' ? app.words.ref?.(value) : null;
    return <FieldValue field={{ ...f, type: f.type === 'choice' || f.type === 'ref' ? 'text' : f.type }} value={text ?? value} words={app.words} dash />;
  };
  return (
    <PageSection title={t('History')}>
      <ol className="relative flex flex-col gap-3.5 border-l border-[var(--border-default)] pl-4 text-[13px]">
        {[...rows].reverse().map((r) => {
          const before = r.action === 'assert' && r.target_id ? byId.get(r.target_id)?.fields : null;
          const changed = before ? type.fields.filter((f) => JSON.stringify(before[f.key] ?? null) !== JSON.stringify(r.fields?.[f.key] ?? null)) : [];
          return (
            <li key={r.id} className="relative">
              <span aria-hidden className="absolute -left-[21px] top-[5px] size-[9px] rounded-full border-2 border-card bg-[var(--accent-default)]" />
              <span className="flex flex-wrap items-baseline gap-x-2">
                <span className="font-medium text-foreground">{before ? t('Corrected') : t(ACTION_WORD[r.action])}</span>
                <span className="text-[12px] tabular-nums text-muted-foreground">{formatDateTime(r.recorded_at)}</span>
              </span>
              <span className="block text-[12px] text-muted-foreground">
                {r.action === 'assert' && !before ? originLine({ source: r.source, intake: r.intake_key, agent: r.agent }, app.def.intakes, t) : actorLine(r.source, r.agent, t)}
              </span>
              {changed.length > 0 && (
                <ul className="mt-1 flex flex-col gap-0.5 text-[12px]">
                  {changed.map((f) => (
                    <li key={f.key} className="break-words text-muted-foreground">
                      {f.label || f.key}: <span className="line-through">{read(f, before![f.key])}</span>{' → '}<span className="text-foreground">{read(f, r.fields?.[f.key])}</span>
                    </li>
                  ))}
                </ul>
              )}
              {r.note && <span className="mt-0.5 block whitespace-pre-wrap break-words text-[12px] text-foreground">{r.note}</span>}
            </li>
          );
        })}
      </ol>
    </PageSection>
  );
}
