'use client';

import { Button } from '@/ui/button';

import { useExplorerData } from '@/Function/shared/ExplorerDataContext';

import { useQuery } from '@tanstack/react-query';
import { fetchCustomColumnsWithValues } from '@/hooks/useSupabase';

import { useState, useEffect, useMemo, type ReactNode } from 'react';
import { ObjectSidePanel } from '@/ActivitySpace/execution/object/ObjectSidePanel';
import { addObjectDependency, removeObjectDependency, useObjectDependencies, setObjectDependencyKind } from '@/hooks/objectDependencyData';
import { asDependencyKind, dependencyConflicts, linkWouldLoop } from '@/Function/shared/objectDependencyModel';
import { Plus, Settings } from '@/ui/icons';
import { TabBar } from '@/Frame/TabBar';
import type { ObjectTab, ObjectTabType, Json } from '@/types/database';
import type { ClaywareObjectWithChildren, ElementWithDetails } from '@/hooks/useSupabase';
import { updateObject, usePhases, useObjectMilestones } from '@/hooks/useSupabase';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { useStrategiesInSpace } from '@/hooks/strategyData';
import { useVisions } from '@/hooks/visionData';
import { portfolioOfObject } from '@/ActivitySpace/strategy/initiative/initiativeTree';
import { useWorkspaceActions } from '@/Frame/WorkspaceActionsContext';
import type { NavigationState } from '@/types/navigation';
import { ObjectDetailView } from '@/ActivitySpace/execution/object/ObjectDetailView';
import { ObjectActionsMenu } from '@/ActivitySpace/execution/object/ObjectActionsMenu';
import { ArchivedObjectBanner } from '@/ActivitySpace/execution/object/ArchivedObjects';
import { isArchivedObject } from '@/Function/shared/objectArchive';
import { useObjectById } from '@/hooks/useObjectArchive';
import { ObjListView, findObjectInExplorerData, collectAllElements } from '@/ActivitySpace/execution/object/ObjectsView';
import {
  ListControls,
  loadState,
  saveState,
  DEFAULT_STATE,
  type ListControlsState,
} from '@/Function/shared/listControls';
import { DomainOverview } from './DomainOverview';
import { DomainNote } from './DomainNote';
import { NEW_DOMAIN_NOTEBOOK } from '@/ActivitySpace/artifacts/notebook/NotebookList';
import { DomainMembers } from './DomainMembers';
import { HomeView } from '@/ActivitySpace/home/HomeView';
import { WidgetActionSlotProvider, WidgetActionSlotTarget } from '@/Function/widget';
import { ObjectBoard, type BoardObject } from '@/ActivitySpace/execution/chain/ObjectBoard';
import { BoardOrientationToggle, useBoardOrientation } from '@/Function/shared/boardOrientation';
import { ElementDrilldown } from '@/ActivitySpace/execution/element/ElementDrilldown';
import { ObjectIcon } from '@/Frame/icons';
import { IslandHeader } from '@/Function/shared/MainIsland';
import { ActionsButton } from '@/Function/shared/ActionMenus';
import { SectionMenuItems, useSectionItems } from '@/Function/shared/sectionVisibility';
import { openDomainSettings, openInApp } from '@/Function/shared/appNavigation';
import { useDomains } from '@/hooks/useSupabase';
import { useSustainmentDomains } from '@/hooks/useSustainmentDomains';
import { useCurrentUserId } from '@/providers/authContext';
import { useDomainRole } from '@/hooks/domainData';
import { useMyObjectMemberships } from '@/hooks/useMyMemberships';
import { isViewOnly } from '@/ActivitySpace/execution/object/objectAccess';
import { ViewOnlyBadge } from '@/Function/shared/ViewOnlyBadge';
import dynamic from 'next/dynamic';

// The Gantt / Calendar / Resource / Custom tabs are split out of this view's
// chunk and fetched only when one of those tabs is opened.
function TabLoading() {
  const { t } = useI18n();
  return <div className="flex-1 flex items-center justify-center text-[13px] text-muted-foreground">{t('Loading…')}</div>;
}
const GanttView = dynamic(() => import('@/ActivitySpace/execution/element/gantt').then((m) => m.GanttView), { ssr: false, loading: () => <TabLoading /> });
const CalendarView = dynamic(() => import('@/ActivitySpace/calendar/CalendarView').then((m) => m.CalendarView), { ssr: false, loading: () => <TabLoading /> });
const ResourceView = dynamic(() => import('@/ActivitySpace/people/workload/ResourceView').then((m) => m.ResourceView), { ssr: false, loading: () => <TabLoading /> });


