'use client';

import { useEffect, useMemo, useState } from 'react';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { IslandHeader } from '@/Function/shared/MainIsland';
import { ProgressBelt } from '@/Function/shared/ProgressBelt';
import { EmptyState } from '@/Function/shared/EmptyState';
import { completionOf } from '@/Function/shared/completion';
import { ItemIcon } from '@/Function/shared/itemIcon/ItemIcon';
import { WorkerAvatar } from '@/Function/shared/WorkerAvatar';
import { appDialog } from '@/Function/shared/appDialogStore';
import { formatError } from '@/Function/shared/formatError';
import { ListTable } from '@/Function/shared/listTable/ListTable';
import { SectionNameInput } from '@/Function/shared/listTable/SectionParts';
import { LEAD_CELL, LEAD_CELL_HOVER, ROW_END_HOVER, ROW_ROUND_BASE, type ListSection } from '@/Function/shared/listTable/shared';
import { CELL_TRIGGER_BASE, CustomColumnCell } from '@/Function/property/CustomColumnCell';
import { Button } from '@/ui/button';
import { Plus } from '@/ui/icons';
import { useRecordFields } from '@/Function/property/useRecordFields';
import {
  ListControls, loadState, saveState, DEFAULT_STATE, OBJECT_LIST_STATE, PORTFOLIO_LIST_STATE,
  applyObjectFilter, applyPortfolioFilter, bandObjects, orderRows, type ListControlsState,
} from '@/Function/shared/listControls';
import { ViewTabs } from '@/Function/shared/ViewTabs';
import { ElementProgressMark } from '@/Function/shared/ElementProgressMark';
import { STATUS, STATUS_ORDER } from '@/shared/designTokens';
import type { Worker } from '@/types/database';
import { NavPortfolioIcon, NavVisionIcon } from '@/Frame/sidebar/NavIcons';
import { ObjectIcon } from '@/Function/shared/conceptIcons';
import { ElementsList } from '@/ActivitySpace/work/element/ElementsList';
import { useVisions } from '@/hooks/visionData';
import { updatePortfolio, usePortfoliosInSpace } from '@/hooks/portfolioData';
import { updateObject } from '@/hooks/objectData';
import { useObjects, type ClaywareObjectWithChildren } from '@/hooks/useSupabase';
import { useWorkers } from '@/hooks/teamData';
import { useSpaceTypes } from '@/hooks/useSpaceTypes';
import { buildPortfolioTree, type PortfolioNode } from '@/ActivitySpace/work/portfolio/portfolioTree';
import { useWorkersByUser } from '@/ActivitySpace/work/portfolio/PortfolioRow';
import type { NavigationState } from '@/types/navigation';
import type { PortfolioWithObjects } from '@/types/database';

// A Vision's work as lists, opened from under its name in the sidebar: its
// Portfolios (nested as they hold one another), the Objects they hold, and
// those Objects' Elements. Each is drawn as the Element list is — the same
// header, row, title, icon and column widths — and a row opens its page.

/** Opens a screen in this tab, as one step of its history. */
type Open = (view: string, nav: Partial<NavigationState>) => void;

/** A list's Filter / Display, kept in this browser under `scope`. */
export function useListState(scope: string, start: ListControlsState) {
  const [controls, setControls] = useState<ListControlsState>(() => loadState(scope, start));
  useEffect(() => { saveState(scope, controls); }, [scope, controls]);
  return [controls, setControls] as const;
}

const LIST_TABS = [{ id: 'list', label: 'List' }] as const;

/** Every list screen: the header, then the strip of views under it — the
 *  one an Object's and a Portfolio's pages have — with the list's Filter /
 *  Display at its right end, then the list (or what to say when there is
 *  nothing to list). */
function ListView({ vision, title, onOpen, controls, empty, children }: {
  vision: { id: string; name: string } | null; title: string; onOpen: Open;
  controls: React.ReactNode;
  /** Shown instead of the list when there is nothing in it at all. */
  empty?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="flex h-full flex-col bg-card">
      <ListHeader vision={vision} title={title} onOpen={onOpen} />
      <ViewTabs tabs={LIST_TABS} active="list" onSelect={() => {}} label={title} actions={controls} />
      {empty ?? <div className="flex-1 overflow-auto">{children}</div>}
    </div>
  );
}

