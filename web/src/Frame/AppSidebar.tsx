'use client';

import { FollowSection } from '@/Frame/sidebar/FollowSection';
import { ActivityList } from '@/Frame/sidebar/ActivityList';
import type { OpenItem } from '@/Frame/sidebar/activityTree';
import { useStrategies } from '@/hooks/strategyData';
import { requestElementDetail, requestObjectPage } from '@/Function/shared/element/elementDetailRequest';
import { Button, ButtonAppearanceProvider } from '@/ui/button';

import { DomainSettingsModal } from '@/ActivitySpace/execution/domain/DomainSettingsModal';
import { NavStrategyIcon, NavStrategyModeIcon } from './sidebar/NavIcons';
import { TeamList } from './sidebar/TeamList';
import { SustainmentList } from './sidebar/SustainmentList';
import { railSectionOf, type RailSection } from '@/Frame/railSections';
import { useWorkspaceActions } from '@/Frame/WorkspaceActionsContext';

import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { OPEN_DOMAIN_SETTINGS_EVENT } from '@/Function/shared/appNavigation';
import type { Domain } from '@/hooks/useSupabase';
import { ArrowLeft, Compass, Plus, FilePlus, FolderPlus, FileUp } from '@/ui/icons';
import { ObjectIcon } from '@/Frame/icons';
import { useDomains } from '@/hooks/useSupabase';
import { useSustainmentDomains } from '@/hooks/useSustainmentDomains';
import { getActiveDomainId, setActiveDomainId, ACTIVE_DOMAIN_CHANGE_EVENT } from '@/Function/space/domainsStore';

import { railModeOf } from '@/Frame/railApps';
import type { RailMode } from '@/Frame/railApps';
import { CREATE_ELEMENT_EVENT, type CreateElementDetail } from '@/Frame/QuickAddElementLauncher';
import { useCalendarDay } from '@/ActivitySpace/calendar/calendarStore';
import { SettingsSidebarPanel } from '@/Function/settings/SettingsSidebarPanel';
import { createDeckHere, createFolderHere, pickDeckFile } from '@/ActivitySpace/artifacts/slides/SlidesSidebar';
import { useSlidesReady } from '@/ActivitySpace/artifacts/slides/sync';
import type { NavigationState } from '@/types/navigation';
import { useI18n } from '@/Function/i18n/I18nProvider';

export type { NavigationState };

interface AppSidebarProps {
  navigation: NavigationState;
  onNavigate: (nav: Partial<NavigationState>) => void;
  activeView: string;
  onViewChange: (view: string) => void;
  /** Open a screen and what it shows in one step (one step Back). */
  onOpen: (view: string, nav?: Partial<NavigationState>) => void;
  /** A followed item opens in a shell tab of its own; without it, it
   *  navigates the active tab in place. */
  onOpenItem?: (view: string, nav?: Partial<NavigationState>) => void;
  /** Settings opens in place; Back returns to the view it came from — see
   *  page.tsx's handleOpenSettings / handleCloseSettings. */
  onOpenSettings: () => void;
  onCloseSettings: () => void;
  onRefresh?: () => void;
  width: number;
  collapsed: boolean;
  overlay: boolean;
  onCreateNew?: (type: 'object') => void;
  onSearch?: () => void;
  /** Hides the sidebar — reached by dragging its edge left past its least
   *  width (each page's title row and ⌘\\ bring it back). */
  onToggleSidebar?: () => void;
}

/** How far past its least width the edge is dragged before the sidebar closes. */
const SIDEBAR_CLOSE_PULL = 72;


// The sidebar lists what the ModeRail's place holds: Activity (what this
// person follows, then the Visions with their Portfolios and Objects) or
// Team (the units and who is in them); a Sustainment lists its functions. A
// screen under none of them (Settings, a tool) keeps the place last chosen.

const SIDEBAR_MIN_WIDTH = 220;
const SIDEBAR_MAX_WIDTH = 360;
const SIDEBAR_WIDTH_KEY = 'clayware:sidebarWidth';