// Per-Domain — each Domain remembers its own active tab + visible tabs (keyed
// by Domain id). Previously these were single global keys, which made every
// Domain share one view choice (switch one to Timeline → all show Timeline).
const DOMAIN_TAB_PREFIX = 'domain:activeTabType:';
const DOMAIN_VISIBLE_TABS_PREFIX = 'domain:visibleTabs:';
const OBJECT_TAB_PREFIX = 'domain:objectActiveTabType:';
const OBJECT_VISIBLE_TABS_PREFIX = 'domain:objectVisibleTabs:';
const DEFAULT_DOMAIN_TAB: ObjectTabType = 'overview';
// A Domain always has its Overview, its Board and its Team; other views are added.
const DEFAULT_DOMAIN_TAB_TYPES: ObjectTabType[] = ['overview', 'elements', 'flow', 'gantt', 'workers'];
const DEFAULT_OBJECT_TAB_TYPES: ObjectTabType[] = ['overview', 'elements', 'flow'];
const VIEW_META: Record<ObjectTabType, { domainTitle: string; objectTitle: string }> = {
  summary: { domainTitle: 'Dashboard', objectTitle: 'Dashboard' },
  elements: { domainTitle: 'Objects', objectTitle: 'Elements' },
  overview: { domainTitle: 'Overview', objectTitle: 'Overview' },
  gantt: { domainTitle: 'Timeline', objectTitle: 'Timeline' },
  calendar: { domainTitle: 'Calendar', objectTitle: 'Calendar' },
  // Resource and Workers are one view: Team.
  workers: { domainTitle: 'Member', objectTitle: 'Member' },
  resource: { domainTitle: 'Team', objectTitle: 'Team' },
  note: { domainTitle: 'Note', objectTitle: 'Note' },
  flow: { domainTitle: 'Board', objectTitle: 'Board' },
};
const ALL_TAB_TYPES: ObjectTabType[] = ['overview', 'elements', 'flow', 'gantt', 'calendar', 'resource', 'workers'];
// The two screens a Domain is read on. Its own page is about the Domain:
// what it is, its Note, who is in it. The Objects screen is the work: the
// Objects as a list, a Board and a Timeline.
const DOMAIN_PAGE_TABS: ObjectTabType[] = ['overview', 'note', 'workers'];
const OBJECTS_PAGE_DEFAULT_TABS: ObjectTabType[] = ['elements', 'flow', 'gantt'];
const OBJECTS_PAGE_CREATE_TABS: ObjectTabType[] = ['elements', 'flow', 'gantt', 'calendar'];
const NO_CREATE_TABS: ObjectTabType[] = [];
const OBJECT_CREATE_TAB_TYPES: ObjectTabType[] = ALL_TAB_TYPES;
// Object tabs that show its Elements through the Elements tab's Filter / Display.
const OBJECT_FILTERED_TABS: ObjectTabType[] = ['elements', 'gantt', 'calendar'];

function titleForTab(type: ObjectTabType, objectScoped: boolean): string {
  const meta = VIEW_META[type];
  return objectScoped ? meta.objectTitle : meta.domainTitle;
}

function loadVisibleTabs(key: string, fallback: ObjectTabType[]): ObjectTabType[] {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) as ObjectTabType[] : null;
    const valid = Array.isArray(parsed)
      ? parsed.filter((t): t is ObjectTabType => ALL_TAB_TYPES.includes(t))
      : [];
    return valid.length > 0 ? Array.from(new Set(valid)) : fallback;
  } catch {
    return fallback;
  }
}

/** An Object's tabs saved before Objects had a Board gain it once, after
 *  Elements; closed after that, it stays closed. */
const OBJECT_BOARD_ADDED_PREFIX = 'domain:objectBoardAdded:';
function withObjectBoardOnce(objectId: string, types: ObjectTabType[]): ObjectTabType[] {
  if (typeof window === 'undefined') return types;
  try {
    const flag = `${OBJECT_BOARD_ADDED_PREFIX}${objectId}`;
    if (window.localStorage.getItem(flag)) return types;
    window.localStorage.setItem(flag, '1');
    if (types.includes('flow')) return types;
    const at = types.indexOf('elements');
    const next = at < 0 ? [...types, 'flow' as ObjectTabType] : [...types.slice(0, at + 1), 'flow' as ObjectTabType, ...types.slice(at + 1)];
    saveVisibleTabs(`${OBJECT_VISIBLE_TABS_PREFIX}${objectId}`, next);
    return next;
  } catch {
    return types;
  }
}

/** The Domain's own tabs lead — Overview, the Objects list, Board, Gantt,
 *  Team — whatever else was added. */
function withDomainTabs(types: ObjectTabType[]): ObjectTabType[] {
  // Resource is Team now.
  return [...DEFAULT_DOMAIN_TAB_TYPES, ...types.filter((t) => !DEFAULT_DOMAIN_TAB_TYPES.includes(t) && t !== 'resource')];
}

function saveVisibleTabs(key: string, tabs: ObjectTabType[]) {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(key, JSON.stringify(tabs));
}

interface DomainViewProps {
  navigation: NavigationState;
  onNavigate: (nav: Partial<NavigationState>) => void;
  onRefresh?: () => void;
  /** Which screen this is: the Domain's own page, or its Objects. */
  surface: 'domain' | 'objects';
  activeDomainId?: string | null;
  /** Switch the active top-level activity — e.g. the Object Overview's
   *  "Strategy" property row jumps out to the Strategy surface. */
  onViewChange?: (view: string) => void;
  /** Open a screen and what it shows in this tab, as one step of its history. */
  onOpenHere?: (view: string, nav?: Partial<NavigationState>) => void;
}

/**
 * Domain-level shell for the Domain activity. Renders a single TabBar at
 * the top whose choice persists across Object navigations — Overview, List,
 * Calendar, etc. are now Domain-scoped views, with the same tab choice
 * carrying through when the user drills into a specific Object.
 */
