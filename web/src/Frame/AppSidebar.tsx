'use client';

import { FollowSection } from '@/Frame/sidebar/FollowSection';
import { ActivityList } from '@/Frame/sidebar/ActivityList';
import type { OpenItem } from '@/Frame/sidebar/activityTree';
import { useStrategies } from '@/hooks/strategyData';
import { requestElementDetail, requestObjectPage } from '@/Function/shared/element/elementDetailRequest';
import { Button, ButtonAppearanceProvider } from '@/ui/button';

import { NavStrategyIcon, NavVisionIcon } from './sidebar/NavIcons';
import { TeamList } from './sidebar/TeamList';
import { SidebarRow, SidebarTitle } from '@/Function/shared/SidebarRow';
import { SidebarFold } from '@/Function/shared/SidebarFold';
import { NoteList } from '@/Frame/sidebar/NoteList';
import { SustainmentList } from './sidebar/SustainmentList';
import { SIDEBAR_MIN_WIDTH, clampSidebarWidth, onSidebarWidth, readSidebarWidth, saveSidebarWidth } from '@/Frame/sidebarWidth';
import { railSectionOf, type RailSection } from '@/Frame/railSections';
import { useWorkspaceActions } from '@/Frame/WorkspaceActionsContext';

import React, { useState, useEffect, useRef } from 'react';
import { ArrowLeft, Compass, Plus } from '@/ui/icons';
import { ObjectIcon } from '@/Frame/icons';
import { ElementIcon } from '@/Function/shared/conceptIcons';
import { CREATE_ELEMENT_EVENT } from '@/Frame/QuickAddElementLauncher';

import { railModeOf } from '@/Frame/railApps';
import type { RailMode } from '@/Frame/railApps';
import { SettingsSidebarPanel } from '@/Function/settings/SettingsSidebarPanel';
import { createDeckHere, createFolderHere, pickDeckFile } from '@/ActivitySpace/artifacts/slides/SlidesSidebar';
import { useSlidesReady } from '@/ActivitySpace/artifacts/slides/sync';
import type { NavigationState } from '@/types/navigation';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { MENU_DEFAULT_WIDTH, MENU_ROW, MENU_SURFACE } from '@/ui/menu-styles';
import { MenuIcon } from '@/ui/icons/MenuIcon';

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
// Team (the units and who is in them); a Sustainment lists its screens and
// Note its folders and notebooks. A screen under none of them (Settings, a
// tool) keeps the place last chosen.





