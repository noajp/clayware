'use client';

import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Rows3 } from '@/ui/icons';
import { TabBar } from '@/Frame/TabBar';
import { ObjectIcon } from '@/Frame/icons';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { useExplorerData } from '@/Function/shared/ExplorerDataContext';
import { IslandHeader } from '@/Function/shared/MainIsland';
import { ListControls, loadState, saveState, DEFAULT_STATE, type ListControlsState } from '@/Function/shared/listControls';
import { openInApp } from '@/Function/shared/appNavigation';
import { isArchivedObject } from '@/Function/shared/objectArchive';
import { SectionMenuItems } from '@/Function/shared/sectionVisibility';
import { ViewOnlyBadge } from '@/Function/shared/ViewOnlyBadge';
import { AddMenu } from '@/Function/shared/AddMenu';
import { ElementProgressMark } from '@/Function/shared/ElementProgressMark';
import { useObjectSections } from '@/hooks/objectSectionData';
import { WidgetActionSlotProvider, WidgetActionSlotTarget } from '@/Function/widget';
import { ObjectDetailView } from '@/ActivitySpace/execution/object/ObjectDetailView';
import { ObjectActionsMenu } from '@/ActivitySpace/execution/object/ObjectActionsMenu';
import { ArchivedObjectBanner } from '@/ActivitySpace/execution/object/ArchivedObjects';
import { isViewOnly } from '@/ActivitySpace/execution/object/objectAccess';
import { portfolioOfObject } from '@/ActivitySpace/strategy/initiative/initiativeTree';
import { useStrategiesInSpace } from '@/hooks/strategyData';
import { useMyObjectRoles, useMySpaceRoles } from '@/hooks/useMyMemberships';
import { useObjectById } from '@/hooks/useObjectArchive';
import { useSpaceTypes } from '@/hooks/useSpaceTypes';
import { fetchCustomColumnsWithValues } from '@/hooks/useSupabase';
import { useVisions } from '@/hooks/visionData';
import { useCurrentUserId } from '@/providers/authContext';
import type { Json, ObjectTab, ObjectTabType } from '@/types/database';
import type { NavigationState } from '@/types/navigation';

// What a browser remembers of each Object: the tab last open and the tabs
// shown, under the keys it has always had.
const ACTIVE_TAB_PREFIX = 'domain:objectActiveTabType:';
const VISIBLE_TABS_PREFIX = 'domain:objectVisibleTabs:';
const DEFAULT_TABS: ObjectTabType[] = ['overview', 'elements', 'flow'];
const TAB_TITLE: Record<ObjectTabType, string> = {
  summary: 'Dashboard', elements: 'Elements', overview: 'Overview', gantt: 'Timeline', calendar: 'Calendar',
  workers: 'Member', resource: 'Team', note: 'Note', flow: 'Board',
};
// An Object's people are not a tab: they open from its ⋯ menu.
const ALL_TABS: ObjectTabType[] = ['overview', 'elements', 'flow', 'gantt', 'calendar'];
// Tabs that show its Elements through the Elements tab's Filter / Display.
const FILTERED_TABS: ObjectTabType[] = ['elements', 'gantt', 'calendar'];
// Elements are added on these, never on Overview or Member.
const WORK_TABS: ObjectTabType[] = ['elements', 'flow', 'gantt', 'calendar'];

function loadVisibleTabs(key: string, fallback: ObjectTabType[]): ObjectTabType[] {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) as ObjectTabType[] : null;
    const valid = Array.isArray(parsed)
      ? parsed.filter((t): t is ObjectTabType => ALL_TABS.includes(t))
      : [];
    return valid.length > 0 ? Array.from(new Set(valid)) : fallback;
  } catch {
    return fallback;
  }
}

/** An Object's tabs saved before Objects had a Board gain it once, after
 *  Elements; closed after that, it stays closed. */
const BOARD_ADDED_PREFIX = 'domain:objectBoardAdded:';
function withObjectBoardOnce(objectId: string, types: ObjectTabType[]): ObjectTabType[] {
  if (typeof window === 'undefined') return types;
  try {
    const flag = `${BOARD_ADDED_PREFIX}${objectId}`;
    if (window.localStorage.getItem(flag)) return types;
    window.localStorage.setItem(flag, '1');
    if (types.includes('flow')) return types;
    const at = types.indexOf('elements');
    const next = at < 0 ? [...types, 'flow' as ObjectTabType] : [...types.slice(0, at + 1), 'flow' as ObjectTabType, ...types.slice(at + 1)];
    saveVisibleTabs(`${VISIBLE_TABS_PREFIX}${objectId}`, next);
    return next;
  } catch {
    return types;
  }
}

function saveVisibleTabs(key: string, tabs: ObjectTabType[]) {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(key, JSON.stringify(tabs));
}

/** The Object named by the navigation, read from the loaded Objects, or on
 *  its own by id (a link, search, an archived one). The page remembers its
 *  tabs per Object. */
