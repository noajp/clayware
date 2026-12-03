'use client';

import { useDeferredValue, useLayoutEffect, useRef, useState } from 'react';
import { Button } from '@/ui/button';
import { Checkbox } from '@/ui/checkbox';
import { Input } from '@/ui/input';
import { CalendarDays, Check, Columns3, Download, ListFilter, Plus, Search, Table2, Upload, X } from '@/ui/icons';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/ui/dropdown-menu';
import { Popover, PopoverContent, PopoverTrigger } from '@/ui/popover';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { notifyError, notifySuccess } from '@/Function/shared/toastStore';
import type { IntakeDef, ScreenFilter, TypeDef, ViewOrder } from '@/Function/sustainment/definition';
import {
  boardColumns, filterableFields, matchesFilters, matchesSearch, metricLabel, metricText, recordsCsv, sortRecords, titleField, type Screen,
} from '@/Function/sustainment/screens';
import { awaitsJudgment, refusalKey } from '../FunctionRecords';
import { RecordBoard } from './RecordBoard';
import { RecordCalendar } from './RecordCalendar';
import { RecordTable } from './RecordTable';
import { downloadText } from './downloadText';
import { confirmsItself, type AppView, type FunctionApp } from './useFunctionApp';

// A screen of records: the figures it is read by, a strip to look for and
// narrow them, then the records as a table, a board or a month. What is
// looked for is kept while the person goes into a record and back.

export interface ListState {
  tab: 'all' | 'waiting';
  query: string;
  filters: ScreenFilter[];
  order: ViewOrder[] | null;
  layout: Screen['layout'] | null;
}
export const EMPTY_LIST: ListState = { tab: 'all', query: '', filters: [], order: null, layout: null };

/** Pure. The records a screen lists, in its order. */
export function listed(app: FunctionApp, screen: Screen & { type: TypeDef }, state: ListState, query = state.query): AppView[] {
  const pool = state.tab === 'waiting' ? app.waiting : app.records;
  const rows = pool.filter((r) => r.type === screen.type.key && matchesFilters(r, screen.filter) && matchesFilters(r, state.filters)
    && matchesSearch(screen.type, r, query, app.words));
  return sortRecords(screen.type, rows, state.order ?? screen.order, app.words);
}

/** The header's verbs: take records in, and write a new one. */
export function ScreenActions({ app, type, onNew }: { app: FunctionApp; type: TypeDef; onNew: () => void }) {
  const { t } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  const [intake, setIntake] = useState<IntakeDef | null>(null);
  if (app.fn.status !== 'published') return null;
  const intakes = app.def.intakes.filter((i) => i.type === type.key);
  const busy = app.ledger.reading || app.ledger.ingesting;
  const take = async (file: File | undefined) => {
    if (!file || !intake) return;
    try {
      if (intake.reads === 'file') {
        await app.ledger.readFile(intake.key, file);
        notifySuccess(t('Read “{file}”. Check it before it is confirmed.', { file: file.name }), null);
      } else {
        const done = await app.ledger.ingest(intake.key, file);
        notifySuccess(t('{count} records came in', { count: String(done?.inserted ?? 0) }),
          done?.skipped ? t('{count} were already here', { count: String(done.skipped) }) : null);
      }
    } catch (e) {
      notifyError(e, t('Could not take in “{file}”.', { file: file.name }));
    } finally {
      if (input.current) input.current.value = '';
    }
  };
  const choose = (i: IntakeDef) => {
    setIntake(i);
    if (!input.current) return;
    input.current.accept = i.reads === 'file' ? 'application/pdf,image/*,.txt,.eml' : '.csv,text/csv';
    input.current.click();
  };
  // On a phone the header keeps its icons and gives the width to the path.
  const label = <><Upload size={14} /><span className="max-md:sr-only">{busy ? t('Reading…') : t('Import')}</span></>;
  return (
    <>
      <input ref={input} type="file" className="hidden" aria-label={t('File to read')} onChange={(e) => void take(e.target.files?.[0])} />
      {intakes.length === 1 && <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => choose(intakes[0])}>{label}</Button>}
      {intakes.length > 1 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button type="button" variant="ghost" size="sm" disabled={busy}>{label}</Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {intakes.map((i) => <DropdownMenuItem key={i.key} className="text-[13px]" onSelect={() => choose(i)}>{i.label || i.key}</DropdownMenuItem>)}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      <Button type="button" variant="primary" size="sm" onClick={onNew}><Plus size={14} /><span className="max-md:sr-only">{t('New {type}', { type: type.label || type.key })}</span></Button>
    </>
  );
}