// "Your Activity" in the Activity sidebar: a list screen for each layer of
// the work, the Vision's mark down to the Element's.
const YOUR_ACTIVITY = [
  { view: 'vision-list', label: 'Vision', Icon: NavVisionIcon },
  { view: 'portfolio-list', label: 'Portfolio', Icon: NavStrategyIcon },
  { view: 'object-list', label: 'Objects', Icon: ObjectIcon },
  { view: 'element-list', label: 'Elements', Icon: ElementIcon },
] as const;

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
  const [createMenuOpen, setCreateMenuOpen] = useState(false);
  const [createMenuPos, setCreateMenuPos] = useState({ top: 0, left: 0 });
  const createBtnRef = useRef<HTMLButtonElement>(null);
  const createMenuRef = useRef<HTMLDivElement>(null);
  const railMode = railModeOf(activeView);
  // The rail's place: the open screen's, else the last one shown.
  const viewSection = railSectionOf(activeView);
  // Clay, Inbox and Calendar are whole screens with no sidebar, so only the places
  // that list something are remembered.
  const listingSection = viewSection === 'activity' || viewSection === 'team' ? viewSection : null;
  const [lastSection, setLastSection] = useState<RailSection>(listingSection ?? 'activity');
  if (listingSection && listingSection !== lastSection) setLastSection(listingSection);
  const section = listingSection ?? lastSection;
  const [width, setWidth] = useState<number>(readSidebarWidth);
  // A width set by dragging the Inbox's or Clay's panel is this one too.
  useEffect(() => onSidebarWidth(setWidth), []);
  const [resizing, setResizing] = useState(false);
  const sidebarRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    // The panel inside the main island (Inbox's list, the AI's chats)
    // takes the sidebar's width from this.
    saveSidebarWidth(width, false);
  }, [width]);

  // The "+" at the top of the sidebar creates whatever the current mode is
  // about: a Notebook, a Table, or (in Activity) a Vision, Portfolio or
  // Object from a small menu. Modes with nothing to create show no "+".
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
  // Team makes its teams in its own list (owners only), so it has no "+" here;
  // a Sustainment adds its functions on its own page.
  const createLabel = activeView === 'sustainment' || section === 'team' ? undefined
    : ({
      notebook: 'Add Notebook', tables: 'Add Table', slides: 'Create new',
      workspace: 'Create new',
    } as Partial<Record<RailMode, string>>)[railMode ?? 'workspace'];
  // What the open screen shows, as the tree names it.
  const { data: allStrategies } = useStrategies();
  const openItem: OpenItem = followPickOpen ? null
    : activeView === 'strategy' && navigation.strategyId ? { kind: 'portfolio', id: navigation.strategyId }
    // With no Vision chosen, its screen shows the Space's first.
    : activeView === 'vision' ? { kind: 'vision', id: navigation.visionId ?? null }
    : activeView === 'objects' && navigation.objectId ? { kind: 'object', id: navigation.objectId, portfolioId: navigation.strategyId ?? null }
    : null;
  const openCreateMenu = () => {
    if (railMode === 'tables') { openCreate('table'); return; }
    if (railMode === 'notebook') { openCreate('notebook'); return; }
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
      next = clampSidebarWidth(raw);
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

  // The section heading's buttons: Discover, and the "+" that creates what
  // the open screen is about.
  const sectionActions = (
    <>
      {onSearch && (
        <Button variant="ghost" size="icon-xs" type="button" onClick={onSearch}
          title={t('Discover')} aria-label={t('Discover')}
          className="text-muted-foreground hover:text-foreground">
          <Compass size={14} />
        </Button>
      )}
      {createLabel && (
        <Button variant="ghost" size="icon-xs" className="text-muted-foreground hover:text-foreground"
          ref={createBtnRef}
          type="button"
          aria-haspopup={railMode === 'tables' || railMode === 'notebook' ? undefined : 'menu'}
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
              functionId={navigation.sustainmentFunctionId ?? null} screen={navigation.sustainmentScreen ?? null}
              onGo={(place) => onNavigate({ sustainmentFunctionId: place.functionId, sustainmentScreen: place.screen ?? null, sustainmentRecordId: null })}
              onDeleted={() => onViewChange('inbox')} />
          )}

          {activeView === 'note' && (
            <NoteList navigation={navigation} actions={sectionActions}
              onOpenShelf={(id) => onNavigate({ noteShelfId: id, noteFolderId: null, noteId: null, noteSectionId: null })} />
          )}

          {activeView !== 'sustainment' && activeView !== 'note' && section === 'team' && (
            <TeamList navigation={activeView === 'team' || activeView === 'workload' ? navigation : undefined} actions={sectionActions}
              onOpen={(nav) => { onNavigate(nav); onViewChange('team'); }} />
          )}

          {activeView !== 'sustainment' && activeView !== 'note' && section === 'activity' && <>
          {/* Activity: its title with Discover and "+" beside it, what this
              person starred, then the Visions with their Portfolios and Objects. */}
          <SidebarTitle title={t('Activity')} actions={sectionActions} />
          {/* Your Activity: the Space's Visions, Portfolios, Objects and
              Elements, each as a list of its own. */}
          <SidebarFold id="your-activity" label={t('Your Activity')}>
            <div className="space-y-px">
              {YOUR_ACTIVITY.map(({ view, label, Icon }) => (
                <SidebarRow key={view} label={t(label)} title={t(label)} icon={<Icon size={16} />}
                  active={activeView === view}
                  onClick={() => { setFollowPick(null); onOpen(view, {}); }} />
              ))}
            </div>
          </SidebarFold>
          <FollowSection kinds={['vision', 'strategy', 'object', 'element']}
            activeId={followPickOpen ? followPick!.id : null} onOpen={(f) => {
            // A Vision has its own row below; that one lights.
            if (f.kind === 'vision') { onOpen('vision', { visionId: f.id, strategyId: null }); return; }
            if (f.kind !== 'element') setFollowPick({ kind: f.kind, id: f.id });
            if (f.kind === 'strategy') {
              onOpen('strategy', { strategyId: f.id, visionId: allStrategies.find((st) => st.id === f.id)?.vision_id ?? null });
              return;
            }
            if (f.kind === 'element' && !f.objectId) { if (onOpenItem) onOpenItem('element', { elementId: f.id }); else onOpen('element', { elementId: f.id }); return; }
            if (f.kind === 'element') requestElementDetail(f.id); else requestObjectPage();
            const nav = { objectId: f.objectId };
            if (onOpenItem) onOpenItem('objects', nav);
            else onOpen('objects', nav);
          }} />
          <ActivityList open={openItem}
            onOpenVision={(id) => { setFollowPick(null); onOpen('vision', { visionId: id, strategyId: null }); }}
            onOpenPortfolio={(id, visionId) => { setFollowPick(null); onOpen('strategy', { strategyId: id, visionId }); }}
            onOpenObject={(id, from) => {
              setFollowPick(null);
              requestObjectPage();
              // The Portfolio it hangs under goes along, so its path names the same.
              onOpen('objects', { objectId: id, strategyId: from?.strategyId ?? null, ...(from ? { visionId: from.visionId } : {}) });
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
            className={`${MENU_SURFACE} ${MENU_DEFAULT_WIDTH} fixed`}
            style={{ top: createMenuPos.top, left: createMenuPos.left }}
          >
            {railMode === 'slides' ? (
              <>
                {/* Slides: a deck in the open deck's folder, a folder, or a deck from a file. */}
                <CreateMenuItem
                  icon={<MenuIcon name="slide" />}
                  label={t('New deck')}
                  disabled={!slidesReady}
                  onClick={() => { setCreateMenuOpen(false); createDeckHere(); onViewChange('slides'); }}
                />
                <CreateMenuItem
                  icon={<MenuIcon name="newFolder" />}
                  label={t('New folder')}
                  disabled={!slidesReady}
                  onClick={() => { setCreateMenuOpen(false); createFolderHere(); }}
                />
                <CreateMenuItem
                  icon={<MenuIcon name="import" />}
                  label={t('Open a deck file')}
                  disabled={!slidesReady}
                  onClick={() => { setCreateMenuOpen(false); pickDeckFile(); onViewChange('slides'); }}
                />
              </>
            ) : (
              <>
                <CreateMenuItem
                  icon={<NavVisionIcon size={16} />}
                  label={t('Vision')}
                  onClick={() => { setCreateMenuOpen(false); openCreate('vision'); }}
                />
                <CreateMenuItem
                  icon={<NavStrategyIcon size={16} />}
                  label={t('Portfolio')}
                  onClick={() => { setCreateMenuOpen(false); onNavigate({ strategyCreate: true }); }}
                />
                <CreateMenuItem
                  icon={<ObjectIcon size={16} />}
                  label={t('Object')}
                  onClick={() => { setCreateMenuOpen(false); onCreateNew?.('object'); }}
                />
                {/* The same Element form C and ⌘K open; it saves to the Object
                    in view, else the last one used. */}
                <CreateMenuItem
                  icon={<ElementIcon size={16} />}
                  label={t('Element')}
                  onClick={() => { setCreateMenuOpen(false); window.dispatchEvent(new CustomEvent(CREATE_ELEMENT_EVENT)); }}
                />
              </>
            )}
          </div>
        </>
      )}

    </>
  );
}

function CreateMenuItem({ icon, label, onClick, disabled = false }: {
  icon: React.ReactNode; label: string; onClick: () => void; disabled?: boolean;
}) {
  return (
    <button type="button" role="menuitem" onClick={onClick} disabled={disabled}
      className={`${MENU_ROW} focus-visible:bg-[var(--surface-strong)] disabled:opacity-50 disabled:hover:bg-transparent`}>
      <span className="flex size-[15px] shrink-0 items-center justify-center text-foreground/75">{icon}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
    </button>
  );
}