/** Objects in the bands the Display's grouping asks for: one band per
 *  Portfolio (`byPortfolio`, the caller's), stage, Lead or type; none, flat. */
export interface PortfolioBand { id: string; name: string; icon?: React.ReactNode; objectIds: ReadonlySet<string> }

export function useObjectBands(objects: ClaywareObjectWithChildren[], controls: ListControlsState, byPortfolio: readonly PortfolioBand[]) {
  const { t } = useI18n();
  const { data: workers } = useWorkers();
  const shown = useMemo(() => orderRows(applyObjectFilter(objects, controls.filter), controls.display), [objects, controls]);
  const { groupBy } = controls.display;
  const groups = useMemo(() => {
    if (groupBy === 'portfolio') {
      return byPortfolio.map((g) => ({ id: g.id, name: g.name, icon: g.icon, objects: shown.filter((o) => g.objectIds.has(o.id)) }))
        .filter((g) => g.objects.length > 0);
    }
    if (groupBy !== 'status' && groupBy !== 'assignee' && groupBy !== 'type') return undefined;
    const byId = new Map(workers.map((w) => [w.id, w]));
    return bandObjects(shown, groupBy, STATUS_ORDER).map(({ key, objects: list }) => {
      if (groupBy === 'status') {
        const status = key as (typeof STATUS_ORDER)[number];
        return { id: key, name: t(STATUS[status]?.label ?? key), icon: <ElementProgressMark status={status} size={16} />, objects: list };
      }
      if (groupBy === 'assignee') {
        const worker: Worker | undefined = byId.get(key);
        return { id: key || 'none', name: worker?.name ?? t('Unassigned'), icon: worker ? <WorkerAvatar worker={worker} size={16} /> : undefined, objects: list };
      }
      return { id: key || 'none', name: key || t('No type'), objects: list };
    });
  }, [groupBy, shown, workers, t, byPortfolio]);
  return { shown, groups };
}

/** The Filter / Display of an Object list. */
export function ObjectListControls({ controls, onChange, start, hidePortfolioGrouping }: {
  controls: ListControlsState; onChange: (next: ListControlsState) => void; start: ListControlsState; hidePortfolioGrouping?: boolean;
}) {
  const { data: workers } = useWorkers();
  const { objectTypes } = useSpaceTypes();
  return <ListControls entity="object" state={controls} onChange={onChange} typeOptions={objectTypes} workerOptions={workers}
    hideObjectGrouping={hidePortfolioGrouping} onReset={() => onChange(start)} />;
}

/** The header every list here shares: the Vision (it opens the Vision's
 *  page), then the list's name. */
function ListHeader({ vision, title, actions, onOpen }: {
  vision: { id: string; name: string } | null; title: string; actions?: React.ReactNode; onOpen: Open;
}) {
  return (
    <IslandHeader actions={actions} crumbs={[
      ...(vision ? [{ id: vision.id, label: vision.name, icon: <NavVisionIcon size={14} />, onClick: () => onOpen('vision', { visionId: vision.id, portfolioId: null }) }] : []),
      { id: 'list', label: title },
    ]} />
  );
}

/** The Vision the list is of (the Space's first when none is named), its
 *  Portfolios, and the Objects any of them holds — whichever Space the
 *  Object is of, as the sidebar lists them. */
function useVisionScope(visionId: string | null) {
  const { data: visions, loading: visionsLoading } = useVisions();
  const { data: allPortfolios, loading: portfoliosLoading, refetch: refetchPortfolios } = usePortfoliosInSpace();
  const { data: explorer, loading: objectsLoading, refetch: refetchObjects } = useObjects();
  const vision = visions.find((v) => v.id === visionId) ?? visions[0] ?? null;
  const portfolios = useMemo(() => allPortfolios.filter((p) => vision && p.vision_id === vision.id), [allPortfolios, vision]);
  const objects = useMemo(() => {
    const held = new Set(portfolios.flatMap((p) => p.objectIds));
    return explorer.objects.filter((o) => held.has(o.id)).sort((a, b) => a.name.localeCompare(b.name));
  }, [portfolios, explorer.objects]);
  return {
    vision, portfolios, objects, allObjects: explorer.objects, refetchObjects, refetchPortfolios,
    loading: visionsLoading || portfoliosLoading || objectsLoading,
  };
}

