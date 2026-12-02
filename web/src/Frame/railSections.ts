'use client';

import type React from 'react';
import { NavAiIcon, NavActivityIcon, NavInboxIcon, NavTeamsIcon } from '@/Frame/sidebar/NavIcons';

// The ModeRail's places, left of the sidebar. A Space holds three things:
// Clay (its own mark; opens the Agent's chat), Activity (the Visions, each
// with its Portfolios and their Objects) and its Sustainments, one button
// each, drawn by the rail itself. At the foot, what is about people rather
// than the Space's work: Team (the organisation's units and who is in them)
// and Inbox. Clay and Inbox are whole screens with no sidebar; Activity and
// Team pick what the sidebar lists.

export type RailSection = 'assistant' | 'activity' | 'team' | 'inbox';

export interface RailSectionMeta {
  id: RailSection;
  label: string;
  icon: React.ComponentType<{ size?: number }>;
  /** Drawn at the foot of the rail, above Settings, instead of at the top. */
  foot?: true;
}

export const RAIL_SECTIONS: readonly RailSectionMeta[] = [
  { id: 'assistant', label: 'Clay', icon: NavAiIcon },
  { id: 'activity', label: 'Activity', icon: NavActivityIcon },
  { id: 'team', label: 'Team', icon: NavTeamsIcon, foot: true },
  { id: 'inbox', label: 'Inbox', icon: NavInboxIcon, foot: true },
];

const SECTION_OF_VIEW: Partial<Record<string, RailSection>> = {
  ai: 'assistant', inbox: 'inbox',
  vision: 'activity', strategy: 'activity', phase: 'activity', timeline: 'activity',
  objects: 'activity', 'domain-elements': 'activity', domains: 'activity', 'domain-overview': 'activity',
  team: 'team', workload: 'team',
};

/** Pure. The rail place a view belongs to; null for one under none of them
 *  (Settings, a Sustainment, the person's own screens opened from the
 *  profile — My Elements, Calendar — and the tools opened from a page:
 *  Notebook, Table, Artifacts). */
export function railSectionOf(view: string): RailSection | null {
  return SECTION_OF_VIEW[view] ?? null;
}
