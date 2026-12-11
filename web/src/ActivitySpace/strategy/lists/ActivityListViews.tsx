'use client';

import { useEffect, useMemo, useState } from 'react';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { IslandHeader } from '@/Function/shared/MainIsland';
import { DetailPage } from '@/Function/shared/PageHead';
import { ConceptSection, SECTION_CELL, SECTION_NAME } from '@/Function/shared/ConceptSection';
import { ProgressBelt } from '@/Function/shared/ProgressBelt';
import { EmptyState } from '@/Function/shared/EmptyState';
import { completionOf } from '@/Function/shared/completion';
import { DueDateCell, LeadCell } from '@/Function/shared/listTable/cells';
import { ListControls, loadState, saveState, DEFAULT_STATE, type ListControlsState } from '@/Function/shared/listControls';
import { NavStrategyIcon, NavVisionIcon } from '@/Frame/sidebar/NavIcons';
import { ElementIcon, ObjectIcon } from '@/Function/shared/conceptIcons';
import { useWorkspaceActions } from '@/Frame/WorkspaceActionsContext';
import { useActiveSpaceId } from '@/Function/space/activeSpaceStore';
import { useMySpaceIds } from '@/Function/space/mySpaces';
import { objectInSpace } from '@/Function/space/objectInSpace';
import { ElementsList } from '@/ActivitySpace/execution/element/ElementsList';
import { useVisions } from '@/hooks/visionData';
import { useStrategiesInSpace } from '@/hooks/strategyData';
import { useObjects } from '@/hooks/useSupabase';
import { useWorkers } from '@/hooks/teamData';
import { useSpaceTypes } from '@/hooks/useSpaceTypes';
import { siblingOrder } from '../initiative/initiativeTree';
import { PortfolioRow, useWorkersByUser } from '../PortfolioRow';
import type { NavigationState } from '@/types/navigation';
import type { ListSection } from '@/Function/shared/listTable/shared';

// The Space's Activity as four lists, opened from "Your Activity" in the
// sidebar: every Vision, every Portfolio (under its Vision), every Object,
// and every Element in the Space's Objects. A row opens the thing's own page.

/** Opens a screen in this tab, as one step of its history. */
type Open = (view: string, nav: Partial<NavigationState>) => void;

function ListPage({ title, icon, count, actions, children }: {
  title: string; icon: React.ReactNode; count?: number; actions?: React.ReactNode; children: React.ReactNode;
}) {
  return (
    <div className="flex h-full flex-col bg-card">
      <IslandHeader crumbs={[{ id: 'list', label: title, icon }]} count={count} actions={actions} />
      <div className="flex-1 overflow-auto">
        <DetailPage head={null}>{children}</DetailPage>
      </div>
    </div>
  );
}

/** The Objects the active Space can see. */
function useSpaceObjects() {
  const spaceId = useActiveSpaceId();
  const mySpaceIds = useMySpaceIds();
  const { data: explorer, loading } = useObjects();
  const objects = useMemo(() => explorer.objects.filter((o) => objectInSpace(o, spaceId, mySpaceIds)),
    [explorer.objects, spaceId, mySpaceIds]);
  return { objects, loading };
}

/** Every Vision in the Space: its name, how many Portfolios it holds, and
 *  how far the work under them is done. */