// The Portfolio table's tracks: the mark's column (the Element list's 52px),
// Name taking the rest, then Owner and Progress at the Element list's column
// widths, and the trailing column the Element list keeps for its fields
// button.
const LEAD_W = 52;
const OWNER_W = 104;
const PROGRESS_W = 160;
const TRAILING_W = 40;
/** A Portfolio field's column. */
const FIELD_W = 160;
/** How far a Portfolio inside another steps in. */
const NEST_STEP = 22;
/** The mark: where it sits in the lead cell (the Element list's 30px) and its size. */
const MARK_X = 30;
const MARK = 18;

/** Portfolios as their tree, in the Element list's look: the mark and the
 *  name on one line (renamed with a click on its words), the Portfolios
 *  inside one step in on a guide line, then Lead and Progress. A row opens
 *  the Portfolio's page. A Vision's list and a Portfolio's Portfolios tab
 *  both draw this. */
function PortfolioTable({ portfolios, allObjects, onOpenPortfolio, onRenamed, flat }: {
  portfolios: PortfolioWithObjects[];
  /** In the order given, side by side, instead of as their tree (a list ordered by name or time). */
  flat?: boolean;
  allObjects: readonly ClaywareObjectWithChildren[];
  onOpenPortfolio: (id: string) => void;
  onRenamed?: () => void | Promise<void>;
}) {
  const { t } = useI18n();
  const byUser = useWorkersByUser();
  // The Space's Portfolio fields, one column each after Progress.
  const fields = useRecordFields('portfolio');
  const tree = useMemo<PortfolioNode<PortfolioWithObjects>[]>(
    () => (flat ? portfolios.map((p) => ({ portfolio: p, depth: 0, key: p.id, children: [] })) : buildPortfolioTree(portfolios)),
    [portfolios, flat],
  );
  const [renaming, setRenaming] = useState<string | null>(null);
  const rename = async (id: string, name: string) => {
    try { await updatePortfolio(id, { name }); }
    catch (e) { void appDialog.alert(formatError(e)); }
    finally { await onRenamed?.(); }
  };
  const open = onOpenPortfolio;

  const rows: React.ReactNode[] = [];
  const walk = (nodes: PortfolioNode<PortfolioWithObjects>[]) => {
    for (const node of nodes) {
      const p = node.portfolio;
      const ids = new Set(p.objectIds);
      const pct = completionOf(allObjects.filter((o) => ids.has(o.id)).flatMap((o) => o.elements ?? [])).pct;
      const owner = p.created_by ? byUser.get(p.created_by) : undefined;
      const indent = node.depth * NEST_STEP;
      // At the top the mark sits in the lead cell, where the Element list's
      // does (30px in); inside another it steps right with the name, past the
      // lead cell, so it is drawn in the name's cell. The guide line runs down
      // the middle of the parent's mark, in whichever cell that falls.
      const iconX = MARK_X + indent;
      const lineX = MARK_X + MARK / 2 + indent - NEST_STEP;
      const mark = <ItemIcon icon={p.icon} color={p.color} size={MARK} fallback={<NavPortfolioIcon size={MARK} />} />;
      const line = (left: number) => <span aria-hidden className="pointer-events-none absolute inset-y-0 w-px bg-[var(--border-subtle)]" style={{ left }} />;
      rows.push(
        <tr key={node.key} data-row onClick={() => open(p.id)}
          className={`group cursor-pointer select-none leading-[1.4] ${ROW_ROUND_BASE} [&:hover>td:not(:first-child):not(:last-child)]:bg-muted/70 ${ROW_END_HOVER}`}>
          <td className={`sticky left-0 z-10 bg-card w-13 pl-7.5 pr-1.5 py-2 ${LEAD_CELL} ${LEAD_CELL_HOVER}`}>
            {node.depth > 0 && lineX < LEAD_W && line(lineX)}
            {node.depth === 0 && <div className="flex items-center text-muted-foreground/70">{mark}</div>}
          </td>
          <td className="sticky left-13 z-10 bg-card pl-3.5 pr-0.5 py-2 min-w-0 max-w-0">
            {node.depth > 0 && lineX >= LEAD_W && line(lineX - LEAD_W)}
            {node.depth > 0 && (
              <span className="absolute top-1/2 flex -translate-y-1/2 items-center text-muted-foreground/70" style={{ left: iconX - LEAD_W }}>{mark}</span>
            )}
            <div className="list-row-inner flex items-center min-w-0 min-h-[1.875rem]" style={{ marginLeft: indent }}>
              {renaming === p.id ? (
                <SectionNameInput initial={p.name} placeholder={t('Portfolio name')} className="w-full text-[13px]"
                  onDone={(name) => { setRenaming(null); if (name && name !== p.name) void rename(p.id, name); }} />
              ) : (
                <span className="list-row-title text-[13px] font-medium text-foreground truncate min-w-0 cursor-text"
                  onClick={(e) => {
                    if (e.shiftKey || e.metaKey || e.ctrlKey) return;
                    e.stopPropagation();
                    setRenaming(p.id);
                  }}>{p.name}</span>
              )}
              <span className="flex-1" />
            </div>
          </td>
          <td className="table-cell px-1.5 py-1 max-w-0 overflow-hidden">
            <span className={`${CELL_TRIGGER_BASE} gap-1.5`}>
              {owner && <><WorkerAvatar worker={owner} size={18} /><span className="truncate">{owner.name}</span></>}
            </span>
          </td>
          <td className="table-cell pl-3 pr-1.5 py-2 max-w-0 overflow-hidden">
            <div className="flex items-center gap-2">
              <ProgressBelt value={pct} className="flex-1" />
              <span className="text-[12px] text-muted-foreground w-9 text-right tabular-nums shrink-0">{pct}%</span>
            </div>
          </td>
          {fields.fields.map((field) => (
            <td key={field.id} className="table-cell px-1.5 py-1 max-w-0 overflow-hidden" onClick={(e) => e.stopPropagation()}>
              <CustomColumnCell column={field} value={field.values?.[p.id]?.value ?? null}
                onChange={(v) => fields.setValue(field.id, p.id, v)} />
            </td>
          ))}
          <td className="table-cell w-8 px-1 py-2" />
        </tr>,
      );
      walk(node.children);
    }
  };
  walk(tree);

  return (<>
        <table className="w-full table-fixed bg-card border-separate border-spacing-0 text-[14px]"
          style={{ minWidth: LEAD_W + 240 + OWNER_W + PROGRESS_W + fields.fields.length * FIELD_W + TRAILING_W }}>
          <colgroup>
            <col style={{ width: LEAD_W }} />
            <col />
            <col style={{ width: OWNER_W }} />
            <col style={{ width: PROGRESS_W }} />
            {fields.fields.map((field) => <col key={field.id} style={{ width: FIELD_W }} />)}
            <col style={{ width: TRAILING_W }} />
          </colgroup>
          <thead className="sticky top-0 z-20 bg-card">
            <tr>
              <th colSpan={2} className="pl-7.5 pr-3 py-2.5 text-left text-[13px] font-normal text-muted-foreground bg-card">{t('Name')}</th>
              <th className="px-1 py-1.5 text-left text-[13px] font-normal text-muted-foreground bg-card whitespace-nowrap"><span className="px-1.5">{t('Lead')}</span></th>
              <th className="px-1 py-1.5 text-left text-[13px] font-normal text-muted-foreground bg-card whitespace-nowrap"><span className="px-2">{t('Progress')}</span></th>
              {fields.fields.map((field) => (
                <th key={field.id} className="px-1 py-1.5 text-left text-[13px] font-normal text-muted-foreground bg-card whitespace-nowrap">
                  <button type="button" onClick={() => fields.openEditField(field)} title={t('Edit field')}
                    className="max-w-full truncate rounded-md px-1.5 py-0.5 text-left transition-colors hover:bg-[var(--surface-strong)] hover:text-foreground">
                    {field.name}
                  </button>
                </th>
              ))}
              <th className="bg-card px-1 py-1.5 text-center">
                {fields.canAdd && (
                  <Button type="button" variant="ghost" size="icon-sm" className="text-muted-foreground hover:text-foreground"
                    aria-label={t('Add field')} title={t('Add field')} onClick={fields.openAddField}>
                    <Plus size={14} />
                  </Button>
                )}
              </th>
            </tr>
          </thead>
          <tbody>{rows}</tbody>
        </table>
        {fields.fieldDialog}
  </>);
}

