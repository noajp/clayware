import type { NavigationState } from '@/types/navigation';
import type { ScreenSnapshot } from '@/Frame/historyState';
import { retiredScreen } from '@/Frame/shownView';

// The screen a browser tab has open — its view, where it is inside that view,
// where Settings goes back to, and the Settings page — and the app's own tabs
// in the strip, kept for this tab
// (sessionStorage) and this Space, so a reload opens the same screens instead
// of the home view. Another browser tab keeps its own. Nothing here is
// needed to render: a missing or unreadable entry opens the home view.

export interface OpenScreen {
  view: string;
  navigation: NavigationState;
  /** Where Settings' Back goes, when Settings is open. */
  settingsReturn: string | null;
  /** The Settings page. */
  settings: { section: string } | null;
}

const KEY = 'clayware.open-screen.v1';
const keyFor = (spaceId: string) => `${KEY}:${spaceId}`;
const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null);
const str = (v: unknown) => (typeof v === 'string' && v ? v : null);
/** A screen stored under the Portfolio's former key `strategyId` reads it as
 *  `portfolioId`. */
const withPortfolioId = (nav: Record<string, unknown> | null) => {
  if (!nav || !('strategyId' in nav)) return nav;
  const { strategyId, ...rest } = nav;
  return { ...rest, portfolioId: rest.portfolioId ?? strategyId };
};

/** Pure. A stored screen, kept only when its view is one the shell has. A
 *  one-time request riding on the navigation (open the create dialog) is not
 *  carried into the next load. */
export function openScreenFrom(raw: unknown, isView: (view: string) => boolean): OpenScreen | null {
  const x = obj(raw);
  // A view the shell no longer has opens where it lives now.
  const retired = retiredScreen(str(x?.view) ?? '');
  const view = retired?.view ?? str(x?.view);
  const stored = withPortfolioId(obj(x?.navigation));
  const nav = stored && retired ? { ...stored, ...retired.navigation } : stored;
  if (!x || !view || !isView(view) || !nav) return null;
  const { portfolioCreate: _once, strategyCreate: _onceBefore, sustainmentAddFunction: _add, ...navigation } = nav;
  void _once;
  void _onceBefore;
  void _add;
  // Back from an Element goes to a view the shell has, or to its Object.
  const elementReturn = withPortfolioId(obj(navigation.elementReturn));
  const back = str(elementReturn?.view);
  const backView = back ? retiredScreen(back)?.view ?? back : null;
  if (elementReturn) navigation.elementReturn = !backView ? elementReturn : isView(backView) ? { ...elementReturn, view: backView } : null;
  const storedReturn = str(x.settingsReturn);
  const settingsReturn = storedReturn ? retiredScreen(storedReturn)?.view ?? storedReturn : null;
  const s = obj(x.settings);
  const section = str(s?.section);
  return {
    view,
    navigation: { ...(navigation as Partial<NavigationState>), objectId: str(navigation.objectId) } as NavigationState,
    settingsReturn: settingsReturn && isView(settingsReturn) ? settingsReturn : null,
    settings: section ? { section } : null,
  };
}

/** The strip's tabs: what each shows, and which one is in front. */
export interface OpenTabs { tabs: ScreenSnapshot[]; active: number }

/** Pure. Stored tabs, without the ones that can no longer be read; null when
 *  the one in front is among those. */
export function openTabsFrom(raw: unknown, isView: (view: string) => boolean): OpenTabs | null {
  const x = obj(raw);
  const stored = Array.isArray(x?.tabs) ? x.tabs : [];
  const read = stored.map((tab) => openScreenFrom(tab, isView));
  const front = typeof x?.active === 'number' ? read[x.active] : null;
  if (!front) return null;
  const kept = read.filter((tab) => tab !== null);
  return { tabs: kept.map(({ view, navigation }) => ({ view, navigation })), active: kept.indexOf(front) };
}

const TABS_KEY = 'clayware.open-tabs.v1';

/** The tabs this browser tab last had open in the Space, or null. */
export function readOpenTabs(spaceId: string, isView: (view: string) => boolean): OpenTabs | null {
  try {
    const raw = window.sessionStorage.getItem(`${TABS_KEY}:${spaceId}`);
    return raw ? openTabsFrom(JSON.parse(raw), isView) : null;
  } catch {
    return null;
  }
}

export function writeOpenTabs(spaceId: string, open: OpenTabs): void {
  try {
    window.sessionStorage.setItem(`${TABS_KEY}:${spaceId}`, JSON.stringify(open));
  } catch {
    // As writeOpenScreen: the next load opens one tab.
  }
}

/** The screen this browser tab last had open in the Space, or null. */
export function readOpenScreen(spaceId: string, isView: (view: string) => boolean): OpenScreen | null {
  try {
    const raw = window.sessionStorage.getItem(keyFor(spaceId));
    return raw ? openScreenFrom(JSON.parse(raw), isView) : null;
  } catch {
    return null;
  }
}

export function writeOpenScreen(spaceId: string, screen: OpenScreen): void {
  try {
    window.sessionStorage.setItem(keyFor(spaceId), JSON.stringify(screen));
  } catch {
    // A private window or full storage: the next load opens the home view.
  }
}
