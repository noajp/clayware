'use client';

import type React from 'react';
import { NavActivityIcon, NavInboxIcon, NavNoteIcon, NavTeamsIcon } from '@/Frame/sidebar/NavIcons';
import { ClayChat } from '@/ui/icons';

// The ModeRail's places, left of the sidebar. A Space holds three things:
// Action (Clay's face; opens the Agent's chat), Work (the Visions, each
// with its Portfolios and their Objects) and its Sustainments, one button
// each, drawn by the rail itself. Beside them, Inbox (the notifications)
// and the Notebook (the person's Notes, its folders in the sidebar).
// Until the person drags them, the top of the rail reads Inbox, Action,
// Work, Notebook, a line, then the Sustainments; the person orders the places
// and the Sustainments by dragging, each on its own side of the line. At the foot, Team (the organisation's
// units and who is in them). Action and Inbox are whole screens with no
// sidebar; Work and Team pick what the sidebar lists. My profile,
// opened from the avatar, lists the person's Notes and Elements too.

export type RailSection = 'action' | 'work' | 'note' | 'inbox' | 'team';

export interface RailSectionMeta {
  id: RailSection;
  label: string;
  icon: React.ComponentType<{ size?: number }>;
  /** Drawn at the foot of the rail, above Settings, instead of at the top. */
  foot?: true;
}

export const RAIL_SECTIONS: readonly RailSectionMeta[] = [
  { id: 'inbox', label: 'Inbox', icon: NavInboxIcon },
  { id: 'action', label: 'Action', icon: ClayChat },
  { id: 'work', label: 'Work', icon: NavActivityIcon },
  { id: 'note', label: 'Notebook', icon: NavNoteIcon },
  { id: 'team', label: 'Team', icon: NavTeamsIcon, foot: true },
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

/** The key a top-of-rail button is ordered by: a place or a Sustainment. */
export const placeKey = (id: RailSection) => `place:${id}`;
export const sustainmentKey = (id: string) => `sustainment:${id}`;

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
