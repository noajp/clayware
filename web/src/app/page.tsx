'use client';

import { ExplorerDataProvider } from '@/Function/shared/ExplorerDataContext';

import { useCallback, useState, useEffect, useMemo, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { WorkspaceActionsProvider, type CreateObjectContext } from '@/Frame/WorkspaceActionsContext';
import { AppSidebar } from '@/Frame/AppSidebar';
import { ModePanel } from '@/Frame/ModePanel';
import { useUserPreferences } from '@/Function/settings/useUserPreferences';
import { DiscoverModal } from '@/Frame/DiscoverModal';
import { MainContent } from '@/Frame/MainContent';
import { CommandPalette } from '@/Frame/CommandPalette';
import { QuickAddElementLauncher } from '@/Frame/QuickAddElementLauncher';
import { ClaywareCopilotPanel } from '@/AIP/ai/ClaywareCopilotPanel';
import type { CopilotSubject } from '@/AIP/ai/useClaywareCopilot';
import { CopilotProvider, useCopilotConversation } from '@/AIP/ai/CopilotProvider';
import type { AppTab } from '@/Frame/appTab';
import { forwardAfterNavigation, recordNavigation, routeKeyOf, stepBack, stepForward, type HistoryStep } from '@/Frame/historyState';
import { retiredScreen, shownView } from '@/Frame/shownView';
import { closeTab, isItemScreen, newTab, openScreen, reorderTabs, switchTab, type TabListState } from '@/Frame/tabState';
import { navigationAfterSpaceChange, navigationForView } from '@/Frame/navigationState';
import type { NavigationState } from '@/types/navigation';
import { createObject, createActivitySpace, useActivitySpaces, fetchAllWorkers, type Worker } from '@/hooks/useSupabase';
import { QuickAddObjectPopup } from '@/ActivitySpace/work/object/QuickAddObjectPopup';
import { addToNew, placeNewObject } from '@/hooks/newWork';
import { placeArtifacts } from '@/hooks/artifactLinkData';
import { QuickAddNotebookPopup } from '@/ActivitySpace/work/artifacts/notebook/QuickAddNotebookPopup';
import { QuickAddVisionPopup } from '@/ActivitySpace/work/vision/QuickAddVisionPopup';
import { createVision } from '@/hooks/visionData';
import { placeNewNotebook, seedNotebook, setNextNotebookFolder } from '@/ActivitySpace/work/artifacts/notebook/notebookActions';
import { useNotes } from '@/hooks/useNotesDb';
import { useAuthContext } from '@/providers/AuthProvider';
import { useActiveSpaceId, setActiveSpaceId } from '@/Function/space/activeSpaceStore';
import { SpaceOnboarding } from '@/Function/space/SpaceOnboarding';
import { MyInvitations } from '@/Function/membership/MyInvitations';
import { getCachedHomeViewId } from '@/Function/settings/preferencesStore';
import { setActiveSettingsSection, useActiveSettingsSection } from '@/Function/settings/settingsNav';
import { readOpenScreen, readOpenTabs, writeOpenScreen, writeOpenTabs, type OpenScreen } from '@/Frame/openScreen';
import { VIEW_REGISTRY } from '@/Frame/viewRegistry';
import { useSpaceNounsSync } from '@/hooks/spaceNouns';
import { completeOAuthReturn, readOAuthReturn, stripOAuthReturn, takeOAuthReturnDestination, takeOAuthReturnSettingsPage } from '@/AIP/connectors/oauthReturn';
import { finishIntegrationOAuth } from '@/AIP/connectors/data';
import { useUserStream } from '@/Function/sync/userStream';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { seedStarterSpace } from '@/Function/space/seedStarterSpace';
import { OPEN_IN_APP_EVENT, type OpenInAppDetail } from '@/Function/shared/appNavigation';
import { useModelKeyCheck } from '@/Function/team/useModelKeyCheck';
import { clearPendingDeepLink, parseDeepLink, setPendingDeepLink, stripDeepLink, usePendingDeepLink } from '@/lib/deepLink';
import { resolveDeepLink } from '@/hooks/deepLinkTarget';
import { notifyError } from '@/Function/shared/toastStore';
import { ModeRail } from '@/Frame/ModeRail';
import { DRAWER_AREA } from '@/Frame/sidebarWidth';
import { Shelf } from '@/Frame/Shelf';
import { TabStrip } from '@/Frame/TabStrip';
import { railSectionOf, type RailSection } from '@/Frame/railSections';
import { useVisions } from '@/hooks/visionData';
import { useSpaceExplorer } from '@/hooks/useSpaceExplorer';
import { useSpaceTypes } from '@/hooks/useSpaceTypes';

export default function Home() {
  const { isAuthenticated, loading: authLoading, unavailable: authUnavailable, signedOutTo } = useAuthContext();
  const { t } = useI18n();

  // Signed out: / is the homepage, like linear.app. Sign-in is at /login.
  // An unreachable Auth is not signed out: say so, with a reload.
  useEffect(() => {
    if (!authLoading && !isAuthenticated && !authUnavailable) window.location.replace(signedOutTo);
  }, [authLoading, isAuthenticated, authUnavailable, signedOutTo]);

  if (authUnavailable) {
    return (
      <div className="h-dvh flex flex-col items-center justify-center gap-3 bg-background p-4 text-center">
        <p className="text-sm text-muted-foreground">{t('Could not load. Reload the page to try again.')}</p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="rounded-md bg-muted px-3 py-1.5 text-sm text-foreground"
        >
          {t('Reload')}
        </button>
      </div>
    );
  }
  if (!authLoading && !isAuthenticated) return null;
  // Assume the happy path during the (usually instant) session check and
  // paint the app shell — if it turns out logged-out, the line above flips
  // to AuthPage on the next render.
  if (authLoading) return <AppShellSkeleton />;

  return <AppContent />;
}

// First-paint app shell — a sidebar + island silhouette shown while auth /
// Spaces / Objects resolve, instead of a bare centered spinner. Reads as
// "the app is here, filling in" rather than "still loading" (Linear's
// inlined-app-shell idea). Pure CSS, no data, so it paints immediately.
function AppShellSkeleton() {
  return (
    <div className="h-dvh flex overflow-hidden bg-background" aria-hidden>
      {/* The rail, sunk into the ground */}
      <div className="max-md:hidden w-[48px] shrink-0" />
      {/* One island: the sidebar, then the main screen */}
      <div className="flex-1 flex flex-col overflow-hidden py-1.5 pr-1.5 max-md:pl-1.5">
        {/* The tab strip's height */}
        <div className="h-9 shrink-0" />
        <div className="flex-1 flex overflow-hidden rounded-lg gloss-island bg-card shadow-none">
          <div className="max-md:hidden w-[260px] shrink-0 flex flex-col gap-4 p-3 border-r border-sidebar-border animate-pulse">
            <div className="h-7 w-32 rounded-md bg-muted/70" />
            <div className="flex flex-col gap-1.5 mt-1">
              {Array.from({ length: 3 }).map((_, i) => (
                <div key={i} className="h-7 rounded-md bg-muted/50" style={{ width: `${70 - i * 8}%` }} />
              ))}
            </div>
            <div className="h-3 w-20 rounded bg-muted/40 mt-3" />
            <div className="flex flex-col gap-1.5">
              {Array.from({ length: 5 }).map((_, i) => (
                <div key={i} className="h-7 rounded-md bg-muted/40" style={{ width: `${85 - i * 6}%` }} />
              ))}
            </div>
          </div>
          <div className="flex-1 p-4">
            <div className="flex flex-col gap-2.5 animate-pulse">
              <div className="h-5 w-40 rounded-md bg-muted/50 mb-2" />
              {Array.from({ length: 8 }).map((_, i) => (
                <div key={i} className="flex items-center gap-3">
                  <div className="h-4 w-4 rounded-full bg-muted/50 shrink-0" />
                  <div className="h-4 rounded bg-muted/40" style={{ width: `${55 + ((i * 7) % 35)}%` }} />
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function makeNewTab(activeView = 'inbox', navigation: NavigationState = { objectId: null }): AppTab {
  return {
    id: `tab-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    activeView,
    navigation,
    back: [],
    forward: [],
  };
}

const isShellView = (view: string) => Object.prototype.hasOwnProperty.call(VIEW_REGISTRY, view);

// Below this viewport width the left sidebar auto-collapses so list/board
// content keeps a usable width (matches Linear's narrow-window behavior).
const SIDEBAR_AUTO_COLLAPSE_WIDTH = 1024;
// Below this width (a phone) there is no room for the sidebar beside the
// open screen whatever the person chose on a wider window: it is closed, and
// opens as the drawer.
const SIDEBAR_PHONE_WIDTH = 768;

// The person's own sidebar choice, once they make one, outranks the width
// band: stored device-locally ('1' = collapsed, '0' = shown), like the
// sidebar's width (clayware:sidebarWidth in AppSidebar). Which window on
// which monitor has its sidebar closed is a device habit, not an account
// preference, so it does not go through user_preferences.
const SIDEBAR_COLLAPSED_KEY = 'clayware:sidebarCollapsed';
// The screens drawn without the sidebar.
const SIDEBARLESS_VIEWS = new Set<string>(['ai', 'inbox', 'sustainment-console', 'profile']);

function readSidebarCollapsedChoice(): boolean | null {
  if (typeof window === 'undefined') return null;
  try {
    const stored = window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY);
    if (stored === '1') return true;
    if (stored === '0') return false;
  } catch { /* storage unavailable — the width band decides */ }
  return null;
}

function storeSidebarCollapsedChoice(collapsed: boolean) {
  try {
    window.localStorage.setItem(SIDEBAR_COLLAPSED_KEY, collapsed ? '1' : '0');
  } catch { /* best-effort: the choice simply does not persist */ }
}

function AppContent() {
  // Settings > Preferences are cached per browser so the first tab can open
  // on the saved home view before any fetch; reading them here, at launch,
  // is what keeps that cache in step with the account across devices.
  useUserPreferences();
  const { t, locale } = useI18n();
  const { user, signOut } = useAuthContext();
  // Every server-confirmed change reaches the caches through this one channel.
  useUserStream(user?.id ?? null);

  // ── ActivitySpace: the top-level org context (company / enterprise) ──
  const activeSpaceId = useActiveSpaceId();
  const { data: spaces, loading: spacesLoading, error: spacesError, refetch: refetchSpaces } = useActivitySpaces();
  const activeSpaceExists = useMemo(
    () => !!activeSpaceId && spaces.some((s) => s.id === activeSpaceId),
    [activeSpaceId, spaces],
  );
  const effectiveActiveSpaceId = activeSpaceExists && activeSpaceId ? activeSpaceId : (spaces[0]?.id ?? '');
  // What this Space calls Portfolio, Object and Element, for every label.
  useSpaceNounsSync(effectiveActiveSpaceId || null);

  useEffect(() => {
    if (spacesLoading || !spaces.length) return;
    if (!activeSpaceExists) {
      const first = spaces[0].id;
      setActiveSpaceId(first);
    }
  }, [activeSpaceExists, spaces, spacesLoading]);

  // A link from outside the app (lib/deepLink.ts): read once, dropped from
  // the address, found as this person can see it, and handed to the shell
  // once it stands in the thing's Space. A Space the person is not a
  // member of is not switched to: an Object they were invited to shows in
  // any Space.
  const [deepLink] = useState(() => (typeof window === 'undefined' ? null : parseDeepLink(window.location.search)));
  useEffect(() => {
    if (!deepLink) return;
    window.history.replaceState(window.history.state, '', stripDeepLink(window.location.href));
    if (deepLink.kind === 'inbox') { setPendingDeepLink({ spaceId: null, view: 'inbox', nav: {}, placed: true }); return; }
    let cancelled = false;
    resolveDeepLink(deepLink)
      .then((target) => { if (!cancelled) setPendingDeepLink(target ?? 'missing'); })
      .catch(() => { if (!cancelled) setPendingDeepLink('missing'); });
    return () => { cancelled = true; };
  }, [deepLink]);
  const pendingDeepLink = usePendingDeepLink();
  useEffect(() => {
    if (!pendingDeepLink || pendingDeepLink === 'missing' || pendingDeepLink.placed || spacesLoading) return;
    const target = pendingDeepLink.spaceId;
    const spaceId = target && spaces.some((s) => s.id === target) ? target : null;
    if (spaceId && spaceId !== activeSpaceId) setActiveSpaceId(spaceId);
    setPendingDeepLink({ ...pendingDeepLink, spaceId, placed: true });
  }, [pendingDeepLink, spacesLoading, spaces, activeSpaceId]);

  // ── Onboarding handlers ──
  const handleCreateSpace = async (name: string) => {
    if (!user) return;
    const space = await createActivitySpace({ name, user_id: user.id });
    setActiveSpaceId(space.id);
    // The Space exists either way; a failed seed just leaves it empty.
    try { await seedStarterSpace(space.id, locale); }
    catch (err) { console.error('Failed to seed the starter Space:', err); }
    await refetchSpaces();
  };

  // ── Gate ──
  if (spacesLoading) return <AppShellSkeleton />;

  if (spacesError && spaces.length === 0) {
    return (
      <div className="h-dvh flex items-center justify-center bg-background">
        <div className="text-center p-6 rounded-lg bg-card border border-border max-w-sm">
          <div className="text-destructive text-[13px] leading-5 font-medium mb-2">{t('Connection Error')}</div>
          <div className="text-muted-foreground text-[12px] leading-4 mb-4">{spacesError.message}</div>
          <button onClick={() => refetchSpaces()} className="px-3 py-1.5 bg-muted hover:bg-[var(--surface-strong)] text-foreground rounded text-[12px] leading-4 transition-colors">
            {t('Try Again')}
          </button>
        </div>
      </div>
    );
  }

  // New user with no ActivitySpace → create one (this is where the app used to
  // dead-end on the loading skeleton).
  if (spaces.length === 0) {
    return (
      <SpaceOnboarding onCreate={handleCreateSpace} account={user?.email ?? ''} onSignOut={() => signOut('/login')}>
        {/* Invited to someone else's Space? Accepting is how you join it. */}
        <MyInvitations className="mt-5 divide-y divide-border/40 rounded-lg border border-border bg-card" onAccepted={() => void refetchSpaces()} />
      </SpaceOnboarding>
    );
  }

  return (
    <WorkspaceContent
      activeSpaceId={effectiveActiveSpaceId}
    />
  );
}

// Arrival at an AI surface opens the Main chat (the provider's
// arriveAtAi decides; copilotArrival.ts holds the rule). This watcher
// lives inside CopilotProvider and reports each change of "any AI
// surface visible" (the AI screen, or the pop-up while the screen is
// not up), consuming the one-transition carry flag the expand/minimize
// handlers set: the two windows are one surface, so moving between
// them is "keep talking", not an arrival.
function CopilotArrivalWatcher({ visible, carryRef }: { visible: boolean; carryRef: { current: boolean } }) {
  const { arriveAtAi } = useCopilotConversation();
  const arriveRef = useRef(arriveAtAi);
  useEffect(() => { arriveRef.current = arriveAtAi; }, [arriveAtAi]);
  // Hidden before the first render: opening the app on an AI surface is an
  // arrival, and lands on the Main chat like any other.
  const wasVisibleRef = useRef(false);
  useEffect(() => {
    const wasVisible = wasVisibleRef.current;
    wasVisibleRef.current = visible;
    const carry = carryRef.current;
    carryRef.current = false;
    arriveRef.current({ wasVisible, visible, carry });
  }, [visible, carryRef]);
  return null;
}

function WorkspaceContent({
  activeSpaceId,
}: {
  activeSpaceId: string;
}) {
  const { t } = useI18n();
  // The shell's view + navigation, as a list of tabs shown in the top
  // strip. Every tab's surface stays mounted, so its internal state
  // (tab selection, expand state, scroll position …) survives
  // while another tab is shown. The tab list itself is a session
  // working set: a reload restores each tab's screen (openScreen.ts),
  // with empty history stacks.
  // A reload opens the screen this browser tab had open in this Space;
  // otherwise Settings > Preferences > "Opening view" — honoured at launch.
  const [restored] = useState<OpenScreen | null>(() => {
    const screen = typeof window === 'undefined' ? null : readOpenScreen(activeSpaceId, isShellView);
    if (screen?.settings) setActiveSettingsSection(screen.settings.section);
    return screen;
  });
  const [initialTab] = useState<AppTab>(() => (restored ? makeNewTab(restored.view, restored.navigation) : makeNewTab(getCachedHomeViewId())));
  const [tabs, setTabs] = useState<AppTab[]>(() => {
    const open = restored ? readOpenTabs(activeSpaceId, isShellView) : null;
    return open ? open.tabs.map((tab, i) => (i === open.active ? initialTab : makeNewTab(tab.view, tab.navigation))) : [initialTab];
  });
  const [activeTabId, setActiveTabId] = useState(initialTab.id);

  // A screen that came to rest naming nothing is the Vision's page from here
  // on, so leaving it is remembered as leaving that.
  // A view the shell no longer has (the opening-view setting's My Elements)
  // lands where it lives now.
  const settled = (tab: AppTab): AppTab => {
    const retired = retiredScreen(tab.activeView);
    const base = retired ? { ...tab, activeView: retired.view, navigation: { ...tab.navigation, ...retired.navigation } } : tab;
    const view = shownView(base.activeView, base.navigation);
    return view === base.activeView ? base : { ...base, activeView: view };
  };
  if (tabs.some((tab) => settled(tab) !== tab)) setTabs(tabs.map(settled));
  const storedTab = tabs.find(t => t.id === activeTabId) ?? tabs[0];
  const activeTab = storedTab;

  // Per-tab updaters — operate on the tab id that's passed in, not whichever
  // tab happens to be active. Each tab's MainContent gets a stable handler
  // bound to its own id so background tabs can keep their state correctly.
  // Both updaters record the screen left on the tab's Back stack and clear
  // its Forward stack on a fresh navigation (historyState.ts). Route keys
  // are computed from the tab's stored view/navigation, never the displayed
  // activeTab. Restore paths (the OAuth return, a Space switch's
  // selection cleanup) write setTabs directly and never record.
  const updateTab = (id: string, partial: Partial<Omit<AppTab, 'id'>>) => {
    const next = partial;
    setTabs(prev => prev.map(t => {
      if (t.id !== id) return t;
      const merged = { ...t, ...next };
      const landed = next.activeView === undefined ? merged : { ...merged, navigation: navigationForView(merged.navigation, merged.activeView) };
      const before = { view: t.activeView, navigation: t.navigation };
      const after = { view: landed.activeView, navigation: landed.navigation };
      const back = recordNavigation(t.back, before, after);
      const forward = forwardAfterNavigation(t.forward, before, after);
      return { ...landed, back, forward };
    }));
  };
  const updateTabNavigation = (id: string, partial: Partial<NavigationState>) => {
    setTabs(prev => prev.map(t => {
      if (t.id !== id) return t;
      const navigation = { ...t.navigation, ...partial };
      const before = { view: t.activeView, navigation: t.navigation };
      const after = { view: t.activeView, navigation };
      const back = recordNavigation(t.back, before, after);
      const forward = forwardAfterNavigation(t.forward, before, after);
      return { ...t, navigation, back, forward };
    }));
  };

  // Back / Forward: restore a screen this tab visited. Raw writes —
  // stepping through history is not itself a navigation to record — and
  // symmetric: both go through applyScreen. They restore shell-level screens only: a tab drilldown's transiently open
  // Element never entered the navigation, so a step lands on that tab
  // with its remembered content instead.
  const applyScreen = (step: HistoryStep) => {
    const { screen } = step;
    setTabs(prev => prev.map(t => (
      t.id === storedTab.id
        ? { ...t, activeView: screen.view, navigation: screen.navigation, back: step.back, forward: step.forward }
        : t
    )));
  };
  const goBack = () => {
    const step = stepBack(
      { view: storedTab.activeView, navigation: storedTab.navigation },
      storedTab.back,
      storedTab.forward,
    );
    if (step) applyScreen(step);
  };
  const goForward = () => {
    const step = stepForward(
      { view: storedTab.activeView, navigation: storedTab.navigation },
      storedTab.back,
      storedTab.forward,
    );
    if (step) applyScreen(step);
  };

  // The pure transitions in tabState.ts, applied. Settings opens in place
  // over one tab and is never one itself, so leaving that tab closes it.
  const [settingsReturnView, setSettingsReturnView] = useState<string | null>(() => restored?.settingsReturn ?? null);
  const applyTabState = (next: TabListState) => {
    setTabs(next.tabs.map((tab) => (tab.activeView === 'settings' && tab.id !== next.activeTabId ? { ...tab, activeView: settingsReturnView ?? 'inbox' } : tab)));
    setActiveTabId(next.activeTabId);
  };

  // History availability on the active tab, for the strip and the
  // palette. Settings owns its return, so neither direction is offered
  // while it is open (historyState keeps it off both stacks entirely).
  const canGoBack = storedTab.activeView !== 'settings' && storedTab.back.length > 0;
  const canGoForward = storedTab.activeView !== 'settings' && storedTab.forward.length > 0;

  // The browser's back and forward walk this history too. Each screen change
  // is pushed as a browser history entry carrying the tab and how deep its
  // back stack is. Where the browser's arrows land says what to do: another
  // tab's entry shows that tab, and in the same tab the depth says whether
  // it was a step back or forward. A change made by such a step is not
  // pushed again, and one made by the app's own back and forward (the strip,
  // ⌘[ / ⌘], ⌘K) takes the place of the entry it stands on.
  const screenKey = `${storedTab.id}|${routeKeyOf({ view: storedTab.activeView, navigation: storedTab.navigation })}`;
  const steppedBy = useRef<'browser' | 'app' | null>(null);
  const lastScreen = useRef<string | null>(null);
  useEffect(() => {
    const depth = storedTab.back.length;
    const entry = { claywareBack: depth, claywareTab: storedTab.id };
    if (lastScreen.current === null || steppedBy.current === 'app') window.history.replaceState({ ...window.history.state, ...entry }, '');
    else if (lastScreen.current !== screenKey && !steppedBy.current) window.history.pushState(entry, '');
    steppedBy.current = null;
    lastScreen.current = screenKey;
  }, [screenKey, storedTab.id, storedTab.back.length]);
  useEffect(() => {
    const onPop = (e: PopStateEvent) => {
      const { claywareBack: target, claywareTab: tabId } = (e.state ?? {}) as { claywareBack?: number; claywareTab?: string };
      if (typeof target !== 'number') return;
      if (tabId && tabId !== storedTab.id) {
        if (tabs.some((tab) => tab.id === tabId)) { steppedBy.current = 'browser'; applyTabState(switchTab({ tabs, activeTabId }, tabId)); }
        return;
      }
      const depth = storedTab.back.length;
      if (target < depth && canGoBack) { steppedBy.current = 'browser'; goBack(); }
      else if (target > depth && canGoForward) { steppedBy.current = 'browser'; goForward(); }
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  });

  const stepInApp = (back: boolean) => {
    if (!(back ? canGoBack : canGoForward)) return;
    steppedBy.current = 'app';
    if (back) goBack(); else goForward();
  };

  // ⌘[ / Alt+← go back and ⌘] / Alt+→ go forward, like a browser. Ignored
  // while typing — the guard the app's other global keys use.
  // Re-subscribed each render so the steps always read the tab active now.
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const back = (e.metaKey && e.key === '[') || (e.altKey && e.key === 'ArrowLeft');
      const forward = (e.metaKey && e.key === ']') || (e.altKey && e.key === 'ArrowRight');
      if (!back && !forward) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))) return;
      e.preventDefault();
      stepInApp(back);
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  });

  const [sidebarCollapsed, setSidebarCollapsed] = useState(
    () => (typeof window !== 'undefined' && window.innerWidth < SIDEBAR_PHONE_WIDTH)
      || (readSidebarCollapsedChoice()
        ?? (typeof window !== 'undefined' && window.innerWidth < SIDEBAR_AUTO_COLLAPSE_WIDTH)),
  );
  // When collapsed, the sidebar can still be peeked as a floating overlay
  // (via the strip's reveal button) instead of pinning it back into flow.
  const [sidebarOverlay, setSidebarOverlay] = useState(false);
  // A phone's width: no tool list stands beside the screen it opens (the Agent's
  // goes into the drawer, the Inbox shows its list or its reader).
  const [phone, setPhone] = useState(
    () => typeof window !== 'undefined' && window.innerWidth < SIDEBAR_PHONE_WIDTH,
  );

  // A window narrowed to a phone's width closes the sidebar (a fit, not the
  // person's choice, so nothing is stored); widened past it again, the
  // stored choice — or the width band — decides once more.
  useEffect(() => {
    const phoneQuery = window.matchMedia(`(max-width: ${SIDEBAR_PHONE_WIDTH - 0.02}px)`);
    const apply = () => {
      setPhone(phoneQuery.matches);
      if (phoneQuery.matches) { setSidebarCollapsed(true); setSidebarOverlay(false); return; }
      setSidebarCollapsed(readSidebarCollapsedChoice() ?? window.innerWidth < SIDEBAR_AUTO_COLLAPSE_WIDTH);
    };
    phoneQuery.addEventListener('change', apply);
    return () => phoneQuery.removeEventListener('change', apply);
  }, []);

  // Active-tab convenience writers (for sidebar + command palette which target
  // the visible tab).
  const setActiveView = (view: string) => updateTab(activeTab.id, { activeView: view });
  const setActiveNavigation = (nav: Partial<NavigationState>) => updateTabNavigation(activeTab.id, nav);
  // Both at once, as one step of the tab's history.
  const openInTab = (view: string, nav: Partial<NavigationState> = {}, tab: AppTab = activeTab) => {
    updateTab(tab.id, { activeView: view, navigation: { ...tab.navigation, ...nav } });
  };

  // Where this person last was in Work, for the rail to come back to:
  // only what Work's own screens show, in this Space.
  const { data: visions } = useVisions();
  const lastActivityScreen = useRef<{ spaceId: string | null; view: string; navigation: Partial<NavigationState> } | null>(null);
  useEffect(() => {
    if (railSectionOf(activeTab.activeView) !== 'work') return;
    const { visionId, portfolioId, objectId, elementId } = activeTab.navigation;
    lastActivityScreen.current = {
      spaceId: activeSpaceId, view: activeTab.activeView,
      navigation: { visionId, portfolioId, objectId, elementId },
    };
  }, [activeSpaceId, activeTab.activeView, activeTab.navigation]);

  // The ModeRail: a place opens on its first screen; the place already open
  // keeps whatever is open in it. Unlike a sidebar row it leaves the phone's
  // drawer open, so the place's list can be chosen from next.
  // Action (the Agent's chat) and Inbox are whole screens: their own list
  // stands where the sidebar would. My profile lists nothing to pick
  // from, so it takes the whole width too.
  // The Sustainment console lists the vessel's parts on its own left.
  const sidebarless = SIDEBARLESS_VIEWS.has(activeTab.activeView);
  const handleRailSelect = (section: RailSection) => {
    // Action opens the Agent's chat in one press, even from its own place
    // (Inbox, My profile).
    if (section === 'action') { if (activeTab.activeView !== 'ai') setActiveView('ai'); return; }
    if (section === 'inbox') { if (activeTab.activeView !== 'inbox') setActiveView('inbox'); return; }
    if (section === 'note') { if (activeTab.activeView !== 'note') setActiveView('note'); return; }
    if (railSectionOf(activeTab.activeView) === section) return;
    if (section === 'work') {
      // The first time: the first Vision.
      const last = lastActivityScreen.current;
      if (last && last.spaceId === activeSpaceId) openInTab(last.view, last.navigation);
      else openInTab('vision', { portfolioId: null, visionId: visions[0]?.id ?? null });
      return;
    }
    setActiveNavigation({ workerId: null, unitId: null });
    setActiveView('team');
  };
  // A Sustainment's rail button opens its page in this tab, as a place does.
  const handleOpenSustainment = (id: string) => {
    setActiveNavigation({ sustainmentId: id, sustainmentFunctionId: null, sustainmentScreen: null, sustainmentRecordId: null });
    setActiveView('sustainment');
  };
  // The rail's "+" opens the console on making a new Sustainment.
  const handleCreateSustainment = () => {
    setActiveNavigation({ sustainmentId: null, sustainmentFunctionId: null, sustainmentScreen: null, sustainmentRecordId: null, sustainmentAddFunction: false });
    setActiveView('sustainment-console');
  };

  // Item opens get a tab of their own (tabState.ts): a followed Object,
  // a searched Element, an Automation's Portfolio — the tab already
  // showing the item is focused, a new one is opened otherwise, and the
  // tab the item was opened from keeps its place and its history. The
  // new tab's navigation starts clean (the item, not the source tab's
  // leftovers).
  const openItem = (view: string, nav?: Partial<NavigationState>) => {
    const navigation = navigationForView({ objectId: null, ...nav }, view);
    const next = openScreen({ tabs, activeTabId }, { view, navigation }, (s) => makeNewTab(s.view, s.navigation));
    applyTabState(next);
    setSidebarOverlay(false);
  };
  // A link from outside the app, found and in this Space (AppContent):
  // open it as ⌘K would. Nothing found, or not theirs to see: the Inbox,
  // and a word why — without saying which of the two it was.
  const pendingDeepLink = usePendingDeepLink();
  useEffect(() => {
    if (!pendingDeepLink) return;
    if (pendingDeepLink !== 'missing' && (!pendingDeepLink.placed || (pendingDeepLink.spaceId && pendingDeepLink.spaceId !== activeSpaceId))) return;
    // After this render: the shell may have just switched Space.
    const timer = setTimeout(() => {
      clearPendingDeepLink();
      if (pendingDeepLink === 'missing') {
        setActiveView('inbox');
        notifyError(null, t('That link could not be opened. It may have been deleted, or you may not have access.'));
      } else if (pendingDeepLink.view === 'inbox') setActiveView('inbox');
      else openItem(pendingDeepLink.view, pendingDeepLink.nav);
    }, 0);
    return () => clearTimeout(timer);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingDeepLink, activeSpaceId]);
  // The strip's and palette's tab operations. A fresh tab opens at the home view.
  const handleCloseTab = (tabId: string) => applyTabState(closeTab({ tabs, activeTabId }, tabId, () => makeNewTab(getCachedHomeViewId())));
  const handleNewTab = () => applyTabState(newTab({ tabs, activeTabId }, () => makeNewTab(getCachedHomeViewId())));

  // A page asked for another screen (an Element's "Open in" → its Note, a new
  // deck): an item (a deep selection naming a thing) opens in a tab of
  // its own; a plain view switch (a new deck) reuses this tab, and its
  // route when one is given. Re-subscribed each render, so it always
  // writes to the tab active now.
  useEffect(() => {
    const onOpen = (e: Event) => {
      const { view, nav } = (e as CustomEvent<OpenInAppDetail>).detail;
      const navigation = navigationForView({ objectId: null, ...nav }, view);
      if (isItemScreen({ view, navigation })) {
        openItem(view, nav);
        return;
      }
      if (nav) setActiveNavigation(nav);
      setActiveView(view);
    };
    window.addEventListener(OPEN_IN_APP_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_IN_APP_EVENT, onOpen);
  });

  // Settings opens in place and remembers where it came from, so the
  // sidebar's Back returns to that view — the one navigation target a
  // viewer needs a way back FROM, not just a way to switch away from.
  // Remember the open screen for a reload of this browser tab.
  const settingsSection = useActiveSettingsSection();
  useEffect(() => {
    writeOpenScreen(activeSpaceId, {
      view: storedTab.activeView,
      navigation: storedTab.navigation,
      settingsReturn: storedTab.activeView === 'settings' ? settingsReturnView : null,
      settings: { section: settingsSection },
    });
  }, [activeSpaceId, storedTab.activeView, storedTab.navigation, settingsReturnView, settingsSection]);
  useEffect(() => {
    writeOpenTabs(activeSpaceId, {
      tabs: tabs.map((tab) => ({ view: tab.activeView, navigation: tab.navigation })),
      active: tabs.findIndex((tab) => tab.id === storedTab.id),
    });
  }, [activeSpaceId, tabs, storedTab.id]);
  const handleOpenSettings = () => {
    if (activeTab.activeView === 'settings') return;
    setSettingsReturnView(activeTab.activeView);
    setActiveView('settings');
  };
  const queryClient = useQueryClient();
  // Back from an integration sign-in (integration-oauth): drop the parameters
  // from the URL, confirm the sign-in as this person (POST /finish — nothing
  // is stored before that) and open the screen it started from (Settings or
  // Copilot chat for CM-03) while refreshing cached integration state (CM-02).
  useEffect(() => {
    const result = readOAuthReturn(window.location.search);
    if (!result) return;
    window.history.replaceState(window.history.state, '', stripOAuthReturn(window.location.href));
    const dest = takeOAuthReturnDestination();
    const settingsPage = dest?.kind === 'settings' ? (dest.page ?? 'connectors') : (takeOAuthReturnSettingsPage() ?? 'connectors');
    if (dest?.kind !== 'ai') setActiveSettingsSection(settingsPage);
    void completeOAuthReturn(result, finishIntegrationOAuth).finally(() => {
      void queryClient.invalidateQueries({ queryKey: ['integrations'] });
      setTabs(prev => prev.map(t => (t.id === activeTabId ? { ...t, activeView: dest?.kind === 'ai' ? 'ai' : 'settings' } : t)));
    });
  }, [activeTabId, queryClient]);
  const handleCloseSettings = () => {
    const back = settingsReturnView ?? initialTab.activeView;
    setActiveView(back && back !== 'settings' ? back : 'inbox');
    setSettingsReturnView(null);
  };

  // Every screen keeps the sidebar: it is the only way between surfaces.
  const aiScreen = activeTab.activeView === 'ai';
  const [discoverOpen, setDiscoverOpen] = useState(false);
  // The AI pop-up — open state shared by the status bar's button, ⌘L and the
  // pop-up's own close. It starts closed, so the work has the whole page
  // until someone asks for it. On Slides it is the open deck's assistant.
  const [copilotOpen, handleCopilotOpenChange] = useState(false);
  const onSlides = activeTab.activeView === 'slides';
  // The pop-up's expand button opens the AI screen; the screen's shrink
  // button goes back to where the person was, with the pop-up open.
  const lastViewRef = useRef('inbox');
  useEffect(() => {
    if (activeTab.activeView !== 'ai') lastViewRef.current = activeTab.activeView;
  }, [activeTab.activeView]);
  // On Slides the panel is the open deck's assistant; anywhere else it is the
  // conversation, tied to no screen.
  const subject: CopilotSubject = activeTab.activeView === 'slides' ? { kind: 'slides' } : null;
  // Expand/minimize move between the pop-up and the AI screen — the
  // two windows onto the one conversation. They mark the visibility
  // change as a carry so arriving through them keeps the talk going
  // (CopilotArrivalWatcher consumes the flag).
  const aiCarryRef = useRef(false);
  const handleExpandAi = () => {
    aiCarryRef.current = true;
    handleCopilotOpenChange(false);
    setActiveView('ai');
  };
  const handleMinimizeAi = () => {
    aiCarryRef.current = true;
    setActiveView(lastViewRef.current);
    handleCopilotOpenChange(true);
  };
  const [pendingNewNote, setPendingNewNote] = useState(0);
  // The workspace owns the Object creation popup.
  const [objectPopupOpen, setObjectPopupOpen] = useState(false);
  // Where the open Object popup was raised from (a Board's "+"), if anywhere.
  const [objectPopupContext, setObjectPopupContext] = useState<CreateObjectContext | null>(null);
  const [objectPopupWorkers, setObjectPopupWorkers] = useState<Worker[]>([]);
  const keyMissing = useModelKeyCheck();
  const previousSpaceIdRef = useRef(activeSpaceId);

  const openObjectPopup = useCallback((context?: CreateObjectContext) => {
    setObjectPopupContext(context ?? null);
    setObjectPopupOpen(true);
  }, []);
  // The sidebar's "+" in Notebook mode — the same quick-create card,
  // asking for the notebook's name.
  const [notebookPopupOpen, setNotebookPopupOpen] = useState(false);
  const openNotebookPopup = useCallback(() => setNotebookPopupOpen(true), []);
  // A new Vision: the same card, from the Portfolio place's "+", its list
  // and its empty page.
  const [visionPopupOpen, setVisionPopupOpen] = useState(false);
  const openVisionPopup = useCallback(() => setVisionPopupOpen(true), []);
  const { createNode: createNoteNode, deleteNode: deleteNoteNode } = useNotes();

  // Fetch the Space's workers when the popup opens (lazy — keeps the first
  // paint cheap and re-runs when the Space changes).
  useEffect(() => {
    if (!objectPopupOpen) return;
    fetchAllWorkers()
      .then(setObjectPopupWorkers)
      .catch((e) => console.error('Failed to load workers for object popup', e));
  }, [objectPopupOpen, activeSpaceId]);

  const { objectTypes } = useSpaceTypes();

  // Narrow windows: the sidebar steps aside so the page keeps its width —
  // always, whatever was chosen; it can still be peeked at as a drawer. Wide
  // windows: it comes back as the person last left it (shown, if they never
  // chose). Only acts when the window CROSSES the breakpoint, so a manual
  // toggle still sticks within a given size band.
  // `wasNarrow` lives in a ref (not a closure local) so it can't
  // go stale across re-renders / HMR, and we sync once on mount so the
  // sidebar always matches the current width band on load.
  const wasNarrowRef = useRef<boolean | null>(null);
  useEffect(() => {
    const apply = () => {
      const narrow = window.innerWidth < SIDEBAR_AUTO_COLLAPSE_WIDTH;
      if (wasNarrowRef.current === narrow) return;
      wasNarrowRef.current = narrow;
      setSidebarCollapsed(narrow ? true : readSidebarCollapsedChoice() ?? false);
      setSidebarOverlay(false);
    };
    apply(); // sync to the current width band immediately
    window.addEventListener('resize', apply);
    return () => window.removeEventListener('resize', apply);
  }, []);

  const { data: explorerData, loading, error, refetch } = useSpaceExplorer(activeSpaceId);

  useEffect(() => {
    if (previousSpaceIdRef.current === activeSpaceId) return;
    previousSpaceIdRef.current = activeSpaceId;
    // The other tabs show things of the Space left behind.
    setTabs((prev) => prev.filter((tab) => tab.id === activeTabId).map((tab) => ({ ...tab, navigation: navigationAfterSpaceChange(tab.navigation) })));
  }, [activeSpaceId, activeTabId]);

  const handleCreateNew = (type: 'object' | 'note') => {
    if (type === 'note') {
      setActiveView('note');
      setPendingNewNote((n) => n + 1);
      return;
    }
    openObjectPopup();
  };

  const handleObjectCreated = (id: string) => {
    setActiveView('objects');
    setActiveNavigation({ objectId: id });
    void refetch();
  };

  // PanelLeft button in the top strip. The right behaviour
  // depends on whether the window is wide enough to show the sidebar AND the
  // island side-by-side:
  // - Visible → hide it (island goes full-width).
  // - Hidden + WIDE window → pin it back in flow, so sidebar + island are
  //   both fully shown (no drawer, no dimmed island).
  // - Hidden + NARROW window → there isn't room for both, so reveal it as a
  //   floating drawer over a scrim (island dimmed behind, only sidebar
  //   interactive) instead of squishing the island.
  // A change to the pinned state is the person's choice and is stored;
  // the narrow drawer is a peek, not a choice, and stores nothing.
  const handleSidebarToggle = () => {
    const narrow = typeof window !== 'undefined' && window.innerWidth < SIDEBAR_AUTO_COLLAPSE_WIDTH;
    if (!sidebarCollapsed) {
      // Currently visible (pinned or overlay) → hide.
      setSidebarCollapsed(true);
      setSidebarOverlay(false);
      storeSidebarCollapsedChoice(true);
    } else if (narrow) {
      setSidebarOverlay((v) => !v); // drawer reveal / dismiss
    } else {
      setSidebarCollapsed(false);   // wide → re-pin, both visible
      setSidebarOverlay(false);
      storeSidebarCollapsedChoice(false);
    }
  };

  // ⌘\ shows and hides the sidebar (its header button hides it too).
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.key !== '\\') return;
      e.preventDefault();
      handleSidebarToggle();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  });
  // Choosing anything from the sidebar dismisses the overlay, so the tap
  // lands straight on the chosen screen (a no-op while the sidebar is pinned).
  const handleSidebarViewChange = (view: string) => {
    updateTab(activeTab.id, { activeView: view });
    setSidebarOverlay(false);
  };
  // A row that names a thing opens its screen and the thing in one step, so
  // one Back leaves it.
  const handleSidebarOpen = (view: string, nav: Partial<NavigationState> = {}) => {
    openInTab(view, nav);
    setSidebarOverlay(false);
  };
  const handleSidebarNavigate = (nav: Partial<NavigationState>) => {
    setActiveNavigation(nav);
    setSidebarOverlay(false);
  };
  const handleSidebarCreateNew = (type: 'object') => {
    handleCreateNew(type);
    setSidebarOverlay(false);
  };

  // Views that read nothing from the Space's Objects paint without waiting
  // for them — and without being blocked when they fail.
  const standsAlone = ['inbox', 'profile'].includes(activeTab.activeView);
  if (loading && !standsAlone) {
    return <AppShellSkeleton />;
  }

  if (error && !standsAlone) {
    return (
      <div className="h-dvh flex items-center justify-center bg-background">
        <div className="text-center p-6 rounded-lg bg-card border border-border max-w-sm">
          <div className="text-destructive text-[13px] leading-5 font-medium mb-2">{t('Connection Error')}</div>
          <div className="text-muted-foreground text-[12px] leading-4 mb-4">{error.message}</div>
          <button onClick={() => refetch()} className="px-3 py-1.5 bg-muted hover:bg-[var(--surface-strong)] text-foreground rounded text-[12px] leading-4 transition-colors">
            {t('Try Again')}
          </button>
        </div>
      </div>
    );
  }

  return (
    <ExplorerDataProvider value={explorerData}>
    <WorkspaceActionsProvider onOpenCreateObject={openObjectPopup} onOpenCreateNotebook={openNotebookPopup} onOpenCreateVision={openVisionPopup}>
    <CopilotProvider>
    <CopilotArrivalWatcher visible={aiScreen || copilotOpen} carryRef={aiCarryRef} />
    <div
      className="h-dvh flex flex-col overflow-hidden bg-background text-foreground"
      style={{
        paddingTop: 'env(safe-area-inset-top)',
        paddingBottom: 'env(safe-area-inset-bottom)',
        paddingLeft: 'env(safe-area-inset-left)',
        paddingRight: 'env(safe-area-inset-right)',
      }}
    >
      <div className="relative flex-1 flex overflow-hidden">
        {/* The ModeRail, sunk into the window's ground (the sidebar tone,
            around the island): no frame of its own.
            With the drawer open the two are one panel over the window's full
            height, on the sidebar's ground; the scrim stops at its edge. */}
        <ModeRail active={railSectionOf(activeTab.activeView)} onSelect={handleRailSelect}
          activeView={activeTab.activeView} sustainmentId={activeTab.navigation.sustainmentId ?? null}
          onOpenSustainment={handleOpenSustainment} onCreateSustainment={handleCreateSustainment}
          onOpenView={handleSidebarViewChange} onSettings={handleOpenSettings}
          className={sidebarCollapsed && sidebarOverlay ? 'island-sidebar z-50 !bg-white max-md:!pt-1 dark:!bg-card' : 'max-md:hidden'} />

        <div className="relative flex-1 flex flex-col overflow-hidden py-1.5 pr-1.5 max-md:pl-1.5">
        {/* The drawer's scrim dims only the screen beside it: the rail and the
            drawer stay lit, so where you are reads on both. */}
        {sidebarCollapsed && sidebarOverlay && (
          <div
            className="absolute inset-0 z-40 bg-black/45"
            onClick={() => setSidebarOverlay(false)}
            aria-hidden="true"
          />
        )}
        {/* On a phone the rail and the sidebar are one drawer, so the strip
            opens it over every screen; on a wide window a screen without a
            sidebar has none to show. */}
        <TabStrip key={activeSpaceId} tabs={tabs} activeTabId={activeTab.id}
          sidebar={{ visible: sidebarOverlay || (!sidebarCollapsed && !sidebarless), onToggle: sidebarless && !phone ? undefined : handleSidebarToggle }}
          history={{ canGoBack, canGoForward, onBack: () => stepInApp(true), onForward: () => stepInApp(false) }}
          onSelect={(id) => applyTabState(switchTab({ tabs, activeTabId }, id))} onClose={handleCloseTab} onNew={handleNewTab}
          onReorder={(ids) => applyTabState(reorderTabs({ tabs, activeTabId }, ids))}>
          <Shelf onSelect={handleRailSelect} onNavigate={setActiveNavigation} onViewChange={handleSidebarViewChange} />
        </TabStrip>
        {/* One island holds the sidebar and the screen it opens, on one
            ground with a hairline between them; the Copilot,
            when open, is an island of its own on the right. */}
        <div className="flex-1 flex overflow-hidden gap-1.5">
          {/* The main island keeps its rim but casts no shadow on the ground. */}
          <div className="flex-1 flex overflow-hidden bg-card rounded-lg gloss-island shadow-none">
            {/* Closed, the sidebar is a drawer: its holder covers the window
                right of the rail (DRAWER_AREA) and clips it while it slides
                in and out. */}
            {!sidebarless && (<div className={sidebarCollapsed ? DRAWER_AREA : 'relative flex shrink-0'}>
            <div className={`flex shrink-0 overflow-hidden ${sidebarCollapsed ? '' : 'border-r border-sidebar-border'}`}>
            <AppSidebar
              onToggleSidebar={handleSidebarToggle}
              navigation={activeTab.navigation}
              onNavigate={handleSidebarNavigate}
              activeView={activeTab.activeView}
              onViewChange={handleSidebarViewChange}
              onOpen={handleSidebarOpen}
              onOpenItem={openItem}
              onOpenSettings={handleOpenSettings}
              onCloseSettings={handleCloseSettings}
              onRefresh={refetch}
              width={260}
              collapsed={sidebarCollapsed}
              overlay={sidebarCollapsed && sidebarOverlay}
              onCreateNew={handleSidebarCreateNew}
              onSearch={() => setDiscoverOpen(true)}
            />
            </div>
            </div>)}
            {/* The open tool's own list (Tables, Artifacts, People …), left
                of what it opens; the Workspace has none. */}
            <ModePanel activeView={activeTab.activeView} navigation={activeTab.navigation}
              onNavigate={handleSidebarNavigate} onViewChange={handleSidebarViewChange}
              phone={phone} drawerOpen={sidebarOverlay} onCloseDrawer={() => setSidebarOverlay(false)} />
            <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
            {
              // Render every kept view's tree; only the active one is visible.
              // The others stay mounted so their internal state (the open tab,
              // expand state, scroll, edit drafts, etc.) survives a swap.
              tabs.map((tab) => {
                const isActive = tab.id === activeTab.id;
                return (
                  <div
                    key={tab.id}
                    className={isActive ? 'flex-1 flex flex-col overflow-hidden' : 'hidden'}
                    aria-hidden={!isActive}
                  >
                    <MainContent
                      activeActivity={tab.activeView}
                      navigation={tab.navigation}
                      onNavigate={(nav) => updateTabNavigation(tab.id, nav)}
                      onViewChange={(view) => updateTab(tab.id, { activeView: view })}
                      onOpenHere={(view, nav) => openInTab(view, nav, tab)}
                      onRefresh={refetch}
                      pendingNewNote={isActive ? pendingNewNote : 0}
                      onNewNoteHandled={() => setPendingNewNote(0)}
                      onMinimizeAi={handleMinimizeAi}
                      aiSubject={subject}
                    />
                  </div>
                );
              })
            }
            </div>
          </div>
          {!aiScreen && (
            <ClaywareCopilotPanel open={copilotOpen} onOpenChange={handleCopilotOpenChange}
              subject={subject}
              variant="floating" onExpand={onSlides ? undefined : handleExpandAi} />
          )}
        </div>
        </div>
      </div>

      {/* Global ⌘K command palette */}
      <CommandPalette returnTo={{ view: activeTab.activeView, objectId: activeTab.navigation.objectId ?? null, portfolioId: activeTab.navigation.portfolioId ?? null, visionId: activeTab.navigation.visionId ?? null }} onNavigate={setActiveNavigation} onViewChange={setActiveView} onOpenItem={openItem} onNewTab={handleNewTab} onOpenSettings={handleOpenSettings} canGoBack={canGoBack} onGoBack={() => stepInApp(true)} canGoForward={canGoForward} onGoForward={() => stepInApp(false)} />
      <DiscoverModal open={discoverOpen} onOpenChange={setDiscoverOpen} />

      {/* Global C → quick-add Element popup. Context Object = the one open in
          the active tab (objects view only — other views keep a stale
          navigation.objectId around). */}
      <QuickAddElementLauncher
        contextObjectId={activeTab.activeView === 'objects' ? activeTab.navigation.objectId ?? null : null}
        onRefresh={refetch}
      />

      {/* Quick-create cards — one shape for every "+": the Notebook card and
          the Object card here (Linear-style, no full-page form); Portfolio
          and Table cards live in their surfaces. */}
      <QuickAddNotebookPopup
        open={notebookPopupOpen}
        onClose={() => { setNotebookPopupOpen(false); setNextNotebookFolder(null); }}
        onSubmit={async (name) => {
          const { folder, page } = await seedNotebook(createNoteNode, deleteNoteNode, name);
          // Made from an Artifacts folder: it goes in that folder.
          await placeNewNotebook(folder.id);
          setActiveView('note');
          setActiveNavigation({ noteFolderId: folder.id, noteSectionId: null, noteId: page.id });
        }}
      />
      <QuickAddVisionPopup
        open={visionPopupOpen}
        onClose={() => setVisionPopupOpen(false)}
        onSubmit={async ({ name, description, artifactKeys }) => {
          const vision = await createVision(name, description);
          await addToNew(placeArtifacts({ kind: 'vision', id: vision.id }, artifactKeys));
          setActiveNavigation({ visionId: vision.id, portfolioId: null });
          setActiveView('vision');
        }}
      />
      <QuickAddObjectPopup
        open={objectPopupOpen}
        onClose={() => setObjectPopupOpen(false)}
        workers={objectPopupWorkers}
        keyMissing={keyMissing}
        types={objectTypes}
        contextLabel={objectPopupContext?.portfolio?.name}
        defaultPortfolioId={objectPopupContext?.portfolio?.id}
        onSubmit={async (input) => {
          const created = await createObject({
            activity_space_id: activeSpaceId,
            name: input.name,
            description: input.description ?? null,
            type: input.type ?? null,
            lead_id: input.leadWorkerId ?? null,
            due_date: input.dueDate ?? null,
          });
          await placeNewObject(created.id, input);
          handleObjectCreated(created.id);
        }}
      />
    </div>
    </CopilotProvider>
    </WorkspaceActionsProvider>
    </ExplorerDataProvider>
  );
}