export function DomainView({ navigation, onNavigate, onRefresh, activeDomainId, onViewChange, onOpenHere, surface }: DomainViewProps) {
  const explorerData = useExplorerData();
  const { t } = useI18n();
  // The Domain page's sections, listed in its "…" to show one hidden from its own.
  const domainSectionItems = useSectionItems('domain', [{ id: 'domain-artifacts', label: t('Artifacts') }]);
  const { openCreate } = useWorkspaceActions();
  const userId = useCurrentUserId();
  const domainRole = useDomainRole(activeDomainId ?? null);
  const { data: myObjectMemberships } = useMyObjectMemberships(userId);
  const { guestDomains } = useDomains();
  const { data: domains } = useSustainmentDomains();
  const activeDomain = useMemo(
    () => (activeDomainId ? [...domains, ...guestDomains].find(d => d.id === activeDomainId) ?? null : null),
    [domains, guestDomains, activeDomainId],
  );
  // Domain tab choice persists in localStorage; Object tab choice is per
  // Object and remembered the same way — a return to an Object lands on
  // the tab last used there (Overview is only a first visit's default).
  const domainKey = activeDomainId ?? 'none';
  const [domainActiveType, setDomainActiveType] = useState<ObjectTabType>(() => {
    if (typeof window === 'undefined') return DEFAULT_DOMAIN_TAB;
    const saved = window.localStorage.getItem(`${DOMAIN_TAB_PREFIX}${activeDomainId ?? 'none'}`);
    return saved && (ALL_TAB_TYPES.includes(saved as ObjectTabType) || saved === 'note') ? (saved as ObjectTabType) : DEFAULT_DOMAIN_TAB;
  });
  const [objectActiveType, setObjectActiveType] = useState<ObjectTabType>('overview');
  const [domainVisibleTypes, setDomainVisibleTypes] = useState<ObjectTabType[]>(() =>
    withDomainTabs(loadVisibleTabs(`${DOMAIN_VISIBLE_TABS_PREFIX}${activeDomainId ?? 'none'}`, DEFAULT_DOMAIN_TAB_TYPES))
  );
  const [objectVisibleTypesById, setObjectVisibleTypesById] = useState<Record<string, ObjectTabType[]>>({});

  // Reload this Domain's tab state when the active Domain changes — each Domain
  // keeps its own active tab + visible tabs (no shared global view choice).
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const saved = window.localStorage.getItem(`${DOMAIN_TAB_PREFIX}${domainKey}`);
    setDomainActiveType(saved && (ALL_TAB_TYPES.includes(saved as ObjectTabType) || saved === 'note') ? (saved as ObjectTabType) : DEFAULT_DOMAIN_TAB);
    setDomainVisibleTypes(withDomainTabs(loadVisibleTabs(`${DOMAIN_VISIBLE_TABS_PREFIX}${domainKey}`, DEFAULT_DOMAIN_TAB_TYPES)));
  }, [domainKey]);

  // An entry point that promised a landing (the sidebar's Domain / Objects
  // rows) rides in on the navigation as landOnTab. Apply it to this Domain
  // once — it becomes the remembered tab, like a tab click — then clear
  // the request so later mounts show the remembered tab, not the promise.
  // Applied during render (the shell's own adjust-during-render pattern);
  // the effect below only clears the request through the parent.
  const landOnTab = navigation.landOnTab ?? null;
  const [landedTab, setLandedTab] = useState<ObjectTabType | null>(null);
  if (!landOnTab && landedTab) setLandedTab(null);
  if (landOnTab && !landedTab) {
    setLandedTab(landOnTab);
    setDomainActiveType(landOnTab);
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(`${DOMAIN_TAB_PREFIX}${domainKey}`, landOnTab);
    }
  }
  useEffect(() => {
    if (landOnTab) onNavigate({ landOnTab: null });
  }, [landOnTab, onNavigate]);

  useEffect(() => {
    if (!navigation.objectId || typeof window === 'undefined') return;
    const saved = window.localStorage.getItem(`${OBJECT_TAB_PREFIX}${navigation.objectId}`);
    setObjectActiveType(saved && ALL_TAB_TYPES.includes(saved as ObjectTabType) ? (saved as ObjectTabType) : 'overview');
  }, [navigation.objectId]);

  const listedObject = navigation.objectId
    ? findObjectInExplorerData(explorerData, navigation.objectId)
    : null;
  // Lists leave archived Objects out; an Object opened by id (a link, search,
  // the Archived list) is read on its own.
  const byId = useObjectById(navigation.objectId && !listedObject ? navigation.objectId : null);
  const selectedObject = listedObject ?? byId.object;

  const objectPath = useObjectPath(selectedObject?.id ?? null, navigation.strategyId ?? null, onOpenHere ?? openInApp);

  const fieldQuery = useQuery({
    queryKey: ['custom-columns', 'object', selectedObject?.id ?? ''],
    queryFn: () => fetchCustomColumnsWithValues(selectedObject!.id),
    enabled: !!selectedObject,
  });
  const objectFields = fieldQuery.data?.filter((field) => field.object_id === selectedObject?.id);

  const onDomainPage = surface === 'domain' && !selectedObject;
  const onObjectsPage = surface === 'objects' && !selectedObject;
  const setActiveTypeOnly = (t: ObjectTabType) => {
    if (selectedObject) {
      setObjectActiveType(t);
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(`${OBJECT_TAB_PREFIX}${selectedObject.id}`, t);
      }
      return;
    }
    setDomainActiveType(t);
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(`${DOMAIN_TAB_PREFIX}${domainKey}`, t);
    }
  };

  const rawVisibleTabTypes = selectedObject
    ? (objectVisibleTypesById[selectedObject.id] ?? DEFAULT_OBJECT_TAB_TYPES).map((t) => (t === 'resource' ? 'workers' : t))
      .filter((t, i, all) => all.indexOf(t) === i)
    : domainVisibleTypes;
  const sanitizedVisibleTabTypes = rawVisibleTabTypes.filter((type) => ALL_TAB_TYPES.includes(type));
  const baseTabTypes = sanitizedVisibleTabTypes.length > 0
    ? sanitizedVisibleTabTypes
    : (selectedObject ? DEFAULT_OBJECT_TAB_TYPES : DEFAULT_DOMAIN_TAB_TYPES);
  const objectsPageTabs = baseTabTypes.filter((type) => !DOMAIN_PAGE_TABS.includes(type));
  const visibleTabTypes = onDomainPage ? DOMAIN_PAGE_TABS
    : onObjectsPage ? (objectsPageTabs.length > 0 ? objectsPageTabs : OBJECTS_PAGE_DEFAULT_TABS)
    : baseTabTypes;
  // The remembered tab, when this screen has it; otherwise the screen's first.
  const rememberedType = selectedObject ? objectActiveType : domainActiveType;
  const activeType = visibleTabTypes.includes(rememberedType) ? rememberedType : visibleTabTypes[0];

  useEffect(() => {
    if (!selectedObject || objectVisibleTypesById[selectedObject.id]) return;
    const key = `${OBJECT_VISIBLE_TABS_PREFIX}${selectedObject.id}`;
    setObjectVisibleTypesById((prev) => ({
      ...prev,
      [selectedObject.id]: withObjectBoardOnce(selectedObject.id, loadVisibleTabs(key, DEFAULT_OBJECT_TAB_TYPES)),
    }));
  }, [selectedObject, objectVisibleTypesById]);

  const setVisibleTabTypes = (updater: (prev: ObjectTabType[]) => ObjectTabType[]) => {
    if (selectedObject) {
      const key = `${OBJECT_VISIBLE_TABS_PREFIX}${selectedObject.id}`;
      setObjectVisibleTypesById((prev) => {
        const nextTypes = updater(prev[selectedObject.id] ?? DEFAULT_OBJECT_TAB_TYPES);
        saveVisibleTabs(key, nextTypes);
        return { ...prev, [selectedObject.id]: nextTypes };
      });
      return;
    }
    setDomainVisibleTypes((prev) => {
      const nextTypes = updater(prev);
      saveVisibleTabs(`${DOMAIN_VISIBLE_TABS_PREFIX}${domainKey}`, nextTypes);
      return nextTypes;
    });
  };

  const ensureVisibleTab = (type: ObjectTabType) => {
    setVisibleTabTypes((prev) => (prev.includes(type) ? prev : [...prev, type]));
    setActiveTypeOnly(type);
  };

  const removeVisibleTab = (type: ObjectTabType) => {
    setVisibleTabTypes((prev) => {
      const next = prev.filter((t) => t !== type);
      const safe = next.length > 0 ? next : ['elements' as ObjectTabType];
      if (activeType === type) setActiveTypeOnly(safe[0]);
      return safe;
    });
  };

  // True when ObjectDetailView has an Element detail panel open. We hide the
  // Domain-level breadcrumb + TabBar in that mode so the Element detail owns
  // the whole pane (its own back-arrow breadcrumb is enough). The key={...}
  // on ObjectDetailView below ensures the inner detail state resets when
  // the user navigates between Objects, so this flag tracks correctly.
  const [elementDetailOpen, setElementDetailOpen] = useState(false);

  const tabs: ObjectTab[] = useMemo(
    () =>
      visibleTabTypes.map((type, i) => ({
        id: `${selectedObject ? 'obj' : 'domain'}-${type}`,
        object_id: selectedObject ? selectedObject.id : 'domain',
        tab_type: type,
        title: titleForTab(type, !!selectedObject),
        content: null as unknown as Json,
        note_id: null,
        order_index: i,
        is_pinned: false,
        created_at: null,
        updated_at: null,
      })),
    [visibleTabTypes, selectedObject],
  );

  const effectiveActiveType: ObjectTabType = useMemo(() => {
    if (visibleTabTypes.includes(activeType)) return activeType;
    return visibleTabTypes[0] ?? 'elements';
  }, [visibleTabTypes, activeType]);

  const activeTabId = tabs.find(t => t.tab_type === effectiveActiveType)?.id ?? tabs[0].id;

  // Stale objectId guard — clear once neither the list nor a read by id finds the Object
  useEffect(() => {
    if (navigation.objectId && !selectedObject && byId.settled) {
      onNavigate({ objectId: null });
    }
  }, [navigation.objectId, selectedObject, byId.settled, onNavigate]);

  const allDomainElements = useMemo(
    () => [...collectAllElements(explorerData.objects), ...(explorerData.rootElements ?? [])],
    [explorerData],
  );

  // time. `objListControls` filters the Object table at the Domain root;
  // `objectElementsControls` filters Elements inside a selected Object
  // so the Filter / Display buttons also surface in the Object-detail
  // Elements tab, matching the sidebar Elements view.
  const [objListControls, setObjListControls] = useState<ListControlsState>(() => loadState('domain-objects'));
  useEffect(() => { saveState('domain-objects', objListControls); }, [objListControls]);
  const [objectElementsControls, setObjectElementsControls] = useState<ListControlsState>(() => loadState('object-elements'));
  useEffect(() => { saveState('object-elements', objectElementsControls); }, [objectElementsControls]);

  // Inside an Object, Calendar / Gantt narrow by the same Element
  // controls as the Elements tab, so the buttons follow them there.
  const showsElementControls = selectedObject
    ? OBJECT_FILTERED_TABS.includes(effectiveActiveType)
    : effectiveActiveType === 'elements';
  const objListControlsNode = showsElementControls
    ? selectedObject
      ? (
          <ListControls
            state={objectElementsControls}
            onChange={setObjectElementsControls}
            typeOptions={activeDomain?.element_types ?? []}
            showOwnerFilter={false}
            onReset={() => setObjectElementsControls(DEFAULT_STATE)}
            // Same storageKey ObjectDetailView passes down to ListTable
            // — keeps the toolbar Sort menu in sync with the column arrow.
            sortColumnsStorageKey={`object:${selectedObject.id}`}
            sortColumnsCustom={objectFields}
            // Inside one Object, grouping by Object is redundant.
            hideObjectGrouping
            showClosedWindow
          />
        )
      : (
          <ListControls
            state={objListControls}
            onChange={setObjListControls}
            typeOptions={activeDomain?.element_types ?? []}
            showOwnerFilter={false}
            onReset={() => setObjListControls(DEFAULT_STATE)}
            sortColumnsStorageKey="domain"
          />
        )
    : null;

  // Empty-state suppression. Two distinct cases, both centred-empty-state:
  //  - Domain has no Objects → hide TabBar + action bar (the Domain root has
  //    nothing to navigate to anyway).
  //  - Object has no Elements on the Elements tab → hide ObjectDetailView's
  //    action bar so the create CTA owns that area, but KEEP the TabBar
  //    visible so the user can still flip back to Overview.
  const isEmptyDomain = !selectedObject && explorerData.objects.length === 0;
  // A Domain viewer reads; the add controls would only be refused.
  const viewOnly = isViewOnly(domainRole.data, myObjectMemberships, selectedObject?.id);
  const isEmptyObjectElements =
    !!selectedObject && effectiveActiveType === 'elements' && (selectedObject.elements ?? []).length === 0;
  const hideTabBarChrome = isEmptyDomain;
  const isWorkViewTab = effectiveActiveType === 'elements' || effectiveActiveType === 'flow' || effectiveActiveType === 'gantt' || effectiveActiveType === 'calendar';
  const headerActions = viewOnly ? (
    <div className="ml-auto flex items-center gap-2 pr-2"><ViewOnlyBadge /></div>
  ) : selectedObject ? (
    <div className="ml-auto flex items-center gap-2">
      {/* Elements are added on work tabs (Elements / Board / Timeline / Calendar), never on Overview or Member. */}
      {isWorkViewTab && !isEmptyObjectElements && (
        <Button variant="primary" size="sm" type="button"
          onClick={() => window.dispatchEvent(new CustomEvent('clayware:quick-add-element'))}>
          <Plus size={14} />{t('New Element')}
        </Button>
      )}
    </div>
  ) : effectiveActiveType === 'note' ? (
    // The Note tab makes notebooks, not Objects.
    <div className="ml-auto flex items-center gap-2">
      <Button variant="primary" size="sm" type="button"
        onClick={() => window.dispatchEvent(new CustomEvent(NEW_DOMAIN_NOTEBOOK))}>
        <Plus size={14} />{t('New notebook')}
      </Button>
    </div>
  ) : isWorkViewTab && !isEmptyDomain ? (
    // Objects are added on Objects work tabs (List / Board / Timeline / Calendar), never on Domain Overview or Member.
    <div className="ml-auto flex items-center gap-2">
      <Button variant="primary" size="sm" type="button" onClick={() => openCreate('object')}>
        <Plus size={14} />{t('New Object')}
      </Button>
    </div>
  ) : null;

  return (
    // This shell owns the TabBar when an Object is open (ObjectDetailView is
    // given `hideTabBar`), so the widget + belongs to this tab bar's right end.
    <WidgetActionSlotProvider>
    <div className="flex-1 flex flex-col overflow-hidden bg-card">
      {/* Persistent data hierarchy header: Vision > Portfolio > Object, or
          Domain > Objects where no Portfolio holds it.
          View names such as All / Overview / Gantt are tabs, not hierarchy. */}
      {!elementDetailOpen && (
        <HierarchyHeader
          path={objectPath}
          domainName={activeDomain?.name ?? 'Objects'}
          objectName={selectedObject?.name ?? null}
          // The path names where this is: the Domain, then — on the Objects
          // screen — "Objects", then the Object. The Domain opens its own
          // page; "Objects" steps back from an Object to the list.
          onDomainClick={() => { onNavigate({ objectId: null }); onViewChange?.('domain-overview'); }}
          objectsCrumb={surface === 'objects'}
          onObjectsClick={selectedObject ? () => onNavigate({ objectId: null }) : undefined}
          menu={selectedObject ? (
            <ObjectActionsMenu
              object={selectedObject}
              onRefresh={onRefresh}
              onDeleted={() => onNavigate({ objectId: null })}
              extra={<SectionMenuItems page="object" sections={[{ id: 'object-artifacts', label: t('Artifacts') }]} />}
            />
          ) : activeDomain && surface !== 'objects' ? (
            <ActionsButton label={t('Domain actions')} items={[{
              key: 'settings', label: t('Settings'), icon: <Settings size={14} />,
              onSelect: () => openDomainSettings(activeDomain.id),
            }, ...domainSectionItems]} />
          ) : undefined}
          follow={selectedObject ? { kind: 'object', id: selectedObject.id }
            : activeDomain && surface !== 'objects' ? { kind: 'domain', id: activeDomain.id } : undefined}
          actions={headerActions}
        />
      )}

      {!elementDetailOpen && !hideTabBarChrome && (
        <TabBar
          tabs={tabs}
          activeTabId={activeTabId}
          onTabReorder={onDomainPage ? undefined : (ids => setVisibleTabTypes(() => ids.map(id => tabs.find(t => t.id === id)!.tab_type)))}
          onTabSelect={(id) => {
            const t = tabs.find(x => x.id === id);
            if (t) setActiveTypeOnly(t.tab_type);
          }}
          onTabClose={(id) => {
            const t = tabs.find(x => x.id === id);
            if (!t || t.tab_type === 'elements' || onDomainPage) return;
            // The Domain's Overview stays; an Object's can be closed.
            if (!selectedObject && t.tab_type === 'overview') return;
            removeVisibleTab(t.tab_type);
          }}
          canCloseTab={(tab) => tab.tab_type !== 'elements' && !onDomainPage && (!!selectedObject || tab.tab_type !== 'overview')}
          onTabCreate={(type) => ensureVisibleTab(type)}
          // The Domain's own page has its three tabs and no "+".
          createOptions={selectedObject ? OBJECT_CREATE_TAB_TYPES : onObjectsPage ? OBJECTS_PAGE_CREATE_TABS : NO_CREATE_TABS}
          createTitle={(type) => titleForTab(type, !!selectedObject)}
          rightSlot={
            <>
              {objListControlsNode}
              {/* The widget + for whichever surface is in the tab below. */}
              <WidgetActionSlotTarget className="pr-1" />
            </>
          }
        />
      )}

      {selectedObject && isArchivedObject(selectedObject) && !elementDetailOpen && (
        <ArchivedObjectBanner object={selectedObject} />
      )}

      {selectedObject ? (
        <ObjectDetailView
          key={selectedObject.id}
          object={selectedObject}
          onNavigate={onNavigate}
          onRefresh={onRefresh}
          tabTypeOverride={effectiveActiveType}
          domainName={activeDomain?.name ?? null}
          hideTabBar
          hideActionBar={isEmptyObjectElements}
          onElementDetailChange={setElementDetailOpen}
          onViewTypeChange={ensureVisibleTab}
          onViewChange={onViewChange}
          elementsControls={objectElementsControls}
        />
      ) : (
        <>
          <DomainTabContent
            activeType={effectiveActiveType}
            onOpenNote={() => setActiveTypeOnly('note')}
            allElements={allDomainElements}
            objects={explorerData.objects}
            onSelectObject={(id) => onNavigate({ objectId: id })}
            onRefresh={onRefresh}
            objListControls={objListControls}
            domainId={activeDomainId ?? null}
            domainName={activeDomain?.name ?? null}
            onNavigate={onNavigate}
            onViewChange={onViewChange}
            onElementDetailChange={setElementDetailOpen}
          />
        </>
      )}

    </div>
    </WidgetActionSlotProvider>
  );
}