/** A Vision's Portfolios (PortfolioTable) under the list's header. */
export function PortfolioListView({ visionId, onOpen }: { visionId: string | null; onOpen: Open }) {
  const { t } = useI18n();
  const { vision, portfolios, allObjects, refetchPortfolios, loading } = useVisionScope(visionId);
  const { data: workers } = useWorkers();
  const [controls, setControls] = useListState('activity-portfolios', PORTFOLIO_LIST_STATE);
  const userOf = useMemo(() => new Map(workers.filter((w) => w.user_id).map((w) => [w.id, w.user_id as string])), [workers]);
  const { filter, display } = controls;
  // In their own order they stand as their tree; ordered by name or time, side by side.
  const flat = display.orderBy !== 'manual';
  const shown = useMemo(() => {
    const kept = applyPortfolioFilter(portfolios, filter, userOf);
    return flat ? orderRows(kept, display) : kept;
  }, [portfolios, filter, display, flat, userOf]);
  return (
    <ListView vision={vision} title={t('Portfolio')} onOpen={onOpen}
      controls={<ListControls entity="portfolio" state={controls} onChange={setControls} workerOptions={workers}
        onReset={() => setControls(PORTFOLIO_LIST_STATE)} />}
      empty={!loading && portfolios.length === 0 ? (
        <EmptyState art="initiative" title="No Portfolios yet"
          description="A Portfolio is a way to reach a Vision."
          cta={vision ? 'Add Portfolio' : undefined} onCta={vision ? () => onOpen('portfolio-list', { visionId: vision.id, portfolioCreate: true }) : undefined} />
      ) : undefined}>
      <PortfolioTable portfolios={shown} allObjects={allObjects} flat={flat}
        onOpenPortfolio={(id) => onOpen('portfolio', { portfolioId: id, visionId: vision?.id ?? null })}
        onRenamed={() => refetchPortfolios?.()} />
    </ListView>
  );
}

