// Filter / Display state shared by every Element-bearing list view (My
// Elements, an Object's Elements). Persisted per-view in
// localStorage under `list-controls:<scope>`.

import { STATUS } from '@/shared/designTokens';
import type { ElementStatus } from '@/types/database';

export interface ListFilter {
  /** Status values to include. undefined = no constraint. */
  status?: ElementStatus[];
  /** Element `type` values to include (the Space's types). */
  types?: string[];
  /** Label strings to include — match if the Element has ANY of these. */
  labels?: string[];
  /** Worker ids whose Elements should be included via element_assignees. */
  assigneeWorkerIds?: string[];
  /** Restrict to Elements I personally own (`owner_id = me`). */
  ownerOnly?: boolean;
  /** Restrict to Elements that live under one of these Objects. */
  objectIds?: string[];
  /** Inclusive lower bound on `due_date` (YYYY-MM-DD). */
  dueFrom?: string | null;
  /** Inclusive upper bound on `due_date` (YYYY-MM-DD). */
  dueTo?: string | null;
  /** Substring match against `title` (case-insensitive). */
  query?: string;
}

export type ListGroupBy =
  | 'none'
  | 'object'
  /** An Object list's band for each Portfolio holding the Objects. */
  | 'portfolio'
  | 'status'
  | 'assignee'
  | 'type'
  | 'label'
  | 'date_week'
  | 'date_month';

export type ListOrderBy =
  | 'manual'
  | 'due'
  | 'created'
  | 'updated'
  | 'title';

/** How far back done / cancelled Elements stay in the list. */
export type ListClosedWindow = 'all' | 'day' | 'week' | 'month' | 'none';

export interface ListDisplay {
  groupBy: ListGroupBy;
  orderBy: ListOrderBy;
  /** Direction for `orderBy`. 'asc' reads naturally for due / title /
   *  created / updated. */
  orderDir: 'asc' | 'desc';
  /** Which closed Elements show — all, those closed in the past day / week /
   *  month, or none. Unset reads as 'all'. */
  closed?: ListClosedWindow;
  /** How tall a row is. Unset reads as 'comfortable'; 'compact' packs the
   *  list tight — more rows on a screen, smaller titles. */
  density?: ListDensity;
}

export type ListDensity = 'comfortable' | 'compact';

export interface ListControlsState {
  filter: ListFilter;
  display: ListDisplay;
}

export const DEFAULT_FILTER: ListFilter = {
  status: undefined,
  types: undefined,
  labels: undefined,
  assigneeWorkerIds: undefined,
  ownerOnly: false,
  objectIds: undefined,
  dueFrom: null,
  dueTo: null,
  query: '',
};

const DEFAULT_DISPLAY: ListDisplay = {
  // Elements default to grouping under their parent Object (Linear's
  // "group by Project"). "No grouping" flattens to a single list.
  groupBy: 'object',
  orderBy: 'manual',
  orderDir: 'asc',
  closed: 'all',
};

export const DEFAULT_STATE: ListControlsState = {
  filter: DEFAULT_FILTER,
  display: DEFAULT_DISPLAY,
};

/** An Object list's start: flat, by name. */
export const OBJECT_LIST_STATE: ListControlsState = {
  filter: DEFAULT_FILTER,
  display: { groupBy: 'none', orderBy: 'title', orderDir: 'asc' },
};

/** A Portfolio list's start: as their tree, each under the one holding it. */
export const PORTFOLIO_LIST_STATE: ListControlsState = {
  filter: DEFAULT_FILTER,
  display: { groupBy: 'portfolio', orderBy: 'manual', orderDir: 'asc' },
};

export const labelForStatus = (s: ElementStatus): string => STATUS[s]?.label;

// Bumped when the meaning of stored fields changes. v2 reinterprets the old
// `groupBy:'none'` (which used to render Object sections) — a one-time
// migration flips a pre-v2 'none' to the new 'object' grouping so existing
// users keep their Object-grouped view, while still being able to choose the
// now-truly-flat 'none' afterward (it persists once saved at the new version).
const STATE_VERSION = 2;

/** A list's kept Filter / Display; `start` is what it shows before anything is kept. */
export function loadState(scope: string, start: ListControlsState = DEFAULT_STATE): ListControlsState {
  if (typeof window === 'undefined') return start;
  try {
    const raw = window.localStorage.getItem(`list-controls:${scope}`);
    if (!raw) return start;
    const parsed = JSON.parse(raw) as Partial<ListControlsState> & { _v?: number };
    const display = { ...start.display, ...(parsed.display ?? {}) };
    if ((parsed._v ?? 0) < STATE_VERSION && display.groupBy === 'none') {
      display.groupBy = 'object';
    }
    // Priority is gone: a view saved grouped, sorted or filtered by it reads
    // as the default grouping, the manual order and no such filter.
    if ((display.groupBy as string) === 'priority') display.groupBy = start.display.groupBy;
    if ((display.orderBy as string) === 'priority') { display.orderBy = 'manual'; display.orderDir = 'asc'; }
    const { priority: _priority, ...filter } = { ...DEFAULT_FILTER, ...(parsed.filter ?? {}) } as ListFilter & { priority?: unknown };
    void _priority;
    return { filter, display };
  } catch {
    return start;
  }
}

export function saveState(scope: string, state: ListControlsState): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(`list-controls:${scope}`, JSON.stringify({ ...state, _v: STATE_VERSION }));
  } catch {
    /* ignore quota / serialization errors */
  }
}

/** True when any filter field is set away from its default. Used to render
 *  the active-dot indicator on the Filter button. */
export function hasActiveFilter(f: ListFilter): boolean {
  return Boolean(
    (f.status?.length ?? 0)  ||
    (f.types?.length ?? 0)    ||
    (f.labels?.length ?? 0)   ||
    (f.assigneeWorkerIds?.length ?? 0) ||
    f.ownerOnly                ||
    (f.objectIds?.length ?? 0) ||
    f.dueFrom                  ||
    f.dueTo                    ||
    (f.query?.trim().length ?? 0)
  );
}
