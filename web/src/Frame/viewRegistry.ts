import type React from 'react';
import {
  NavAiIcon,
  NavInboxIcon,
  NavMyTasksIcon,
  NavObjectsIcon,
  NavStrategyIcon,
  NavStrategyModeIcon,
  NavVisionIcon,
  NavNoteIcon,
  NavSettingsIcon,
  NavTableIcon, NavSlidesIcon, NavFilesIcon,
  NavTeamsIcon,
  NavSustainmentIcon,
  NavWorkloadIcon,
} from '@/Frame/sidebar/NavIcons';

// Single source of truth for the top-level *activity views* (the thing
// `AppTab.activeView` holds and `MainContent` switches on). Every surface that
// needs a view's label or icon — the sidebar's mode sections, the
// command palette — reads it from here, so the two can never drift apart.
//
// NOTE: this is a different axis from `ObjectTabType` (the tabs *inside* an
// Object detail — Board/Gantt/Calendar/...). Those live in TabBar and are
// intentionally not part of this registry.

export type ViewId =
  | 'inbox'
  | 'element'
  | 'objects'
  | 'strategy'
  | 'vision'
  | 'vision-list'
  | 'portfolio-list'
  | 'object-list'
  | 'element-list'
  | 'workload'
  | 'note'
  | 'tables'
  | 'files'
  | 'slides'
  | 'team'
  | 'settings'
  | 'profile'
  | 'account'
  | 'sustainment'
  | 'sustainment-console'
  | 'ai';

export interface ViewMeta {
  /** Sidebar / tab display label. */
  label: string;
  /** Nav icon, where the view has one. */
  icon?: React.ComponentType<{ size?: number }>;
}

export const VIEW_REGISTRY: Record<ViewId, ViewMeta> = {
  inbox:         { label: 'Inbox',       icon: NavInboxIcon },
  element:       { label: 'Elements',    icon: NavMyTasksIcon },
  objects:      { label: 'Objects',     icon: NavObjectsIcon },
  strategy:      { label: 'Portfolio',   icon: NavStrategyIcon },
  vision:        { label: 'Vision',      icon: NavStrategyModeIcon },
  'vision-list':    { label: 'Visions',     icon: NavVisionIcon },
  'portfolio-list': { label: 'Portfolios',  icon: NavStrategyIcon },
  'object-list':    { label: 'Objects',     icon: NavObjectsIcon },
  'element-list':   { label: 'Elements',    icon: NavMyTasksIcon },
  workload:      { label: 'Workload',    icon: NavWorkloadIcon },
  note:          { label: 'Notebook',    icon: NavNoteIcon },
  tables:        { label: 'Table',       icon: NavTableIcon },
  files:         { label: 'Artifacts',   icon: NavFilesIcon },
  slides:        { label: 'Slides',      icon: NavSlidesIcon },
  team:          { label: 'Team',        icon: NavTeamsIcon },
  settings:      { label: 'Settings',    icon: NavSettingsIcon },
  profile:       { label: 'My profile', icon: NavTeamsIcon },
  account:       { label: 'Account' },
  sustainment:   { label: 'Sustainment', icon: NavSustainmentIcon },
  'sustainment-console': { label: 'Sustainment console', icon: NavSustainmentIcon },
  ai:            { label: 'Agent',       icon: NavAiIcon },
};