/** Objects in the list table the Element list uses (its Object rows):
 *  Type, Due date, Lead and Progress, edited in place, and the name renamed
 *  with a click on its words. A row opens the Object. A Vision's list and a
 *  Portfolio's Objects tab both draw this. */
export function ObjectTable({ objects, groups, onOpenObject, onChanged, colStorageKey, density }: {
  objects: ClaywareObjectWithChildren[];
  /** How tall a row is (the Display's Compact rows). */
  density?: 'comfortable' | 'compact';
  /** Objects in bands instead (a Portfolio's own, then each Portfolio
   *  inside it), each band with its name and count. */
  groups?: { id: string; name: string; icon?: React.ReactNode; objects: ClaywareObjectWithChildren[] }[];
  onOpenObject: (id: string) => void;
  onChanged: () => void | Promise<void>;
  /** Where its column widths are kept. */
  colStorageKey: string;
}) {
  const { data: workers } = useWorkers();
  const { objectTypes } = useSpaceTypes();
  // The Space's Object fields, as columns the Fields menu adds and shows.
  const fields = useRecordFields('object', { colStorageKey });
  const sections = useMemo<ListSection[]>(
    () => (groups ? groups.map((g) => ({ ...g, elements: [] })) : [{ id: 'objects', name: '', objects, elements: [] }]),
    [groups, objects],
  );
  const update = async (id: string, updates: { name?: string; type?: string | null; due_date?: string | null; lead_id?: string | null }) => {
    try { await updateObject(id, updates); }
    catch (e) { void appDialog.alert(formatError(e)); }
    finally { await onChanged(); }
  };
  return (<>
    <ListTable sections={sections} hideSectionHeaders={!groups} entity="object" colStorageKey={colStorageKey} density={density}
      elementTypes={objectTypes} objectWorkers={workers}
      customColumns={fields.fields}
      onCustomColumnValueChange={fields.setValue}
      onAddColumn={fields.canAdd ? fields.openAddField : undefined}
      onEditColumn={fields.openEditField}
      onSelectObject={onOpenObject}
      onObjectUpdate={update} />
    {fields.fieldDialog}
  </>);
}