export function ScreenPage({ app, screen, state, onState, onOpen, onNew, scrollOf, onScrolled }: {
  app: FunctionApp;
  screen: Screen & { type: TypeDef };
  state: ListState;
  onState: (next: ListState) => void;
  onOpen: (id: string) => void;
  onNew: () => void;
  /** How far down the list was, kept while the person is in a record. */
  scrollOf: (key: string) => number;
  onScrolled: (key: string, top: number) => void;
}) {
  const { t } = useI18n();
  const { type } = screen;
  const query = useDeferredValue(state.query);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<ListState>) => { setSelected(new Set()); onState({ ...state, ...patch }); };
  const published = app.fn.status === 'published';
  const scroller = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (scroller.current) scroller.current.scrollTop = scrollOf(screen.key); }, [scrollOf, screen.key]);
  // A card stands in the column it was moved to at once, and goes back if the ledger refuses.
  const [moved, setMoved] = useState<ReadonlyMap<string, unknown>>(new Map());
  const onScreen = (pool: readonly AppView[]) => pool.filter((r) => r.type === type.key && matchesFilters(r, screen.filter));
  const total = onScreen(app.records);
  const waiting = onScreen(app.waiting);
  // The last one confirmed leaves nothing to show on its tab.
  const tab = state.tab === 'waiting' && waiting.length === 0 ? 'all' : state.tab;
  const kept = listed(app, screen, { ...state, tab }, query);
  const rows = moved.size && screen.groupBy
    ? kept.map((r) => (moved.has(r.id) ? { ...r, fields: { ...r.fields, [screen.groupBy!]: moved.get(r.id) } } : r)) : kept;
  const layouts = ([
    { id: 'table', label: t('Table view'), icon: Table2, on: true },
    { id: 'board', label: t('Board view'), icon: Columns3, on: screen.groupBy !== null },
    { id: 'calendar', label: t('Calendar view'), icon: CalendarDays, on: screen.date !== null },
  ] as const).filter((l) => l.on);
  const layout = state.layout && layouts.some((l) => l.id === state.layout) ? state.layout : screen.layout;
  const groupField = type.fields.find((f) => f.key === screen.groupBy);
  const columns = screen.columns.filter((c) => c !== titleField(type)?.key);
  const narrowed = !!query.trim() || state.filters.length > 0;
  const picked = rows.filter((r) => selected.has(r.id));
  const confirmable = picked.filter(awaitsJudgment);

  const confirmAll = async () => {
    setBusy(true);
    let done = 0;
    let failed: unknown = null;
    // One after another: each is checked against the ledger the one before left.
    for (const r of confirmable) {
      try { await app.ledger.confirm(r.id); done += 1; } catch (e) { failed ??= e; }
    }
    setBusy(false);
    setSelected(new Set());
    if (done) notifySuccess(t('{count} confirmed', { count: String(done) }), null);
    if (failed) notifyError(new Error(t(refusalKey(failed))), t('{count} could not be confirmed', { count: String(confirmable.length - done) }));
  };
  const move = async (record: AppView, value: string) => {
    if (!groupField) return;
    const next = groupField.type === 'boolean' ? value === 'true' : value;
    setMoved((m) => new Map(m).set(record.id, next));
    try {
      await app.ledger.write({ id: record.id, typeKey: type.key, fields: { [groupField.key]: next }, confirm: true });
    } catch (e) { notifyError(e, t('“{name}” was not moved', { name: app.nameOf(record) })); }
    setMoved((m) => { const left = new Map(m); left.delete(record.id); return left; });
  };
  const save = (records: readonly AppView[]) => downloadText(`${screen.label}.csv`, recordsCsv(type, [...new Set([titleField(type)?.key ?? '', ...screen.columns])].filter(Boolean), records, app.words));

  const empty = app.ledger.loading ? t('Loading…')
    : !published ? t('Publish this function to start keeping records.')
      : narrowed ? (
        <span className="flex flex-wrap items-center gap-3">
          {t('No record matches what you are looking for.')}
          <Button type="button" variant="secondary" size="sm" onClick={() => set({ query: '', filters: [] })}>{t('Clear search and filters')}</Button>
        </span>
      ) : (
        <span className="flex flex-col items-start gap-3">
          <span>
            <span className="block text-[13px] font-medium text-foreground">{t('No records yet.')}</span>
            <span className="block">{app.def.intakes.some((i) => i.type === type.key) ? t('Add the first one, or take them in from a file.') : t('Add the first one to start.')}</span>
          </span>
          <Button type="button" variant="secondary" size="sm" onClick={onNew}><Plus size={14} />{t('New {type}', { type: type.label || type.key })}</Button>
        </span>
      );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {!published && (
        <p className="shrink-0 border-b border-[var(--border-subtle)] px-[30px] py-2 text-[13px] text-muted-foreground max-md:px-4">
          {t('This is how the screen will look. The function is a draft: publish it to start keeping records.')}
        </p>
      )}
      {screen.metrics.length > 0 && total.length > 0 && (
        <dl className="flex shrink-0 flex-wrap gap-x-10 gap-y-3 px-[30px] pb-1 pt-4 max-md:px-4">
          {screen.metrics.map((m) => (
            <div key={m.key} className="min-w-0">
              <dt className="truncate text-[12px] text-muted-foreground">{metricLabel(type, m)}</dt>
              <dd className="mt-0.5 truncate text-[20px] font-semibold leading-[26px] tabular-nums text-foreground">{metricText(type, m, total, app.words.locale)}</dd>
            </div>
          ))}
        </dl>
      )}
      <div className="flex shrink-0 flex-wrap items-center gap-x-1.5 gap-y-2 px-[22px] py-2.5 max-md:px-2">
        <div role="group" aria-label={t('Records shown')} className="flex items-center gap-1">
          {([['all', t('All'), total.length], ['waiting', t('To confirm'), waiting.length]] as const).filter(([id, , n]) => id === 'all' || n > 0).map(([id, label, n]) => (
            <Button key={id} type="button" shape="tab" aria-pressed={tab === id} variant={tab === id ? 'secondary' : 'ghost'} onClick={() => set({ tab: id })}>
              {`${label} ${n}`}
            </Button>
          ))}
        </div>
        {state.filters.map((f) => {
          const field = type.fields.find((x) => x.key === f.field);
          if (!field) return null;
          const names = boardColumns(field, total, app.words).filter((c) => c.value !== null && f.is.includes(c.value)).map((c) => c.label);
          return (
            <span key={f.field} className="inline-flex h-7 max-w-[260px] items-center gap-1 rounded-full border border-[var(--border-default)] pl-2.5 pr-1 text-[12px]">
              <span className="truncate text-foreground">{field.label || field.key}: {names.join(', ')}</span>
              <button type="button" aria-label={t('Remove the filter on {field}', { field: field.label || field.key })} onClick={() => set({ filters: state.filters.filter((x) => x.field !== f.field) })}
                className="flex size-5 shrink-0 items-center justify-center rounded-full text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground"><X size={12} /></button>
            </span>
          );
        })}
        <div className="ml-auto flex items-center gap-1 max-md:ml-0 max-md:w-full">
          <label className="relative w-[200px] max-md:min-w-0 max-md:flex-1">
            <span className="sr-only">{t('Search {screen}', { screen: screen.label })}</span>
            <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <Input value={state.query} onChange={(e) => set({ query: e.target.value })} placeholder={t('Search…')} type="search" name="q" autoComplete="off" spellCheck={false} className="h-7 pl-8 text-[12px] max-md:h-11 max-md:text-[16px]" />
          </label>
          <FilterButton app={app} type={type} records={total} filters={state.filters} onChange={(filters) => set({ filters })} />
          {layouts.length > 1 && (
            <div role="group" aria-label={t('Layout')} className="flex items-center">
              {layouts.map((l) => (
                <Button key={l.id} type="button" variant={layout === l.id ? 'secondary' : 'ghost'} size="icon-sm" aria-pressed={layout === l.id} aria-label={l.label} title={l.label}
                  onClick={() => set({ layout: l.id })}><l.icon size={14} /></Button>
              ))}
            </div>
          )}
          {rows.length > 0 && <Button type="button" variant="ghost" size="icon-sm" aria-label={t('Download as CSV')} title={t('Download as CSV')} onClick={() => save(rows)}><Download size={14} /></Button>}
        </div>
      </div>
      {app.ledger.error && <p role="alert" className="px-[30px] pb-2 text-[13px] text-[var(--status-danger-text)] max-md:px-4">{t('Could not load the records.')}<Button type="button" variant="secondary" size="sm" className="ml-3" onClick={app.ledger.reload}>{t('Try again')}</Button></p>}

      {layout === 'board' && groupField && rows.length > 0 ? (
        <RecordBoard app={app} type={type} field={groupField} columns={columns} records={rows} onOpen={onOpen}
          onMove={published && confirmsItself(app.def, type.key) && groupField.type !== 'ref' && tab === 'all' ? (r, v) => void move(r, v) : undefined} />
      ) : layout === 'calendar' && screen.date && rows.length > 0 ? (
        <RecordCalendar app={app} date={screen.date} records={rows} onOpen={onOpen} />
      ) : (
        <div ref={scroller} className="min-h-0 flex-1 overflow-auto overscroll-contain" onScroll={(e) => { onScrolled(screen.key, e.currentTarget.scrollTop); }}>
          <RecordTable app={app} type={type} columns={columns} records={rows} order={state.order ?? screen.order} onOrder={(order) => set({ order })}
            onOpen={onOpen} totals={screen.totals} selected={published ? selected : undefined} onSelect={published ? setSelected : undefined} empty={empty} />
        </div>
      )}

      {picked.length > 0 && (
        <div role="toolbar" aria-label={t('Selected records')} className="flex shrink-0 items-center gap-2 border-t border-[var(--border-default)] px-[30px] py-2 max-md:px-4">
          <span className="text-[13px] tabular-nums text-foreground">{t('{count} selected', { count: String(picked.length) })}</span>
          {confirmable.length > 0 && (
            <Button type="button" variant="primary" size="sm" disabled={busy} onClick={() => void confirmAll()}><Check size={14} />{t('Confirm {count}', { count: String(confirmable.length) })}</Button>
          )}
          <Button type="button" variant="secondary" size="sm" onClick={() => save(picked)}><Download size={14} />{t('Download')}</Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => setSelected(new Set())}>{t('Clear')}</Button>
        </div>
      )}
    </div>
  );
}