export function AppSidebar({
  navigation,
  onNavigate,
  activeView,
  onViewChange,
  onOpen,
  onOpenItem,
  onCloseSettings,
  collapsed,
  overlay,
  onCreateNew,
  onSearch,
  onToggleSidebar,
}: AppSidebarProps) {
  const { openCreate } = useWorkspaceActions();
  const { t } = useI18n();
  const { guestDomains, refetch: refetchMemberDomains } = useDomains();
  const { data: visibleDomains, refetch: refetchVisibleDomains } = useSustainmentDomains();
  const domains = useMemo(() => [...visibleDomains].sort((a, b) => (a.order_index ?? 0) - (b.order_index ?? 0)), [visibleDomains]);
  const refetchDomains = useCallback(async () => {
    await Promise.all([refetchMemberDomains(), refetchVisibleDomains()]);
  }, [refetchMemberDomains, refetchVisibleDomains]);
  const [activeDomainId, setActiveDomainIdState] = useState<string>(
    () => getActiveDomainId() ?? domains[0]?.id ?? ''
  );
  const [createMenuOpen, setCreateMenuOpen] = useState(false);
  const [createMenuPos, setCreateMenuPos] = useState({ top: 0, left: 0 });
  const [settingsDomain, setSettingsDomain] = useState<Domain | null>(null);
  const createBtnRef = useRef<HTMLButtonElement>(null);
  const createMenuRef = useRef<HTMLDivElement>(null);
  const railMode = railModeOf(activeView);
  // The rail's place: the open screen's, else the last one shown.
  const viewSection = railSectionOf(activeView);
  // Clay and Inbox are whole screens with no sidebar, so only the places
  // that list something are remembered.
  const listingSection = viewSection === 'activity' || viewSection === 'team' ? viewSection : null;
  const [lastSection, setLastSection] = useState<RailSection>(listingSection ?? 'activity');
  if (listingSection && listingSection !== lastSection) setLastSection(listingSection);
  const section = listingSection ?? lastSection;
  const [width, setWidth] = useState<number>(() => {
    if (typeof window === 'undefined') return SIDEBAR_MIN_WIDTH;
    const saved = Number(window.localStorage.getItem(SIDEBAR_WIDTH_KEY));
    return Number.isFinite(saved) && saved >= SIDEBAR_MIN_WIDTH && saved <= SIDEBAR_MAX_WIDTH
      ? saved
      : SIDEBAR_MIN_WIDTH;
  });
  const [resizing, setResizing] = useState(false);
  const sidebarRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(SIDEBAR_WIDTH_KEY, String(width));
    // The panel inside the main island (Inbox's list, the AI's chats)
    // takes the sidebar's width from this.
    document.documentElement.style.setProperty('--sidebar-width', `${width}px`);
  }, [width]);

  // The "+" at the top of the sidebar creates whatever the current mode is
  // about: a Notebook, a Table, a scheduled Element, or (in Activity) a
  // Vision, Portfolio or Object from a small menu. Modes with nothing to
  // create show no "+".
  const calendarDay = useCalendarDay();
  // One row lights for the open screen: the one it was opened from. A
  // Portfolio or an Object opened from Following lights there, and its row
  // in the tree stays dark; once that screen is left, the pick is forgotten.
  const [followPick, setFollowPick] = useState<{ kind: 'strategy' | 'object' | 'element'; id: string } | null>(null);
  const followPickOpen = !!followPick && (followPick.kind === 'strategy'
    ? activeView === 'strategy' && navigation.strategyId === followPick.id
    : activeView === 'objects' && navigation.objectId === followPick.id);
  if (followPick && !followPickOpen) setFollowPick(null);
  // Slides makes nothing until the Space's decks are loaded; the load would replace it.
  const slidesReady = useSlidesReady();
  // Team makes its units in its own list (owners only), so it has no "+";
  // a Sustainment adds its functions on its own page.
  const createLabel = activeView === 'sustainment' || section === 'team' ? undefined
    : ({
      notebook: 'Add Notebook', tables: 'Add Table', slides: 'Create new',
      calendar: 'Add schedule', workspace: 'Create new',
    } as Partial<Record<RailMode, string>>)[railMode ?? 'workspace'];
  // What the open screen shows, as the tree names it.
  const { data: allStrategies } = useStrategies();
  const openItem: OpenItem = followPickOpen ? null
    : activeView === 'strategy' && navigation.strategyId ? { kind: 'portfolio', id: navigation.strategyId }
    // With no Vision chosen, these screens show the Space's first.
    : activeView === 'vision' || activeView === 'strategy' ? { kind: 'vision', id: navigation.visionId ?? null }
    : activeView === 'objects' && navigation.objectId ? { kind: 'object', id: navigation.objectId, portfolioId: navigation.strategyId ?? null }
    : null;
  const openCreateMenu = () => {
    if (railMode === 'tables') { openCreate('table'); return; }
    if (railMode === 'notebook') { openCreate('notebook'); return; }
    if (railMode === 'calendar') {
      window.dispatchEvent(new CustomEvent<CreateElementDetail>(CREATE_ELEMENT_EVENT, { detail: { dueDate: calendarDay } }));
      return;
    }
    const rect = createBtnRef.current?.getBoundingClientRect();
    if (rect) {
      setCreateMenuPos({ top: rect.bottom + 4, left: rect.left });
    } else {
      setCreateMenuPos({ top: window.innerHeight - 250, left: 46 });
    }
    setCreateMenuOpen(true);
  };

  // The create menu answers the keyboard as a menu does: it opens with its
  // first item focused, the arrows move through it, Escape or Tab closes it
  // and focus goes back to the "+".
  const closeCreateMenu = () => { setCreateMenuOpen(false); createBtnRef.current?.focus(); };
  useEffect(() => {
    if (!createMenuOpen) return;
    createMenuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')?.focus();
  }, [createMenuOpen]);
  const onCreateMenuKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const items = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')];
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); closeCreateMenu(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); items[(at + 1) % items.length]?.focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); items[(at - 1 + items.length) % items.length]?.focus(); }
    else if (e.key === 'Home') { e.preventDefault(); items[0]?.focus(); }
    else if (e.key === 'End') { e.preventDefault(); items[items.length - 1]?.focus(); }
  };

  const startResize = (e: React.PointerEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = width;
    setResizing(true);
    // Resize by writing the width straight to the DOM during the drag.
    // Driving it through React state re-rendered the whole sidebar tree
    // on every pointermove, which made the drag stutter — commit to state
    // just once on release (that re-sync also persists to localStorage).
    let next = startW;
    // Dragged well past its least width, the island takes the sidebar's
    // place: the sidebar closes, at the width it had.
    let closing = false;
    const onMove = (ev: PointerEvent) => {
      const raw = startW + (ev.clientX - startX);
      closing = !!onToggleSidebar && raw < SIDEBAR_MIN_WIDTH - SIDEBAR_CLOSE_PULL;
      next = Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, raw));
      const el = sidebarRef.current;
      if (el) {
        el.style.width = `${next}px`;
        el.style.opacity = closing ? '0.5' : '';
      }
      document.documentElement.style.setProperty('--sidebar-width', `${next}px`);
    };
    const onUp = () => {
      setResizing(false);
      const el = sidebarRef.current;
      if (el) el.style.opacity = '';
      if (closing) {
        if (el) el.style.width = `${startW}px`;
        document.documentElement.style.setProperty('--sidebar-width', `${startW}px`);
        onToggleSidebar?.();
      }
      else setWidth(next);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  // Objects filed in one of these are the Space's, or ones the viewer was
  // invited to from outside it.
  const treeDomainIds = useMemo(() => new Set([...domains, ...guestDomains].map((d) => d.id)), [domains, guestDomains]);

  // A Domain's own page asks for its settings from its "…".
  useEffect(() => {
    const open = (e: Event) => {
      const id = (e as CustomEvent<{ domainId: string }>).detail?.domainId;
      const domain = [...domains, ...guestDomains].find((d) => d.id === id);
      if (domain) setSettingsDomain(domain);
    };
    window.addEventListener(OPEN_DOMAIN_SETTINGS_EVENT, open);
    return () => window.removeEventListener(OPEN_DOMAIN_SETTINGS_EVENT, open);
  }, [domains, guestDomains]);

  // Same reason as the order mirror above: the open dialog picks up the row
  // it is editing as it is rendered, not a frame later.
  if (settingsDomain) {
    const fresh = [...domains, ...guestDomains].find((d) => d.id === settingsDomain.id);
    if (fresh && fresh !== settingsDomain) setSettingsDomain(fresh);
  }

  // The handler is declared outside the effect so the state it sets belongs to
  // an event, which is what it is — a Domain chosen on another surface.
  const onActiveDomainChanged = useCallback((e: Event) => {
    const id = (e as CustomEvent<string>).detail;
    if (id) setActiveDomainIdState(id);
  }, []);
  useEffect(() => {
    window.addEventListener(ACTIVE_DOMAIN_CHANGE_EVENT, onActiveDomainChanged as EventListener);
    return () => window.removeEventListener(ACTIVE_DOMAIN_CHANGE_EVENT, onActiveDomainChanged as EventListener);
  }, [onActiveDomainChanged]);

  // First-time / signed-in-fresh users start on the Individual Domain (it is
  // sorted to the top of `domains` by useDomains). The choice is made while
  // rendering so the list never paints with nothing selected.
  if (!activeDomainId && domains[0]) {
    setActiveDomainIdState(domains[0].id);
  }
  // The choice also has to reach the shared store, which every other surface
  // reads. It cannot ride the render above: React throws away a render that
  // sets state during it, and effects are only queued from the render that
  // commits — so an effect keyed on that transient value would never run at
  // all. Keyed on the settled Domain instead, and silent when the store
  // already agrees, which is the case whenever the user picked it themselves.
  useEffect(() => {
    if (activeDomainId && getActiveDomainId() !== activeDomainId) setActiveDomainId(activeDomainId);
  }, [activeDomainId]);

  // The section heading's buttons: Discover, and the "+" that creates what
  // the open screen is about.
  const sectionActions = (
    <>
      {onSearch && (
        <Button variant="ghost" size="icon-xs" type="button" onClick={onSearch}
          title={t('Discover')} aria-label={t('Discover')}
          className="text-muted-foreground hover:text-foreground">
          <Compass size={13} />
        </Button>
      )}
      {createLabel && (
        <Button variant="ghost" size="icon-xs" className="text-muted-foreground hover:text-foreground"
          ref={createBtnRef}
          type="button"
          aria-haspopup={railMode === 'tables' || railMode === 'notebook' || railMode === 'calendar' ? undefined : 'menu'}
          aria-expanded={createMenuOpen || undefined}
          onClick={openCreateMenu}
          title={t(createLabel)}
          aria-label={t(createLabel)}
        >
          <Plus size={14} />
        </Button>
      )}
    </>
  );

  return (
    <>
      <div
        ref={sidebarRef}
        style={{
          width,
          transform: collapsed && !overlay ? 'translateX(-100%)' : 'translateX(0)',
        }}
        className={`app-sidebar island-sidebar flex flex-col flex-shrink-0 overflow-hidden ${
          collapsed
            ? 'absolute inset-y-0 left-0 z-50 h-full bg-white dark:bg-card shadow-xl'
            : 'relative'
        } ${resizing ? '' : 'transition-transform duration-200 ease-out'}`}
      >
        {/* No Space name up here: the Space is switched in Settings, so the
            navigation starts at the top. Settings keeps a row for its Back. */}
        <ButtonAppearanceProvider appearance="navigation">
        {activeView === 'settings' && (
          <div className="flex h-12 shrink-0 items-center pl-1 pr-2">
            <Button variant="ghost" size="sm" align="start" onClick={onCloseSettings} className="text-muted-foreground">
              <ArrowLeft size={14} />{t('Back')}
            </Button>
          </div>
        )}
        <nav className={`flex-1 overflow-y-auto px-2 pb-3 ${activeView === 'settings' ? 'pt-0.5' : 'pt-2'}`}>

          {activeView === 'settings' ? (
            <SettingsSidebarPanel />
          ) : (
          <>
          {activeView === 'sustainment' && (
            <SustainmentList sustainmentId={navigation.sustainmentId ?? null}
              functionId={navigation.sustainmentFunctionId ?? null}
              onOpen={(id) => onNavigate({ sustainmentFunctionId: id })} />
          )}

          {activeView !== 'sustainment' && section === 'team' && (
            <TeamList navigation={activeView === 'team' || activeView === 'workload' ? navigation : undefined}
              onOpen={(nav) => { onNavigate(nav); onViewChange('team'); }} />
          )}

          {activeView !== 'sustainment' && section === 'activity' && <>
          {/* Activity: what this person starred, then the Visions with their
              Portfolios and Objects. */}
          <FollowSection kinds={['vision', 'strategy', 'domain', 'object', 'element']}
            activeId={followPickOpen ? followPick!.id : null} onOpen={(f) => {
            // A Vision has its own row below; that one lights.
            if (f.kind === 'vision') { onOpen('vision', { visionId: f.id, strategyId: null }); return; }
            if (f.kind === 'domain') {
              setActiveDomainId(f.id); onOpen('domain-overview', { objectId: null, landOnTab: 'overview' }); return;
            }
            if (f.kind !== 'element') setFollowPick({ kind: f.kind, id: f.id });
            if (f.kind === 'strategy') {
              onOpen('strategy', { strategyId: f.id, visionId: allStrategies.find((st) => st.id === f.id)?.vision_id ?? null });
              return;
            }
            if (f.domainId) setActiveDomainId(f.domainId);
            if (f.kind === 'element') requestElementDetail(f.id); else requestObjectPage();
            const nav = { objectId: f.objectId, objectDomainId: f.domainId ?? undefined };
            if (onOpenItem) onOpenItem('objects', nav);
            else onOpen('objects', nav);
          }} />
          <ActivityList open={openItem} domainIds={treeDomainIds} actions={sectionActions}
            onOpenVision={(id) => { setFollowPick(null); onOpen('vision', { visionId: id, strategyId: null }); }}
            onOpenPortfolio={(id, visionId) => { setFollowPick(null); onOpen('strategy', { strategyId: id, visionId }); }}
            onOpenObject={(id, domainId, from) => {
              setFollowPick(null);
              requestObjectPage();
              // The Portfolio it hangs under goes along, so its path names the same.
              onOpen('objects', { objectId: id, objectDomainId: domainId ?? undefined, strategyId: from?.strategyId ?? null, ...(from ? { visionId: from.visionId } : {}) });
            }}
            onCreateVision={() => openCreate('vision')} />
          </>}

          </>
          )}
        </nav></ButtonAppearanceProvider>



        {!collapsed && (
          <div
            onPointerDown={startResize}
            className="absolute top-0 right-0 h-full w-1 cursor-col-resize hover:bg-border/40 active:bg-border/60"
            title={t('Drag to resize')}
          />
        )}
      </div>

      {/* Create menu popup — context-aware. */}
      {createMenuOpen && (
        <>
          <div className="fixed inset-0 z-40" aria-hidden="true" onClick={() => setCreateMenuOpen(false)} />
          <div
            ref={createMenuRef}
            role="menu"
            aria-label={t(createLabel ?? 'Create new')}
            onKeyDown={onCreateMenuKey}
            className="gloss-overlay fixed z-50 w-60 overflow-hidden rounded-[10px] p-1 text-popover-foreground"
            style={{ top: createMenuPos.top, left: createMenuPos.left }}
          >
            {railMode === 'slides' ? (
              <>
                {/* Slides: a deck in the open deck's folder, a folder, or a deck from a file. */}
                <CreateMenuItem
                  icon={<FilePlus size={16} />}
                  label={t('New deck')}
                  desc={t('In the open deck’s folder, or the first one')}
                  disabled={!slidesReady}
                  onClick={() => { setCreateMenuOpen(false); createDeckHere(); onViewChange('slides'); }}
                />
                <CreateMenuItem
                  icon={<FolderPlus size={16} />}
                  label={t('New folder')}
                  desc={t('A place to keep decks together')}
                  disabled={!slidesReady}
                  onClick={() => { setCreateMenuOpen(false); createFolderHere(); }}
                />
                <CreateMenuItem
                  icon={<FileUp size={16} />}
                  label={t('Open a deck file')}
                  desc={t('A .kata.json file, as a new deck')}
                  disabled={!slidesReady}
                  onClick={() => { setCreateMenuOpen(false); pickDeckFile(); onViewChange('slides'); }}
                />
              </>
            ) : (
              <>
                {/* The Portfolio screen opens its create card once mounted. */}
                <CreateMenuItem
                  icon={<NavStrategyModeIcon size={16} />}
                  label={t('Vision')}
                  desc={t('What the Space aims to become')}
                  onClick={() => { setCreateMenuOpen(false); openCreate('vision'); }}
                />
                <CreateMenuItem
                  icon={<NavStrategyIcon size={16} />}
                  label={t('Portfolio')}
                  desc={t('A way to get there')}
                  onClick={() => { setCreateMenuOpen(false); onOpen('strategy', { strategyId: null, strategyCreate: true }); }}
                />
                <CreateMenuItem
                  icon={<ObjectIcon size={14} />}
                  label={t('Object')}
                  desc={t('Holds the Elements of one piece of work')}
                  onClick={() => { setCreateMenuOpen(false); onCreateNew?.('object'); }}
                />
              </>
            )}
          </div>
        </>
      )}

      {settingsDomain && (
        <DomainSettingsModal
          domain={settingsDomain}
          onClose={() => setSettingsDomain(null)}
          onUpdated={(domain) => {
            setSettingsDomain(domain);
            void refetchDomains();
          }}
          onDeleted={() => {
            setSettingsDomain(null);
            void refetchDomains();
          }}
        />
      )}

    </>
  );
}

function CreateMenuItem({ icon, label, desc, onClick, disabled = false }: {
  icon: React.ReactNode; label: string; desc: string; onClick: () => void; disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      disabled={disabled}
      className="group/citem flex w-full items-center gap-2.5 rounded-[6px] px-2 py-1.5 text-left transition-colors hover:bg-[var(--surface-strong)] focus-visible:bg-[var(--surface-strong)] disabled:opacity-50 disabled:hover:bg-transparent"
    >
      <span className="flex size-7 shrink-0 items-center justify-center rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-muted)] text-muted-foreground transition-colors group-hover/citem:text-foreground">
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] font-medium leading-tight text-foreground">{label}</span>
        <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">{desc}</span>
      </span>
    </button>
  );
}
