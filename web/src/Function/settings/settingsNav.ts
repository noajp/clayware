'use client';

import { openInApp } from '@/Function/shared/appNavigation';
import type React from 'react';
import { useSyncExternalStore } from 'react';
import { SlidersHorizontal, User, Bell, KeyRound, Plug, Globe, UserRound, Users, Sparkles, Bot, Link2, Tag, FileText, Boxes, CircleCheck, CreditCard, ClayChat } from '@/ui/icons';
import { ObjectIcon, ElementIcon } from '@/Function/shared/conceptIcons';
import { NavPortfolioIcon, NavAutomationIcon } from '@/Frame/sidebar/NavIcons';

// Shared Settings navigation model + a tiny external store for the page
// in view. The settings nav lives in the AppSidebar (replacing the place's
// own list while in Settings mode); SettingsView renders the page the
// store names. Both read/write the store, so a nav click, a deep link and
// a restored screen all open the same page.
//
// One nav row is one page: nothing switches inside a page. The person's
// own settings come first, then one section per part of the Space, in the
// rail's order: Action (how the Agent and the AI work) and Work (Portfolio,
// Objects, Elements, in the order of the Work tree); the Space's
// administration last. A Sustainment is set up in its own console, so it
// has no section here.
// Only pages with something to set are listed. A thing whose settings fit
// one page is that page alone, under its own name (Portfolio): the row
// stands by itself, with no section label repeating it.

export interface SettingsNavItem {
  id: string;
  label: string;
  /** The page's heading, where the nav row is too short to stand alone
   *  ("Types" under Elements is headed "Element types"). */
  title?: string;
  /** What the page holds, for the nav's search — the names of its parts
   *  where the row's own name does not say them. */
  holds?: string[];
  icon: React.ComponentType<{ size?: number; className?: string }>;
}
export interface SettingsNavSection {
  title: string;
  items: SettingsNavItem[];
}

export const SETTINGS_NAV: SettingsNavSection[] = [
  {
    title: 'Personal',
    items: [
      { id: 'preferences', label: 'Preferences', icon: SlidersHorizontal },
      { id: 'profile', label: 'Profile', icon: User },
      { id: 'notifications', label: 'Notifications', icon: Bell },
      { id: 'security', label: 'Security & access', icon: KeyRound },
    ],
  },
  {
    title: 'Action',
    items: [
      { id: 'ais', label: 'AIs', holds: ['New Agent', 'Characters', 'Roles'], icon: Bot },
      { id: 'clay', label: 'Agent', holds: ['Heartbeat', 'Memory', 'Approval mode'], icon: ClayChat },
      { id: 'harnesses', label: 'Harnesses', icon: Sparkles },
      { id: 'connectors', label: 'Connectors', icon: Plug },
      { id: 'automation', label: 'Automation', icon: NavAutomationIcon },
    ],
  },
  {
    title: 'Work',
    items: [
      { id: 'portfolio', label: 'Portfolio', holds: ['Risk thresholds'], icon: NavPortfolioIcon },
      { id: 'objects', label: 'Object types', icon: ObjectIcon },
      { id: 'work-statuses', label: 'Object statuses', title: 'Object and Portfolio statuses', holds: ['Backlog', 'To Do', 'In Progress', 'In Review', 'Done', 'Blocked', 'Cancelled'], icon: CircleCheck },
      { id: 'element-types', label: 'Element types', icon: ElementIcon },
      { id: 'element-statuses', label: 'Element statuses', holds: ['Backlog', 'To Do', 'In Progress', 'In Review', 'Done', 'Blocked', 'Cancelled'], icon: CircleCheck },
      { id: 'element-labels', label: 'Element labels', icon: Tag },
      { id: 'element-templates', label: 'Element templates', icon: FileText },
    ],
  },
  {
    title: 'Administration',
    items: [
      { id: 'workspace', label: 'Space', holds: ['Names', 'AI usage & logs'], icon: Globe },
      { id: 'members', label: 'Members', icon: Users },
      { id: 'workers', label: 'Workers', holds: ['Team', 'Humans', 'Models'], icon: UserRound },
      { id: 'api', label: 'API', icon: Link2 },
      { id: 'assets', label: 'Connected assets', icon: Boxes },
      { id: 'plans', label: 'Plans', holds: ['Free', 'Team', 'Enterprise', 'Billing'], icon: CreditCard },
    ],
  },
];

export const SETTINGS_ITEMS: Record<string, SettingsNavItem> = Object.fromEntries(
  SETTINGS_NAV.flatMap((s) => s.items.map((i) => [i.id, i])),
);

/** Pure. Whether the section of this name is one page under that same name,
 *  so its row needs no label above it. */
export function isLonePage(sectionTitle: string): boolean {
  const section = SETTINGS_NAV.find((s) => s.title === sectionTitle);
  return !!section && section.items.length === 1 && section.items[0].label === section.title;
}

/** Names a saved screen or a link may still carry for a part of a page:
 *  each opens the page that holds it. */
const PAGE_OF_PART: Record<string, string> = {
  initiative: 'portfolio',
  strategy: 'portfolio',
  domain: 'workers',
};

// ── External store: the page shown and a reveal nonce ──
// Settings opens on the first page of the nav. setActiveSettingsSection
// is a REVEAL (a sidebar click, a deep link, page.tsx's restore, the
// OAuth return): it bumps the nonce, so SettingsView shows that page from
// its top — re-revealing the page already shown starts it at the top
// again. The name of a part opens the page that holds it; an id the nav
// does not have opens the first page.
const FIRST_PAGE = SETTINGS_NAV[0].items[0];
interface ActiveSettings { section: string; nonce: number }
let active: ActiveSettings = { section: FIRST_PAGE.id, nonce: 0 };
const DEFAULT_ACTIVE: ActiveSettings = active;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/** Reveals a settings page. Always bumps the reveal nonce, even when the
 *  page is unchanged. */
export function setActiveSettingsSection(id: string) {
  const page = PAGE_OF_PART[id] ?? id;
  active = { section: SETTINGS_ITEMS[page] ? page : FIRST_PAGE.id, nonce: active.nonce + 1 };
  emit();
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

export function useActiveSettingsSection(): string {
  return useSyncExternalStore(subscribe, () => active.section, () => DEFAULT_ACTIVE.section);
}

/** Increments on every reveal (and only on reveals) — SettingsView's
 *  cue to start the revealed page at its top. */
export function useSettingsRevealNonce(): number {
  return useSyncExternalStore(subscribe, () => active.nonce, () => DEFAULT_ACTIVE.nonce);
}

/** Opens Settings at the model connections, where an AI's API key is set. */
export function openModelKeySettings(): void {
  setActiveSettingsSection('connectors');
  openInApp('settings');
}

/** Opens Settings at the Space's plan. */
export function openPlanSettings(): void {
  setActiveSettingsSection('plans');
  openInApp('settings');
}