export function VisionListView({ onOpen }: { onOpen: Open }) {
  const { t } = useI18n();
  const { openCreate } = useWorkspaceActions();
  const { data: visions, loading } = useVisions();
  const { data: portfolios } = useStrategiesInSpace();
  const { objects } = useSpaceObjects();
  return (
    <ListPage title={t('Visions')} icon={<NavVisionIcon size={14} />} count={visions.length}>
      {!loading && visions.length === 0 ? (
        <EmptyState art="initiative" title="Create your first Vision"
          description="A Vision is what the Space aims to become. Its Portfolios are the ways to get there."
          cta="Create Vision" onCta={() => openCreate('vision')} />
      ) : (
        <ConceptSection page="activity-list" id="list-visions" title={t('Visions')} count={visions.length}
          columns={[{ key: 'portfolios', label: t('Portfolios'), cell: SECTION_CELL.due, inset: true }, { key: 'progress', label: t('Progress'), cell: SECTION_CELL.progress }]}
          addLabel={t('Create Vision')} onAdd={() => openCreate('vision')} empty={visions.length === 0}>
          {(shows) => visions.map((v) => {
            const held = portfolios.filter((p) => p.vision_id === v.id);
            const ids = new Set(held.flatMap((p) => p.objectIds));
            const pct = completionOf(objects.filter((o) => ids.has(o.id)).flatMap((o) => o.elements ?? [])).pct;
            return (
              <div key={v.id} onClick={() => onOpen('vision', { visionId: v.id, strategyId: null })}
                className="@container flex min-h-[2.375rem] cursor-pointer items-center gap-2 rounded-md px-2 py-1 transition-colors hover:bg-muted/40 has-[:focus-visible]:bg-muted/40">
                <span className="flex w-4 shrink-0 items-center justify-center text-muted-foreground"><NavVisionIcon size={16} /></span>
                <button type="button" onClick={(e) => { e.stopPropagation(); onOpen('vision', { visionId: v.id, strategyId: null }); }}
                  className={`${SECTION_NAME} outline-none`}>{v.name}</button>
                {shows('portfolios') && <span className={`${SECTION_CELL.due} px-2 text-[13px] tabular-nums text-muted-foreground`}>{held.length}</span>}
                {shows('progress') && (
                  <span className={`${SECTION_CELL.progress} flex items-center gap-1.5`}>
                    <ProgressBelt value={pct} className="flex-1" />
                    <span className="w-7 shrink-0 text-right text-[11px] tabular-nums text-muted-foreground">{pct}%</span>
                  </span>
                )}
              </div>
            );
          })}
        </ConceptSection>
      )}
    </ListPage>
  );
}

/** Every Portfolio in the Space, under the Vision it belongs to. */
export function PortfolioListView({ onOpen }: { onOpen: Open }) {
  const { t } = useI18n();
  const { data: visions } = useVisions();
  const { data: portfolios, loading } = useStrategiesInSpace();
  const { objects } = useSpaceObjects();
  const byUser = useWorkersByUser();
  const groups = useMemo(() => visions.map((v) => ({
    vision: v,
    portfolios: portfolios.filter((p) => p.vision_id === v.id).sort(siblingOrder),
  })).filter((g) => g.portfolios.length > 0), [visions, portfolios]);
  return (
    <ListPage title={t('Portfolios')} icon={<NavStrategyIcon size={14} />} count={portfolios.length}>
      {!loading && portfolios.length === 0 ? (
        <EmptyState art="initiative" title="No Portfolios yet"
          description="A Portfolio is a way to reach a Vision. Add one from its Vision's page." />
      ) : groups.map(({ vision, portfolios: held }) => (
        <ConceptSection key={vision.id} page="activity-list" id="list-portfolios" title={vision.name} count={held.length}
          columns={[{ key: 'owner', label: t('Owner'), cell: SECTION_CELL.person, inset: true }, { key: 'progress', label: t('Progress'), cell: SECTION_CELL.progress }]}
          addLabel={t('Add Portfolio')} onAdd={() => onOpen('vision', { visionId: vision.id, strategyCreate: true })} empty={false}>
          {(shows) => held.map((p) => (
            <PortfolioRow key={p.id} portfolio={p} objects={objects} shows={shows}
              owner={p.created_by ? byUser.get(p.created_by) : undefined}
              onOpen={() => onOpen('strategy', { strategyId: p.id, visionId: vision.id })} />
          ))}
        </ConceptSection>
      ))}
    </ListPage>
  );
}

/** Every Object in the Space: its lead, its due date and how far its
 *  Elements are done. */