/** The Objects a Vision's Portfolios hold (ObjectTable) under the list's header. */
export function ObjectListView({ visionId, onOpen }: { visionId: string | null; onOpen: Open }) {
  const { t } = useI18n();
  const { vision, portfolios, objects, refetchObjects, loading } = useVisionScope(visionId);
  const [controls, setControls] = useListState('activity-objects', OBJECT_LIST_STATE);
  // By Portfolio: one band for each of the Vision's Portfolios, as their tree lists them.
  const portfolioBands = useMemo<PortfolioBand[]>(() => buildPortfolioTree(portfolios)
    .flatMap(function flatten(n): PortfolioNode<PortfolioWithObjects>[] { return [n, ...n.children.flatMap(flatten)]; })
    .map((n) => ({
      id: n.key, name: n.portfolio.name, objectIds: new Set(n.portfolio.objectIds),
      icon: <ItemIcon icon={n.portfolio.icon} color={n.portfolio.color} size={16} fallback={<NavPortfolioIcon size={16} />} />,
    })), [portfolios]);
  const { shown, groups } = useObjectBands(objects, controls, portfolioBands);
  return (
    <ListView vision={vision} title={t('Objects')} onOpen={onOpen}
      controls={<ObjectListControls controls={controls} onChange={setControls} start={OBJECT_LIST_STATE} />}
      empty={!loading && objects.length === 0 ? (
        <EmptyState art="initiative" title="No Objects yet"
          description="An Object holds the Elements of one piece of work. Add one from a Portfolio's page." />
      ) : undefined}>
      <ObjectTable objects={shown} groups={groups} colStorageKey="activity-objects" density={controls.display.density}
        onOpenObject={(id) => onOpen('objects', { objectId: id })} onChanged={refetchObjects} />
    </ListView>
  );
}

const ELEMENT_LIST_SCOPE = 'activity-elements';

/** The Elements of a Vision's Objects, in the list every Element list
 *  uses — filtered, grouped (by Object at first) and sorted from the
 *  header's controls. A row opens the Element. */
export function ElementListView({ visionId, onOpen }: { visionId: string | null; onOpen: Open }) {
  const { t } = useI18n();
  const { vision, objects, refetchObjects, loading } = useVisionScope(visionId);
  const { elementTypes } = useSpaceTypes();
  const [controls, setControls] = useListState(ELEMENT_LIST_SCOPE, DEFAULT_STATE);
  const elements = useMemo(() => objects.flatMap((o) => o.elements ?? []), [objects]);
  // Grouped by Object (the list's first grouping), one band per Object.
  const objectSections = useMemo<ListSection[]>(() => objects
    .filter((o) => (o.elements ?? []).length > 0)
    .map((o) => ({ id: o.id, name: o.name, icon: <ObjectIcon size={18} />, objects: [], elements: o.elements ?? [] })), [objects]);
  return (
    <ListView vision={vision} title={t('Elements')} onOpen={onOpen}
      controls={<ListControls state={controls} onChange={setControls} typeOptions={elementTypes}
        onReset={() => setControls(DEFAULT_STATE)} sortColumnsStorageKey={ELEMENT_LIST_SCOPE} showClosedWindow />}
      empty={!loading && elements.length === 0 ? (
        <EmptyState art="initiative" title="No Elements yet" description="Elements are added inside an Object." />
      ) : undefined}>
      <ElementsList elements={elements} objectSections={objectSections} controls={controls} elementTypes={elementTypes}
        colStorageKey={ELEMENT_LIST_SCOPE}
        onSelectElement={(id) => onOpen('element', { elementId: id })}
        onSelectObject={(id) => onOpen('objects', { objectId: id })}
        onRefresh={async () => { await refetchObjects(); }} />
    </ListView>
  );
}
