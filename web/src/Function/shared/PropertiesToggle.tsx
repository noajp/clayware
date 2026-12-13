'use client';

import { useSyncExternalStore } from 'react';
import { PanelRight } from '@/ui/icons';
import { useI18n } from '@/Function/i18n/I18nProvider';

// Whether a concept page shows its Properties rail, and the button that opens
// and closes it (at the right of the page's tabs, or of its header). One
// choice for every page of that kind, kept in this browser; the button and the
// page that draws the rail may be different components, so the choice is a
// small store both read.

const key = (page: string) => `clayware.propertiesRail.${page}`;
const listeners = new Set<() => void>();

function readOpen(page: string): boolean {
  if (typeof window === 'undefined') return true;
  try { return window.localStorage.getItem(key(page)) !== 'closed'; } catch { return true; }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function usePropertiesRail(page: string): [boolean, () => void] {
  const open = useSyncExternalStore(subscribe, () => readOpen(page), () => true);
  const toggle = () => {
    try { window.localStorage.setItem(key(page), readOpen(page) ? 'closed' : 'open'); } catch { /* private window */ }
    for (const l of listeners) l();
  };
  return [open, toggle];
}

/** The button that opens and closes a page's Properties rail. */
export function PropertiesToggle({ page }: { page: string }) {
  const { t } = useI18n();
  const [open, toggle] = usePropertiesRail(page);
  const label = t(open ? 'Hide properties' : 'Show properties');
  return (
    <button type="button" onClick={toggle} title={label} aria-label={label} aria-pressed={open}
      className={`flex size-7 shrink-0 items-center justify-center rounded-md transition-colors hover:bg-[var(--surface-strong)] hover:text-foreground ${open ? 'text-foreground' : 'text-muted-foreground'}`}>
      <PanelRight size={16} />
    </button>
  );
}