/** What a list can be narrowed by, one field at a time, each with the values
 *  its records hold. */
function FilterButton({ app, type, records, filters, onChange }: {
  app: FunctionApp;
  type: TypeDef;
  records: readonly AppView[];
  filters: ScreenFilter[];
  onChange: (next: ScreenFilter[]) => void;
}) {
  const { t } = useI18n();
  const fields = filterableFields(type);
  if (fields.length === 0) return null;
  const toggle = (field: string, value: string) => {
    const now = filters.find((f) => f.field === field)?.is ?? [];
    const is = now.includes(value) ? now.filter((v) => v !== value) : [...now, value];
    onChange([...filters.filter((f) => f.field !== field), ...(is.length ? [{ field, is }] : [])]);
  };
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button type="button" variant={filters.length ? 'secondary' : 'ghost'} size="sm"><ListFilter size={14} />{t('Filter')}</Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="max-h-[420px] w-[260px] overflow-y-auto p-2">
        {fields.map((f) => {
          const values = boardColumns(f, records, app.words).filter((c) => c.value !== null);
          const on = filters.find((x) => x.field === f.key)?.is ?? [];
          if (values.length === 0) return null;
          return (
            <fieldset key={f.key} className="py-1">
              <legend className="px-2 pb-0.5 text-[12px] font-medium text-muted-foreground">{f.label || f.key}</legend>
              {values.map((v) => (
                <label key={v.value} className="flex h-8 cursor-pointer items-center gap-2 rounded-md px-2 text-[13px] hover:bg-[var(--surface-strong)] max-md:h-11">
                  <Checkbox checked={on.includes(v.value!)} onChange={() => toggle(f.key, v.value!)} />
                  <span className="min-w-0 flex-1 truncate">{v.label}</span>
                  <span className="text-[12px] tabular-nums text-muted-foreground">{v.records.length}</span>
                </label>
              ))}
            </fieldset>
          );
        })}
      </PopoverContent>
    </Popover>
  );
}
