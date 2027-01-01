'use client';

import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { pinnedShelf, type ShelfItem } from '@/Frame/railSections';

// Which of the Shelf's items (Inbox, Notebook, Team) the person keeps on the rail. Kept in this
// browser, as the rail's order is; read through a store so the rail, the
// Shelf and another window all show the same.

const PINS_KEY = 'clayware.rail-pins';
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  window.addEventListener('storage', fn);
  return () => { listeners.delete(fn); window.removeEventListener('storage', fn); };
};
const readRaw = (): string | null => {
  try { return window.localStorage.getItem(PINS_KEY); } catch { return null; }
};

export function useRailPins(): { pinned: ShelfItem[]; toggle: (item: ShelfItem) => void } {
  const raw = useSyncExternalStore(subscribe, readRaw, () => null);
  const pinned = useMemo(() => pinnedShelf(raw), [raw]);
  const toggle = useCallback((item: ShelfItem) => {
    const now = pinnedShelf(readRaw());
    const next = now.includes(item) ? now.filter((x) => x !== item) : [...now, item];
    try { window.localStorage.setItem(PINS_KEY, JSON.stringify(next)); } catch { return; }
    listeners.forEach((l) => l());
  }, []);
  return { pinned, toggle };
}