/** The Vision and the Portfolio an open Object sits under, as crumbs: the
 *  Portfolio it was opened from while that still holds it, else the first
 *  that does. Null when no Portfolio holds it. */
function useObjectPath(objectId: string | null, openPortfolioId: string | null, open: (view: string, nav?: Partial<NavigationState>) => void) {
  const { data: portfolios } = useStrategiesInSpace();
  const { data: visions } = useVisions();
  return useMemo(() => {
    const portfolio = objectId ? portfolioOfObject(portfolios, objectId, openPortfolioId) : null;
    if (!portfolio) return null;
    const vision = visions.find((v) => v.id === portfolio.vision_id);
    return [
      ...(vision ? [{ id: vision.id, label: vision.name, onClick: () => open('vision', { visionId: vision.id, strategyId: null }) }] : []),
      { id: portfolio.id, label: portfolio.name, onClick: () => open('strategy', { strategyId: portfolio.id, visionId: portfolio.vision_id }) },
    ];
  }, [objectId, openPortfolioId, portfolios, visions, open]);
}

function HierarchyHeader({
  path,
  domainName,
  objectName,
  onDomainClick,
  objectsCrumb,
  onObjectsClick,
  menu,
  follow,
  actions,
}: {
  /** What an open Object sits under in Activity (Vision, Portfolio); null
   *  for one in no Portfolio, which is named by the Domain it is filed in. */
  path: { id: string; label: string; onClick: () => void }[] | null;
  domainName: string;
  objectName?: string | null;
  onDomainClick: () => void;
  /** Show "Objects" between the Domain and the Object. */
  objectsCrumb?: boolean;
  /** Present when "Objects" leads somewhere (an Object is open). */
  onObjectsClick?: () => void;
  /** The "⋯" right after the last crumb: the Object's, or the Domain's on
   *  its own page. */
  menu?: ReactNode;
  /** The follow star after it. */
  follow?: { kind: 'object' | 'domain'; id: string };
  actions?: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <IslandHeader
      crumbs={[
        ...(path ?? [
          { id: 'domain', label: domainName, onClick: onDomainClick },
          ...(objectsCrumb ? [{ id: 'objects', label: t('Objects'), onClick: onObjectsClick }] : []),
        ]),
        ...(objectName ? [{ id: 'object', label: objectName, icon: <ObjectIcon size={12} /> }] : []),
      ]}
      menu={menu}
      follow={follow}
      actions={actions}
    />
  );
}

