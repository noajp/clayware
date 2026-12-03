'use client';

import { useMemo, useSyncExternalStore } from 'react';
import type { ActionItem } from '@/Function/shared/ActionMenus';
import { DropdownMenuItem, DropdownMenuSeparator, MenuCheck } from '@/ui/dropdown-menu';
import { MenuIcon } from '@/ui/icons/MenuIcon';

// Which sections of a concept's page this person has hidden — a Vision's
// Artifacts, a Portfolio's Objects… Hidden from a section's own
// "…", shown again from the page's "…" beside its name. Kept in this
// browser, per kind of page, so hiding a section on one Portfolio hides it
// on every Portfolio.

const EVENT = 'clayware:section-visibility';
const storageKey = (page: string) => `clayware.hiddenSections.${page}`;
const EMPTY = '[]';

function read(page: string): string {
  try { return window.localStorage.getItem(storageKey(page)) ?? EMPTY; } catch { return EMPTY; }
}

function subscribe(listener: () => void) {
  window.addEventListener(EVENT, listener);
  window.addEventListener('storage', listener);
  return () => { window.removeEventListener(EVENT, listener); window.removeEventListener('storage', listener); };
}

/** Pure. The hidden set after turning one section on or off. */
export function toggledSections(hidden: readonly string[], id: string): string[] {
  return hidden.includes(id) ? hidden.filter((h) => h !== id) : [...hidden, id];
}

function write(page: string, hidden: string[]) {
  try { window.localStorage.setItem(storageKey(page), JSON.stringify(hidden)); } catch { /* private window */ }
  window.dispatchEvent(new Event(EVENT));
}

export function useHiddenSections(page: string) {
  const raw = useSyncExternalStore(subscribe, () => read(page), () => EMPTY);
  const hidden = useMemo(() => { try { return JSON.parse(raw) as string[]; } catch { return []; } }, [raw]);
  return {
    isHidden: (id: string) => hidden.includes(id),
    toggle: (id: string) => write(page, toggledSections(hidden, id)),
  };
}

/** The page "…"'s list of its sections: each checked while shown; choosing
 *  one hides or shows it. */
export function useSectionItems(page: string, sections: readonly { id: string; label: string }[]): ActionItem[] {
  const { isHidden, toggle } = useHiddenSections(page);
  return sections.map((s, i) => ({
    key: `section-${s.id}`,
    label: s.label,
    icon: isHidden(s.id) ? 'hide' : 'show',
    checked: !isHidden(s.id),
    onSelect: () => toggle(s.id),
    separatorBefore: i === 0,
  }));
}

/** The same list as `DropdownMenuItem`s, for a page "…" built as a dropdown
 *  of its own (an Object's, an Element's). */
export function SectionMenuItems({ page, sections }: { page: string; sections: readonly { id: string; label: string }[] }) {
  const { isHidden, toggle } = useHiddenSections(page);
  return (
    <>
      <DropdownMenuSeparator />
      {sections.map((s) => (
        <DropdownMenuItem key={s.id} onSelect={(e) => { e.preventDefault(); toggle(s.id); }}>
          <MenuIcon name={isHidden(s.id) ? 'hide' : 'show'} />
          <span className="flex-1 truncate">{s.label}</span>
          {!isHidden(s.id) && <MenuCheck />}
        </DropdownMenuItem>
      ))}
    </>
  );
}