export function ObjectScreen({ navigation, onNavigate, onRefresh, onViewChange, onOpenHere }: {
  navigation: NavigationState;
  onNavigate: (nav: Partial<NavigationState>) => void;
  onRefresh?: () => void;
  /** Switch the open screen — e.g. the Object's Portfolio property opens it. */
  onViewChange?: (view: string) => void;
  /** Open a screen and what it shows in this tab, as one step of its history. */
  onOpenHere?: (view: string, nav?: Partial<NavigationState>) => void;
}) {
  const { objects } = useExplorerData();
  const { t } = useI18n();
  const listed = objects.find((o) => o.id === navigation.objectId) ?? null;
  const byId = useObjectById(navigation.objectId && !listed ? navigation.objectId : null);
  const object = listed ?? byId.object;

  // Neither the list nor a read by id finds it: leave it.
  useEffect(() => {
    if (navigation.objectId && !object && byId.settled) onNavigate({ objectId: null });
  }, [navigation.objectId, object, byId.settled, onNavigate]);

  if (!object) {
    return <div className="flex flex-1 items-center justify-center bg-card text-[13px] text-muted-foreground" role="status">{t('Opening…')}</div>;
  }
  return <ObjectPage key={object.id} object={object} openedFromId={navigation.strategyId ?? null}
    onNavigate={onNavigate} onRefresh={onRefresh} onViewChange={onViewChange} onOpenHere={onOpenHere} />;
}

type ScreenObject = Parameters<typeof ObjectDetailView>[0]['object'];

