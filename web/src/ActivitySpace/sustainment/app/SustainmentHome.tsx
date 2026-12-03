'use client';

import type { ReactNode } from 'react';
import { Button } from '@/ui/button';
import { HoverGroup, ListItem } from '@/ui/list-item';
import { Box, Plus } from '@/ui/icons';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { formatRelative } from '@/Function/shared/dateUtils';
import { DetailPage, PageHead, PageSection } from '@/Function/shared/PageHead';
import { ItemIcon } from '@/Function/shared/itemIcon/ItemIcon';
import { readDefinition } from '@/Function/sustainment/definition';
import { ScreenIcon } from '@/Function/sustainment/ScreenIcon';
import { matchesFilters, metricLabel, metricText, screenOfType } from '@/Function/sustainment/screens';
import type { Sustainment, SustainmentFunction } from '@/types/database';
import { StageMark } from '../FunctionRecords';
import { FunctionStatusMark } from '../FunctionPage';
import type { SustainmentPlace } from '../SustainmentView';
import { useFunctionApp, type AppView } from './useFunctionApp';

// A Sustainment's home: for each function people use, its figures, what
// waits for someone, what came in last, and the way into its screens. The
// functions still being set up are listed under them.

/** Rows a summary list stops at. */
const ROWS = 6;

export function SustainmentHome({ sustainment, icon, functions, loading, error, onSave, onGo, onAddFunction }: {
  sustainment: Sustainment;
  icon: ReactNode;
  functions: readonly SustainmentFunction[];
  loading: boolean;
  error: unknown;
  onSave: (patch: Partial<Pick<Sustainment, 'name' | 'description'>>) => Promise<unknown>;
  onGo: (place: SustainmentPlace) => void;
  onAddFunction: () => void;
}) {
  const { t } = useI18n();
  const published = functions.filter((f) => f.status === 'published');
  const drafts = functions.filter((f) => f.status === 'draft');
  const add = <Button type="button" variant="ghost" size="sm" onClick={onAddFunction}><Plus size={14} />{t('Add function')}</Button>;
  return (
    <DetailPage head={
      <PageHead icon={icon} title={sustainment.name} description={sustainment.description ?? ''} canEdit
        titleLabel={t('Sustainment name')} titlePlaceholder={t('Sustainment name')}
        descriptionLabel={t('What it is for')} descriptionPlaceholder={t('What this Sustainment keeps right for the company')}
        onSaveTitle={async (name) => { await onSave({ name }); }}
        onSaveDescription={async (description) => { await onSave({ description: description || null }); }} />
    }>
      {error ? <p role="alert" className="text-[13px] text-[var(--status-danger-text)]">{t('Could not load the functions. Try again.')}</p>
        : loading ? null : functions.length === 0 ? (
          <div className="flex flex-col items-start gap-3 py-1">
            <p className="max-w-[52ch] text-[13px] leading-[20px] text-muted-foreground">
              {t('A function is one job this Sustainment does, such as invoicing or expenses. Start from a template and change what differs for your company.')}
            </p>
            <Button type="button" variant="primary" size="sm" onClick={onAddFunction}><Plus size={14} />{t('Add function')}</Button>
          </div>
        ) : (
          <>
            {published.map((f) => <FunctionSummary key={f.id} fn={f} named={functions.length > 1} onGo={onGo} />)}
            {drafts.length > 0 && (
              <PageSection title={t('Being set up')} action={add}>
                <HoverGroup className="-mx-2">
                  {drafts.map((f) => (
                    <ListItem key={f.id} onClick={() => onGo({ functionId: f.id, screen: 'definition' })} className="py-1.5"
                      leading={<ItemIcon icon={f.icon} size={16} fallback={<Box size={16} />} />}
                      title={f.name} description={readDefinition(f.definition).intent || undefined}
                      trailing={<span className="inline-flex items-center gap-1.5 text-[12px] text-muted-foreground"><FunctionStatusMark status={f.status} />{t('Draft')}</span>} />
                  ))}
                </HoverGroup>
              </PageSection>
            )}
            {drafts.length === 0 && <div className="-ml-2">{add}</div>}
          </>
        )}
    </DetailPage>
  );
}