export function ObjectListView({ onOpen }: { onOpen: Open }) {
  const { t } = useI18n();
  const { openCreate } = useWorkspaceActions();
  const { objects, loading } = useSpaceObjects();
  const { data: workers } = useWorkers();
  const sorted = useMemo(() => objects.slice().sort((a, b) => a.name.localeCompare(b.name)), [objects]);
  return (
    <ListPage title={t('Objects')} icon={<ObjectIcon size={14} />} count={objects.length}>
      {!loading && objects.length === 0 ? (
        <EmptyState art="initiative" title="No Objects yet"
          description="An Object holds the Elements of one piece of work." cta="Create Object" onCta={() => openCreate('object')} />
      ) : (
        <ConceptSection page="activity-list" id="list-objects" title={t('Objects')} count={objects.length}
          columns={[{ key: 'due', label: t('Due date'), cell: SECTION_CELL.due, inset: true }, { key: 'lead', label: t('Lead'), cell: SECTION_CELL.person, inset: true }, { key: 'progress', label: t('Progress'), cell: SECTION_CELL.progress }]}
          addLabel={t('Create Object')} onAdd={() => openCreate('object')} empty={objects.length === 0}>
          {(shows) => sorted.map((o) => {
            const pct = completionOf(o.elements ?? []).pct;
            return (
              <div key={o.id} onClick={() => onOpen('objects', { objectId: o.id })}
                className="@container flex min-h-[2.375rem] cursor-pointer items-center gap-2 rounded-md px-2 py-1 transition-colors hover:bg-muted/40 has-[:focus-visible]:bg-muted/40">
                <span className="flex w-4 shrink-0 items-center justify-center text-muted-foreground"><ObjectIcon size={16} /></span>
                <button type="button" onClick={(e) => { e.stopPropagation(); onOpen('objects', { objectId: o.id }); }}
                  className={`${SECTION_NAME} outline-none`}>{o.name}</button>
                {shows('due') && <div className={SECTION_CELL.due} onClick={(e) => e.stopPropagation()}><DueDateCell obj={o} /></div>}
                {shows('lead') && <div className={SECTION_CELL.person} onClick={(e) => e.stopPropagation()}><LeadCell obj={o} workers={workers} /></div>}
                {shows('progress') && (
                  <span className={`${SECTION_CELL.progress} flex items-center gap-1.5`}>
                    <ProgressBelt value={pct} className="flex-1" />
                    <span className="w-7 shrink-0 text-right text-[11px] tabular-nums text-muted-foreground">{pct}%</span>
                  </span>
                )}
              </div>
            );
          })}
        </ConceptSection>
      )}
    </ListPage>
  );
}

const ELEMENT_LIST_SCOPE = 'activity-elements';

/** Every Element in the Space's Objects, in the list every Element list
 *  uses — filtered, grouped (by Object at first) and sorted from the
 *  header's controls. A row opens the Element. */
export function ElementListView({ onOpen }: { onOpen: Open }) {
  const { t } = useI18n();
  const { objects, loading } = useSpaceObjects();
  const { refetch } = useObjects();
  const { elementTypes } = useSpaceTypes();
  const [controls, setControls] = useState<ListControlsState>(() => loadState(ELEMENT_LIST_SCOPE));
  useEffect(() => { saveState(ELEMENT_LIST_SCOPE, controls); }, [controls]);
  const elements = useMemo(() => objects.flatMap((o) => o.elements ?? []), [objects]);
  // Grouped by Object (the list's first grouping), one band per Object.
  const objectSections = useMemo<ListSection[]>(() => objects
    .filter((o) => (o.elements ?? []).length > 0)
    .slice().sort((a, b) => a.name.localeCompare(b.name))
    .map((o) => ({ id: o.id, name: o.name, icon: <ObjectIcon size={16} />, objects: [], elements: o.elements ?? [] })), [objects]);
  return (
    <div className="flex h-full flex-col bg-card">
      <IslandHeader crumbs={[{ id: 'list', label: t('Elements'), icon: <ElementIcon size={14} /> }]} count={elements.length}
        actions={<ListControls state={controls} onChange={setControls} typeOptions={elementTypes}
          onReset={() => setControls(DEFAULT_STATE)} sortColumnsStorageKey={ELEMENT_LIST_SCOPE} showClosedWindow />} />
      {!loading && elements.length === 0 ? (
        <EmptyState art="initiative" title="No Elements yet" description="Elements are added inside an Object." />
      ) : (
        <div className="flex-1 overflow-auto">
          <ElementsList elements={elements} objectSections={objectSections} controls={controls} elementTypes={elementTypes}
            colStorageKey={ELEMENT_LIST_SCOPE}
            onSelectElement={(id) => onOpen('element', { elementId: id })}
            onSelectObject={(id) => onOpen('objects', { objectId: id })}
            onRefresh={async () => { await refetch(); }} />
        </div>
      )}
    </div>
  );
}