interface DomainTabContentProps {
  activeType: ObjectTabType;
  /** Switches to the Domain's Note tab. */
  onOpenNote?: () => void;
  allElements: ReturnType<typeof collectAllElements>;
  /** The Domain's Objects, for the cards that name theirs. */
  objects?: { id: string; name: string; icon?: string | null; color?: string | null }[];
  onSelectObject: (id: string) => void;
  onRefresh?: () => void;
  /** ListControls state owned by DomainView; the Filter / Display buttons
   *  themselves live in the TabBar's rightSlot. */
  objListControls?: ListControlsState;
  /** Active Domain id — required for the Workload tab to scope correctly. */
  domainId?: string | null;
  /** Named on the breadcrumb of an Element opened from the Execution
   *  Chain / Calendar / Workload. */
  domainName?: string | null;
  /** The tools' Element detail borrows these to reach an Object or an
   *  Strategy — the one-click round trip the List tab already has. */
  onNavigate: (nav: Partial<NavigationState>) => void;
  onViewChange?: (view: string) => void;
  /** A tab drilldown's Element detail reports its open state, so the
   *  Domain chrome above hides and the detail owns the pane — the same
   *  takeover ObjectDetailView's own detail already gets. */
  onElementDetailChange: (open: boolean) => void;
}

