'use client';

import { useEffect, useMemo, useState } from 'react';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { IslandHeader } from '@/Function/shared/MainIsland';
import { EmptyState } from '@/Function/shared/EmptyState';
import { completionOf } from '@/Function/shared/completion';
import { ItemIcon } from '@/Function/shared/itemIcon/ItemIcon';
import { WorkerAvatar } from '@/Function/shared/WorkerAvatar';
import { appDialog } from '@/Function/shared/appDialogStore';
import { formatError } from '@/Function/shared/formatError';
import { ListTable } from '@/Function/shared/listTable/ListTable';
import type { ListSection, PortfolioListRow } from '@/Function/shared/listTable/shared';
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

/** A list as a tab: the header, then the strip of views under it — the one
 *  an Object's and a Portfolio's pages have — with the list's Filter /
 *  Display at its right end, then the list (or what to say when there is
 *  nothing to list). Every Vision list is one. */
function ListTabView({ vision, title, tab, onOpen, controls, empty, children }: {
  vision: { id: string; name: string } | null; title: string; onOpen: Open;
  /** The tab's name: every one of a kind under the Vision ("All Objects"). */
  tab: string;
  controls: React.ReactNode;
  /** Shown instead of the list when there is nothing in it at all. */
  empty?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="flex h-full flex-col bg-card">
      <ListHeader vision={vision} title={title} onOpen={onOpen} />
      <ViewTabs tabs={[{ id: 'list', label: tab }]} active="list" onSelect={() => {}} label={title} actions={controls} />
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

/** Portfolios in the list table the Element and Object lists use: the
 *  Portfolios inside one step in under it, as their tree holds them (or,
 *  `flat`, side by side in the order given), then Lead, Progress and the
 *  Space's Portfolio fields. The name is renamed with a click on its words;
 *  the rest of a row opens the Portfolio. */
function PortfolioTable({ portfolios, all, allObjects, onOpenPortfolio, onRenamed, flat, colStorageKey }: {
  portfolios: PortfolioWithObjects[];
  /** Every Portfolio of the Vision, filtered out or not: whom a row sits inside. */
  all: readonly PortfolioWithObjects[];
  allObjects: readonly ClaywareObjectWithChildren[];
  onOpenPortfolio: (id: string) => void;
  onRenamed?: () => void | Promise<void>;
  /** In the order given, side by side, instead of as their tree (a list ordered by name or time). */
  flat?: boolean;
  /** Where its column widths and choices are kept. */
  colStorageKey: string;
}) {
  const byUser = useWorkersByUser();
  // The Space's Portfolio fields, as columns the Fields menu adds and shows.
  const fields = useRecordFields('portfolio', { colStorageKey });
  const sections = useMemo<ListSection[]>(() => {
    // Whom each sits inside, outermost first (by its first holder, as the tree places it).
    const byId = new Map(all.map((p) => [p.id, p]));
    const pathOf = (p: PortfolioWithObjects): string[] => {
      const out: string[] = [];
      const seen = new Set([p.id]);
      let next = p.parentIds.find((id) => byId.has(id));
      while (next && !seen.has(next)) {
        seen.add(next);
        const parent = byId.get(next)!;
        out.unshift(parent.name);
        next = parent.parentIds.find((id) => byId.has(id));
      }
      return out;
    };
    // In the tree, each row learns which levels' guide lines run on past it
    // (a level runs on while rows remain at it) and whether any sit inside it.
    type Placed = { node: PortfolioNode<PortfolioWithObjects>; guides?: boolean[] };
    const placed: Placed[] = [];
    if (flat) for (const p of portfolios) placed.push({ node: { portfolio: p, depth: 0, key: p.id, children: [] } });
    else {
      const walk = (list: PortfolioNode<PortfolioWithObjects>[], above: boolean[]) => list.forEach((n, i) => {
        const runsOn = i < list.length - 1;
        placed.push({ node: n, guides: n.depth > 0 ? [...above, runsOn] : [] });
        walk(n.children, n.depth > 0 ? [...above, runsOn] : []);
      });
      walk(buildPortfolioTree(portfolios), []);
    }
    const rows: PortfolioListRow[] = placed.map(({ node: { portfolio: p, depth, key, children }, guides }) => {
      const ids = new Set(p.objectIds);
      const lead = (p.created_by ? byUser.get(p.created_by) : undefined) ?? null;
      return {
        id: p.id, key, name: p.name, icon: p.icon ?? null, color: p.color ?? null, depth,
        // Standing on its own (side by side, or its holder filtered out),
        // whom it sits inside is said before its name; in the tree the lines say it.
        path: pathOf(p), guides, hasChildren: !flat && children.length > 0,
        description: p.description,
        progress: completionOf(allObjects.filter((o) => ids.has(o.id)).flatMap((o) => o.elements ?? [])).pct,
        lead, leadName: lead?.name ?? null, activity_space_id: p.activity_space_id ?? null,
        created_at: p.created_at, updated_at: p.updated_at,
      };
    });
    return [{ id: 'portfolios', name: '', objects: [], portfolios: rows }];
  }, [portfolios, all, allObjects, byUser, flat]);
  const rename = async (id: string, name: string) => {
    try { await updatePortfolio(id, { name }); }
    catch (e) { void appDialog.alert(formatError(e)); }
    finally { await onRenamed?.(); }
  };
  return (<>
    <ListTable sections={sections} hideSectionHeaders entity="portfolio" colStorageKey={colStorageKey}
      customColumns={fields.fields}
      onCustomColumnValueChange={fields.setValue}
      onAddColumn={fields.canAdd ? fields.openAddField : undefined}
      onEditColumn={fields.openEditField}
      onSelectObject={onOpenPortfolio}
      onPortfolioRename={rename} />
    {fields.fieldDialog}
  </>);
}

/** A Vision's Portfolios (PortfolioTable) under the list's header. */
export function PortfolioListView({ visionId, onOpen }: { visionId: string | null; onOpen: Open }) {
  const { t } = useI18n();
  const { vision, portfolios, allObjects, refetchPortfolios, loading } = useVisionScope(visionId);
  const { data: workers } = useWorkers();
  const [controls, setControls] = useListState('all-portfolios', PORTFOLIO_LIST_STATE);
  const userOf = useMemo(() => new Map(workers.filter((w) => w.user_id).map((w) => [w.id, w.user_id as string])), [workers]);
  const { filter, display } = controls;
  // Side by side at first; grouped by Portfolio, each stands under the one that holds it.
  const flat = display.groupBy !== 'portfolio';
  const shown = useMemo(() => {
    const kept = applyPortfolioFilter(portfolios, filter, userOf);
    return flat ? orderRows(kept, display) : kept;
  }, [portfolios, filter, display, flat, userOf]);
  return (
    <ListTabView vision={vision} title={t('Portfolio')} tab="All Portfolios" onOpen={onOpen}
      controls={<ListControls entity="portfolio" state={controls} onChange={setControls} workerOptions={workers}
        onReset={() => setControls(PORTFOLIO_LIST_STATE)} />}
      empty={!loading && portfolios.length === 0 ? (
        <EmptyState art="initiative" title="No Portfolios yet"
          description="A Portfolio is a way to reach a Vision."
          cta={vision ? 'Add Portfolio' : undefined} onCta={vision ? () => onOpen('portfolio-list', { visionId: vision.id, portfolioCreate: true }) : undefined} />
      ) : undefined}>
      <PortfolioTable portfolios={shown} all={portfolios} allObjects={allObjects} flat={flat} colStorageKey="activity-portfolios"
        onOpenPortfolio={(id) => onOpen('portfolio', { portfolioId: id, visionId: vision?.id ?? null })}
        onRenamed={() => refetchPortfolios?.()} />
    </ListTabView>
  );
}

/** Objects in the list table the Element list uses (its Object rows):
 *  Type, Due date, Lead and Progress, edited in place, and the name renamed
 *  with a click on its words. A row opens the Object. A Vision's list and a
 *  Portfolio's Objects tab both draw this. */
export function ObjectTable({ objects, groups, onOpenObject, onChanged, colStorageKey, density, rowMenu }: {
  objects: ClaywareObjectWithChildren[];
  /** The host's items for a row's right-click menu, given the band it is in. */
  rowMenu?: (obj: ClaywareObjectWithChildren, section: ListSection) => React.ReactNode;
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
      objectRowMenu={rowMenu}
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
    <ListTabView vision={vision} title={t('Objects')} tab="All Objects" onOpen={onOpen}
      controls={<ObjectListControls controls={controls} onChange={setControls} start={OBJECT_LIST_STATE} />}
      empty={!loading && objects.length === 0 ? (
        <EmptyState art="initiative" title="No Objects yet"
          description="An Object holds the Elements of one piece of work. Add one from a Portfolio's page." />
      ) : undefined}>
      <ObjectTable objects={shown} groups={groups} colStorageKey="activity-objects" density={controls.display.density}
        onOpenObject={(id) => onOpen('objects', { objectId: id })} onChanged={refetchObjects} />
    </ListTabView>
  );
}

const ELEMENT_LIST_SCOPE = 'activity-elements';
/** All Elements start side by side, not banded by Object. Kept under its own
 *  name: a choice kept before this start was the old one, not the person's. */
const ELEMENT_CONTROLS_SCOPE = 'all-elements';
const ALL_ELEMENTS_STATE: ListControlsState = { ...DEFAULT_STATE, display: { ...DEFAULT_STATE.display, groupBy: 'none' } };

/** The Elements of a Vision's Objects, in the list every Element list
 *  uses — filtered, grouped (by Object at first) and sorted from the
 *  header's controls. A row opens the Element. */
export function ElementListView({ visionId, onOpen }: { visionId: string | null; onOpen: Open }) {
  const { t } = useI18n();
  const { vision, objects, refetchObjects, loading } = useVisionScope(visionId);
  const { elementTypes } = useSpaceTypes();
  const [controls, setControls] = useListState(ELEMENT_CONTROLS_SCOPE, ALL_ELEMENTS_STATE);
  const elements = useMemo(() => objects.flatMap((o) => o.elements ?? []), [objects]);
  // Grouped by Object (the list's first grouping), one band per Object.
  const objectSections = useMemo<ListSection[]>(() => objects
    .filter((o) => (o.elements ?? []).length > 0)
    .map((o) => ({ id: o.id, name: o.name, icon: <ObjectIcon size={18} />, objects: [], elements: o.elements ?? [] })), [objects]);
  return (
    <ListTabView vision={vision} title={t('Elements')} tab="All Elements" onOpen={onOpen}
      controls={<ListControls state={controls} onChange={setControls} typeOptions={elementTypes}
        onReset={() => setControls(ALL_ELEMENTS_STATE)} sortColumnsStorageKey={ELEMENT_LIST_SCOPE} showClosedWindow />}
      empty={!loading && elements.length === 0 ? (
        <EmptyState art="initiative" title="No Elements yet" description="Elements are added inside an Object." />
      ) : undefined}>
      <ElementsList elements={elements} objectSections={objectSections} controls={controls} elementTypes={elementTypes}
        colStorageKey={ELEMENT_LIST_SCOPE}
        onSelectElement={(id) => onOpen('element', { elementId: id })}
        onSelectObject={(id) => onOpen('objects', { objectId: id })}
        onRefresh={async () => { await refetchObjects(); }} />
    </ListTabView>
  );
}
