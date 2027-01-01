'use client';

import type React from 'react';
import { NavActivityIcon, NavInboxIcon, NavNoteIcon, NavTeamsIcon } from '@/Frame/sidebar/NavIcons';
import { ClayChat } from '@/ui/icons';

// The ModeRail's places, left of the sidebar. A Space holds three things:
// Action (the Agent's face; opens the Agent's chat), Work (the Visions, each
// with its Portfolios and their Objects) and its Sustainments, one button
// each, drawn by the rail itself. Inbox (the notifications), the
// Notebook (the person's Notes, its folders in the sidebar) and Team (the
// organisation's units and who is in them) are the Shelf: they open from
// the buttons at the right end of the tab strip (Shelf.tsx), and the person may keep
// any of them on the rail too (railPins).
// The top of the rail reads the Shelf's items kept there, a line, Action,
// Work, a line, then the Sustainments; the person orders each group by
// dragging, on its own side of the lines. Action and Inbox are whole screens with no
// sidebar; Work and Team pick what the sidebar lists. My profile,
// opened from the avatar, lists the person's Notes and Elements too.

export type RailSection = 'action' | 'work' | 'note' | 'inbox' | 'team';

/** The places opened from the Shelf. */
export type ShelfItem = Extract<RailSection, 'inbox' | 'note' | 'team'>;

export interface RailSectionMeta {
  id: RailSection;
  label: string;
  icon: React.ComponentType<{ size?: number }>;
  /** Opened from the Shelf; on the rail only when the person keeps it there. */
  shelf?: true;
}

export const RAIL_SECTIONS: readonly RailSectionMeta[] = [
  { id: 'inbox', label: 'Inbox', icon: NavInboxIcon, shelf: true },
  { id: 'action', label: 'Action', icon: ClayChat },
  { id: 'work', label: 'Work', icon: NavActivityIcon },
  { id: 'note', label: 'Notebook', icon: NavNoteIcon, shelf: true },
  { id: 'team', label: 'Team', icon: NavTeamsIcon, shelf: true },
];

const SECTION_OF_VIEW: Partial<Record<string, RailSection>> = {
  ai: 'action', inbox: 'inbox', note: 'note',
  vision: 'work', portfolio: 'work', objects: 'work', element: 'work',
  'portfolio-list': 'work', 'object-list': 'work', 'element-list': 'work',
  team: 'team', workload: 'team',
};

/** Pure. The rail place a view belongs to; null for one under none of them
 *  (Settings, a Sustainment, My profile opened from the avatar, and the
 *  tools opened from a page: Table, Artifacts). */
export function railSectionOf(view: string): RailSection | null {
  return SECTION_OF_VIEW[view] ?? null;
}

/** Pure. The Shelf's items kept on the rail, from what this browser saved: known
 *  ones, once each. Nothing saved, or nothing readable, keeps none. */
export function pinnedShelf(raw: string | null): ShelfItem[] {
  let saved: unknown;
  try { saved = JSON.parse(raw ?? '[]'); } catch { return []; }
  if (!Array.isArray(saved)) return [];
  const items = RAIL_SECTIONS.filter((s) => s.shelf).map((s) => s.id as ShelfItem);
  return items.filter((id) => saved.includes(id));
}

/** The key a top-of-rail button is ordered by: a place or a Sustainment. */
export const placeKey = (id: RailSection) => `place:${id}`;
export const sustainmentKey = (id: string) => `sustainment:${id}`;

/** Pure. The part of the rail a key stands in; a button moves only within it. */
export function railGroupOf(key: string): 'shelf' | 'place' | 'sustainment' {
  if (key.startsWith('sustainment:')) return 'sustainment';
  return RAIL_SECTIONS.some((s) => s.shelf && placeKey(s.id) === key) ? 'shelf' : 'place';
}

/** Keys a browser may have saved under the places' former ids. */
const SAVED_AS: Record<string, string> = { 'place:assistant': placeKey('action'), 'place:activity': placeKey('work') };

/** Pure. The rail's top in the person's order: the saved keys still on the
 *  rail, as saved, then the ones not yet placed (a new Sustainment, a new
 *  place), in their own order. A key no longer on the rail is dropped. */
export function orderRailKeys(keys: readonly string[], saved: readonly string[] | null): string[] {
  const present = new Set(keys);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of saved ?? []) {
    const k = SAVED_AS[raw] ?? raw;
    if (present.has(k) && !seen.has(k)) { seen.add(k); out.push(k); }
  }
  for (const k of keys) if (!seen.has(k)) out.push(k);
  return out;
}