function FunctionSummary({ fn, named, onGo }: { fn: SustainmentFunction; named: boolean; onGo: (place: SustainmentPlace) => void }) {
  const { t } = useI18n();
  const app = useFunctionApp(fn);
  const open = (record: AppView) => onGo({ functionId: fn.id, screen: screenOfType(app.screens, record.type)?.key ?? null, recordId: record.id });
  const newest = (rows: readonly AppView[]) => [...rows].sort((a, b) => b.seq - a.seq).slice(0, ROWS);
  const figures = app.screens.flatMap((s) => (s.type ? s.metrics.map((m) => ({ screen: s, type: s.type!, metric: m })) : [])).slice(0, 6);
  const typeName = (r: AppView) => app.def.types.find((x) => x.key === r.type)?.label || r.type || '';
  const row = (r: AppView) => (
    <li key={r.id}>
      <button type="button" onClick={() => open(r)} className="flex h-9 w-full min-w-0 items-center gap-2 rounded-[6px] px-2 text-left text-[13px] outline-none transition-colors hover:bg-foreground/[0.05] focus-visible:bg-foreground/[0.05]">
        <StageMark stage={r.stage} />
        <span className="min-w-0 flex-1 truncate font-medium text-foreground">{app.nameOf(r)}</span>
        <span className="max-w-[40%] shrink-0 truncate text-[12px] text-muted-foreground">{typeName(r)}</span>
        <span className="w-[72px] shrink-0 truncate text-right text-[12px] tabular-nums text-muted-foreground">{formatRelative(r.recordedAt)}</span>
      </button>
    </li>
  );
  const settled = app.records.filter((r) => r.stage === 'confirmed');
  const waitingScreen = screenOfType(app.screens, app.waiting[0]?.type ?? null);
  return (
    <section aria-label={fn.name} className="flex min-w-0 flex-col gap-5">
      {named && <h2 className="text-[15px] font-semibold text-foreground">{fn.name}</h2>}
      {figures.length > 0 && (
        <dl className="flex flex-wrap gap-x-10 gap-y-3">
          {figures.map(({ screen, type, metric }) => (
            <div key={`${screen.key}:${metric.key}`} className="min-w-0">
              <dt className="truncate text-[12px] text-muted-foreground">{metricLabel(type, metric)}</dt>
              <dd className="mt-0.5 truncate text-[22px] font-semibold leading-[28px] tabular-nums text-foreground">
                {metricText(type, metric, app.records.filter((r) => r.type === type.key && matchesFilters(r, screen.filter)), app.words.locale)}
              </dd>
            </div>
          ))}
        </dl>
      )}
      <nav aria-label={t('Screens of {name}', { name: fn.name })} className="flex flex-wrap gap-2">
        {app.screens.map((s) => (
          <button key={s.key} type="button" onClick={() => onGo({ functionId: fn.id, screen: s.key })}
            className="inline-flex h-9 items-center gap-2 rounded-[8px] border border-[var(--border-subtle)] px-3 text-[13px] text-foreground outline-none transition-colors hover:border-[var(--border-strong)] focus-visible:bg-[var(--surface-strong)]">
            <span className="text-muted-foreground"><ScreenIcon screen={s} size={14} /></span>{s.label}
            {s.type && <span className="tabular-nums text-muted-foreground">{app.records.filter((r) => r.type === s.type!.key && matchesFilters(r, s.filter)).length}</span>}
          </button>
        ))}
      </nav>
      {app.ledger.error ? <p role="alert" className="text-[13px] text-[var(--status-danger-text)]">{t('Could not load the records.')}<Button type="button" variant="secondary" size="sm" className="ml-3" onClick={app.ledger.reload}>{t('Try again')}</Button></p> : (
        <div className="grid grid-cols-1 gap-x-10 gap-y-6 lg:grid-cols-2">
          <PageSection title={t('To confirm')} action={app.waiting.length > ROWS && waitingScreen ? (
            <span className="text-[12px] tabular-nums text-muted-foreground">{t('{count} in all', { count: String(app.waiting.length) })}</span>
          ) : undefined}>
            {app.waiting.length === 0 ? <p className="text-[13px] text-muted-foreground">{t('Nothing waits for you to confirm.')}</p> : <ul className="-mx-2">{newest(app.waiting).map(row)}</ul>}
          </PageSection>
          <PageSection title={t('Recently confirmed')}>
            {settled.length === 0 ? <p className="text-[13px] text-muted-foreground">{app.ledger.loading ? t('Loading…') : t('None yet')}</p> : <ul className="-mx-2">{newest(settled).map(row)}</ul>}
          </PageSection>
        </div>
      )}
    </section>
  );
}