function DomainTabContent({ activeType, allElements, objects, onSelectObject, onRefresh, objListControls, domainId, domainName, onNavigate, onViewChange, onElementDetailChange, onOpenNote }: DomainTabContentProps) {
  const explorerData = useExplorerData();
  const { data: domainPhases } = usePhases(domainId ?? null);
  const { data: objectMilestones } = useObjectMilestones(explorerData.objects.map((o) => o.id));
  const { data: objectLinks } = useObjectDependencies(explorerData.objects.map((o) => o.id));
  // The Object picked on the Gantt, read in the panel beside it.
  const [ganttObjectId, setGanttObjectId] = useState<string | null>(null);

  if (activeType === 'elements') {
    // List = Linear-style Domain table (top-level Objects). Drilling into
    // an Object swaps in per-Object content via ObjectDetailView above.
    return (
      <div className="flex-1 overflow-hidden">
        <ObjListView
          onSelect={onSelectObject}
          onRefresh={onRefresh}
          controls={objListControls}
        />
      </div>
    );
  }

  if (activeType === 'note') {
    return <DomainNote key={domainId} domainId={domainId ?? null} onNavigate={onNavigate} onViewChange={onViewChange} />;
  }

  if (activeType === 'overview') {
    return <DomainOverview key={domainId} domainId={domainId ?? null} onNavigate={onNavigate} onViewChange={onViewChange} onOpenNote={onOpenNote} />;
  }

  if (activeType === 'gantt') {
    // The Objects tab's Gantt shows ONE BAR PER OBJECT (not its descendant
    // Elements grouped under "ELEMENTS" — that's the Elements tab's job).
    // Adapt each Object into the Element-shaped row the Gantt expects, with
    // object_id = null so they render as a flat list (no sub-grouping), and
    // route persistence through updateObject.
    const objectsAsBars: ElementWithDetails[] = explorerData.objects.map((o) => objectToGanttBar(o));
    const dueOf = new Map(explorerData.objects.map((o) => [o.id, o]));
    const ganttLinks = objectLinks.map((l) => {
      const kind = asDependencyKind(l.kind);
      const blocker = dueOf.get(l.blocker_object_id);
      const blocked = dueOf.get(l.blocked_object_id);
      return {
        id: l.id, from: l.blocker_object_id, to: l.blocked_object_id, kind,
        conflict: dependencyConflicts(kind, { start: blocker?.start_date, due: blocker?.due_date }, { start: blocked?.start_date, due: blocked?.due_date }),
      };
    });
    const picked = ganttObjectId ? explorerData.objects.find((o) => o.id === ganttObjectId) ?? null : null;
    return (
      <div className="flex flex-1 overflow-hidden">
        <div className="min-w-0 flex-1 overflow-hidden">
          <GanttView
            elements={objectsAsBars}
            leftHeaderLabel="Objects"
            rowScale="object"
            defaultZoom="week"
            onItemUpdate={(id, u) => updateObject(id, { start_date: u.start_date, due_date: u.due_date })}
            onRefresh={onRefresh}
            phases={domainPhases}
            milestones={objectMilestones}
            links={ganttLinks}
            // Dragged from one bar's end onto another: the second waits for
            // the first — unless that would close a loop.
            onLinkCreate={(from, to, kind) => {
              const pairs = objectLinks.map((l) => ({ blocker: l.blocker_object_id, blocked: l.blocked_object_id }));
              if (pairs.some((p) => p.blocker === from && p.blocked === to) || linkWouldLoop(pairs, from, to)) return;
              void addObjectDependency(from, to, kind).catch((e) => console.error('Failed to add dependency', e));
            }}
            onLinkKindChange={(link, kind) => { if (link.id) void setObjectDependencyKind(link.id, kind).catch((e) => console.error('Failed to change dependency', e)); }}
            onLinkRemove={(link) => { if (link.id) void removeObjectDependency(link.id).catch((e) => console.error('Failed to remove dependency', e)); }}
            // A click on a bar opens the Object beside the timeline; again closes it.
            onElementOpen={(bar) => setGanttObjectId((cur) => (cur === bar.id ? null : bar.id))}
          />
        </div>
        {picked && (
          <ObjectSidePanel key={picked.id} object={picked} onRefresh={onRefresh}
            objects={explorerData.objects} links={objectLinks}
            onOpen={() => onSelectObject(picked.id)} onClose={() => setGanttObjectId(null)} />
        )}
      </div>
    );
  }

  // The Execution Chain and Calendar render Elements but own no detail of
  // their own; the List tab does. ElementDrilldown lends them one — the tab
  // stays mounted (filters, scroll) while the Element is edited on top,
  // keyed by Domain so a switch drops it, and closed by any tab switch
  // since the branch changes.
  if (activeType === 'calendar') {
    return (
      <div className="flex-1 overflow-hidden">
        <ElementDrilldown key={domainId} label="Calendar" onNavigate={onNavigate} onViewChange={onViewChange} domainName={domainName} onDetailChange={onElementDetailChange}>
          {openElement => <CalendarView defaultMode="month" elements={allElements} onRefresh={onRefresh} onElementClick={(el) => openElement(el.id)} />}
        </ElementDrilldown>
      </div>
    );
  }

  // Board: the Domain's Objects, each in the column its Elements put it in.
  // An Object's own Board, one level down, shows its Elements.
  if (activeType === 'flow') {
    return <DomainObjectBoard objects={objects ?? []} elements={allElements} onOpenObject={onSelectObject}
      domain={domainId ? { id: domainId, name: domainName ?? '' } : null} />;
  }

  if (activeType === 'summary') {
    return (
      <div className="flex-1 overflow-auto">
        <HomeView />
      </div>
    );
  }

  // Team: everyone working in the Domain, with their load.
  // The Domain's Member tab lists who is in it; an Object's keeps its load.
  if (activeType === 'workers') {
    return <DomainMembers key={domainId} domainId={domainId ?? null} onViewChange={onViewChange} />;
  }

  if (activeType === 'resource') {
    return (
      <div className="flex-1 overflow-hidden">
        <ElementDrilldown key={domainId} label="Team" onNavigate={onNavigate} onViewChange={onViewChange} domainName={domainName} onDetailChange={onElementDetailChange}>
          {openElement => <ResourceView
            scopeOverride={{ domainIds: domainId ? [domainId] : [] }}
            onElementClick={element => openElement(element.id)}
            hideHeader
          />}
        </ElementDrilldown>
      </div>
    );
  }

  return null;
}