function ObjectPage({ object, openedFromId, onNavigate, onRefresh, onViewChange, onOpenHere }: {
  object: ScreenObject;
  /** The Portfolio it was opened from. */
  openedFromId: string | null;
  onNavigate: (nav: Partial<NavigationState>) => void;
  onRefresh?: () => void;
  onViewChange?: (view: string) => void;
  onOpenHere?: (view: string, nav?: Partial<NavigationState>) => void;
}) {
  const { t } = useI18n();
  const userId = useCurrentUserId();
  const { data: objectRoles } = useMyObjectRoles(userId);
  const { data: spaceRoles } = useMySpaceRoles(userId);
  const { elementTypes } = useSpaceTypes(object.activity_space_id);
  const path = useObjectPath(object.id, openedFromId, onOpenHere ?? openInApp);

  const { data: fields } = useQuery({
    queryKey: ['custom-columns', 'object', object.id],
    queryFn: () => fetchCustomColumnsWithValues(object.id),
  });
  const objectFields = fields?.filter((field) => field.object_id === object.id);

  // A return to an Object lands on the tab last used there; Overview is only
  // a first visit's default.
  const [active, setActive] = useState<ObjectTabType>(() => {
    const saved = window.localStorage.getItem(`${ACTIVE_TAB_PREFIX}${object.id}`);
    return saved && ALL_TABS.includes(saved as ObjectTabType) ? (saved as ObjectTabType) : 'overview';
  });
  const [stored, setStored] = useState<ObjectTabType[]>(() =>
    withObjectBoardOnce(object.id, loadVisibleTabs(`${VISIBLE_TABS_PREFIX}${object.id}`, DEFAULT_TABS)));
  const selectTab = (type: ObjectTabType) => {
    setActive(type);
    window.localStorage.setItem(`${ACTIVE_TAB_PREFIX}${object.id}`, type);
  };
  const keepTabs = (next: ObjectTabType[]) => {
    setStored(next);
    saveVisibleTabs(`${VISIBLE_TABS_PREFIX}${object.id}`, next);
  };
  const shown: ObjectTabType[] = stored;
  const activeType = shown.includes(active) ? active : shown[0];
  const addTab = (type: ObjectTabType) => {
    if (!stored.includes(type)) keepTabs([...stored, type]);
    selectTab(type);
  };
  const removeTab = (type: ObjectTabType) => {
    const next = stored.filter((s) => s !== type);
    const safe: ObjectTabType[] = next.length > 0 ? next : ['elements'];
    if (activeType === type) selectTab(safe[0]);
    keepTabs(safe);
  };
  const tabs: ObjectTab[] = shown.map((type, i) => ({
    id: `obj-${type}`,
    object_id: object.id,
    tab_type: type,
    title: TAB_TITLE[type],
    content: null as unknown as Json,
    note_id: null,
    order_index: i,
    is_pinned: false,
    created_at: null,
    updated_at: null,
  }));

  // An Element open in the page owns the whole pane: the path and the tabs hide.
  const [elementOpen, setElementOpen] = useState(false);
  const [controls, setControls] = useState<ListControlsState>(() => loadState('object-elements'));
  useEffect(() => { saveState('object-elements', controls); }, [controls]);

  const viewOnly = isViewOnly(object, { objectRoles, spaceRoles });
  // The create button owns an empty Elements tab — one with neither Elements
  // nor sections — so its bar hides; the tabs stay.
  const { data: sectionData } = useObjectSections(object.id);
  const empty = activeType === 'elements' && (object.elements ?? []).length === 0 && sectionData.sections.length === 0;
  const headerActions = (
    <div className="ml-auto flex items-center gap-2">
      {viewOnly ? <ViewOnlyBadge /> : WORK_TABS.includes(activeType) && !empty && (
        <AddMenu items={[
          { id: 'element', label: t('Element'), icon: <ElementProgressMark status="todo" size={14} />,
            onSelect: () => window.dispatchEvent(new CustomEvent('clayware:quick-add-element')) },
          { id: 'section', label: t('Section'), icon: <Rows3 size={14} />,
            onSelect: () => window.dispatchEvent(new CustomEvent('clayware:quick-add-section')) },
        ]} />
      )}
    </div>
  );

  return (
    // This page owns the TabBar (ObjectDetailView is given `hideTabBar`), so
    // the widget + belongs to this tab bar's right end.
    <WidgetActionSlotProvider>
      <div className="flex-1 flex flex-col overflow-hidden bg-card">
        {/* Vision > Portfolio > Object; the Object alone where no Portfolio
            holds it. View names are tabs, not hierarchy. */}
        {!elementOpen && (
          <IslandHeader
            crumbs={[...path, { id: 'object', label: object.name, icon: <ObjectIcon size={12} /> }]}
            menu={<ObjectActionsMenu object={object} onRefresh={onRefresh} onDeleted={() => onNavigate({ objectId: null })}
              extra={<SectionMenuItems page="object" sections={[{ id: 'object-artifacts', label: t('Artifacts') }]} />} />}
            follow={{ kind: 'object', id: object.id }}
            actions={headerActions}
          />
        )}

        {!elementOpen && (
          <TabBar
            tabs={tabs}
            activeTabId={`obj-${activeType}`}
            onTabReorder={(ids) => keepTabs(ids.map((id) => tabs.find((tab) => tab.id === id)!.tab_type))}
            onTabSelect={(id) => { const tab = tabs.find((x) => x.id === id); if (tab) selectTab(tab.tab_type); }}
            onTabClose={(id) => { const tab = tabs.find((x) => x.id === id); if (tab && tab.tab_type !== 'elements') removeTab(tab.tab_type); }}
            canCloseTab={(tab) => tab.tab_type !== 'elements'}
            onTabCreate={addTab}
            createOptions={ALL_TABS}
            createTitle={(type) => TAB_TITLE[type]}
            rightSlot={
              <>
                {FILTERED_TABS.includes(activeType) && (
                  <ListControls
                    state={controls}
                    onChange={setControls}
                    typeOptions={elementTypes}
                    showOwnerFilter={false}
                    onReset={() => setControls(DEFAULT_STATE)}
                    // Same storageKey ObjectDetailView passes down to ListTable
                    // — keeps the toolbar Sort menu in sync with the column arrow.
                    sortColumnsStorageKey={`object:${object.id}`}
                    sortColumnsCustom={objectFields}
                    // Inside one Object, its container grouping is its sections.
                    sectionGrouping
                    showClosedWindow
                  />
                )}
                <WidgetActionSlotTarget className="pr-1" />
              </>
            }
          />
        )}

        {isArchivedObject(object) && !elementOpen && <ArchivedObjectBanner object={object} onDeleted={() => onNavigate({ objectId: null })} />}

        <ObjectDetailView
          object={object}
          onNavigate={onNavigate}
          onRefresh={onRefresh}
          tabTypeOverride={activeType}
          hideTabBar
          hideActionBar={empty}
          onElementDetailChange={setElementOpen}
          onViewTypeChange={addTab}
          onViewChange={onViewChange}
          elementsControls={controls}
        />
      </div>
    </WidgetActionSlotProvider>
  );
}

/** The Vision and the Portfolio an Object sits under, as crumbs: the
 *  Portfolio it was opened from while that still holds it, else the first
 *  that does. Empty when no Portfolio holds it. */
function useObjectPath(objectId: string, openedFromId: string | null, open: (view: string, nav?: Partial<NavigationState>) => void) {
  const { data: portfolios } = useStrategiesInSpace();
  const { data: visions } = useVisions();
  return useMemo(() => {
    const portfolio = portfolioOfObject(portfolios, objectId, openedFromId);
    if (!portfolio) return [];
    const vision = visions.find((v) => v.id === portfolio.vision_id);
    return [
      ...(vision ? [{ id: vision.id, label: vision.name, onClick: () => open('vision', { visionId: vision.id, strategyId: null }) }] : []),
      { id: portfolio.id, label: portfolio.name, onClick: () => open('strategy', { strategyId: portfolio.id, visionId: portfolio.vision_id }) },
    ];
  }, [objectId, openedFromId, portfolios, visions, open]);
}