// Adapter: turn an Object into the Element-shaped row GanttView expects.
// `object_id: null` makes the Gantt skip its parent-Object grouping so the
// Objects render as a flat list (matching "one bar per Object"). Status is
// pinned to 'todo' for a neutral bar colour — Objects don't carry a status of
// their own, and showing them all the same colour is the honest read.
/** Pure. The share of an Object's Elements that are done, 0–100; null with none. */
function objectProgress(o: ClaywareObjectWithChildren): number | null {
  const open = (o.elements ?? []).filter((e) => e.status !== 'cancelled');
  if (open.length === 0) return null;
  return Math.round((open.filter((e) => e.status === 'done').length / open.length) * 100);
}

export function objectToGanttBar(o: ClaywareObjectWithChildren): ElementWithDetails {
  return {
    id: o.id,
    object_id: null,
    title: o.name,
    description: o.description,
    type: o.type ?? null,
    labels: [],
    owner_id: null,
    display_id: o.display_id ?? null,
    seq_number: null,
    status: 'todo',
    priority: null,
    start_date: o.start_date,
    start_time: null,
    due_date: o.due_date,
    due_time: null,
    color: o.color ?? null,
    icon: o.icon ?? null,
    estimated_hours: null,
    actual_hours: null,
    progress: objectProgress(o),
    direction: null,
    order_index: o.order_index ?? null,
    is_approval: false,
    approval_state: null,
    note_id: null,
    phase_id: o.phase_id ?? null,
    // An Object is not carried between Phases; the bar borrows the Element
    // shape and this field has no meaning here.
    carried_over_count: 0,
    claimed_by: null, claim_expires_at: null, branch: null,
    created_at: o.created_at ?? null,
    updated_at: o.updated_at ?? null,
  };
}

function DomainObjectBoard({ objects, elements, onOpenObject, domain }: {
  objects: BoardObject[];
  elements: readonly { object_id?: string | null; status?: string | null }[];
  onOpenObject: (objectId: string) => void;
  /** The Domain a new Object goes into; null: no "+". */
  domain: { id: string; name: string } | null;
}) {
  const [orientation, setOrientation] = useBoardOrientation();
  const { openCreate } = useWorkspaceActions();
  return (
    <div className="flex h-full min-h-0 flex-1 flex-col gap-3 overflow-hidden px-4 pb-4 pt-3">
      <div className="flex items-start gap-2">
        <BoardOrientationToggle orientation={orientation} onChange={setOrientation} className="ml-auto" />
      </div>
      <ObjectBoard objects={objects} elements={elements} orientation={orientation} onOpenObject={onOpenObject}
        onAdd={domain ? () => openCreate('object', { domainId: domain.id }) : undefined}
        className={orientation === 'horizontal' ? 'flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pb-2' : 'flex min-h-0 flex-1 gap-3 overflow-x-auto pb-2'} />
    </div>
  );
}
