'use client';

import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { fieldValueText } from '@/Function/property/fieldModel';
import { clampWidth, NAME_SPEC, widthSpec, type WidthSpec } from './columnWidths';
import { fetchListLayouts, saveListLayout } from '@/hooks/listLayouts';
import { fromSavedLayout, isSort, toSavedLayout, type ListLayout as Snapshot } from './savedLayout';
import type { Json } from '@/types/database';
import type { CustomColumnWithValues } from '@/hooks/useSupabase';
import { ELEMENT_DEFAULT_VISIBLE, OBJECT_DEFAULT_VISIBLE, PORTFOLIO_DEFAULT_VISIBLE } from '@/Function/shared/listConfig';
import { STATUS_ORDER } from '@/shared/designTokens';
import type { ElementCommentActivity, ElementStatus } from '@/types/database';

export type ColumnEntity = 'element' | 'object' | 'portfolio';

// Column-state hook for ListTable. Owns four persisted pieces:
//   - order:   ColumnId[]              user-chosen left→right sequence
//   - visible: ColumnId[]              which columns currently render
//   - widths:  Record<ColumnId,number> per-column pixel width
//   - sort:    ColumnSort | null       active sort applied to elements
//
// All four are scoped by `storageKey` so My Elements and a
// per-Object Elements tab remember their own choices independently.
//
// State lives in a module-level shared store keyed by `storageKey`. Calling
// useListColumns from multiple places with the same key reads the same
// snapshot and re-renders together — that's how the ListControls toolbar's
// Sort menu stays in lock-step with the column header's sort arrow.

export type ColumnKind = 'builtin' | 'custom';
export type ColumnId = string; // 'type' | 'due_date' | 'assignee' | `cc:${customId}`

export interface DataColumn {
  id: ColumnId;
  label: string;
  kind: ColumnKind;
  /** Built-in `type` is non-toggleable (always on); others can be hidden. */
  toggleable: boolean;
  /** For kind === 'custom': the backing Property (custom_columns) definition. */
  custom?: CustomColumnWithValues;
  /** 'end' when the column holds figures: header and values flush right. */
  align?: 'end';
}

// How wide a column is comes from the kind of value it holds (columnWidths).

// Special width key for the Name column (not a real DataColumn — it isn't
// toggleable or reorderable). Stored alongside data-column widths so resize
// + persistence reuse the same code path.
export const NAME_COL_KEY = '__name__';

// Built-in (code-defined) columns per entity. 'type' is always-on (leftmost,
// non-toggleable) on both. Elements carry an Assignee; Objects carry a Lead
// (objects.lead_id), a computed Progress bar, and an Elements count instead.
const ELEMENT_BUILTIN_COLUMNS: DataColumn[] = [
  { id: 'objects', label: 'Objects', kind: 'builtin', toggleable: true },
  { id: 'type',     label: 'Type',     kind: 'builtin', toggleable: true },
  { id: 'due_date', label: 'Due date', kind: 'builtin', toggleable: true },
  { id: 'assignee', label: 'Assignee', kind: 'builtin', toggleable: true },
  { id: 'activity', label: 'Updates', kind: 'builtin', toggleable: true },
];
const OBJECT_BUILTIN_COLUMNS: DataColumn[] = [
  { id: 'type',     label: 'Type',     kind: 'builtin', toggleable: false },
  { id: 'due_date', label: 'Due date', kind: 'builtin', toggleable: true },
  { id: 'lead',     label: 'Lead',     kind: 'builtin', toggleable: true },
  { id: 'progress', label: 'Progress', kind: 'builtin', toggleable: true },
  { id: 'elements', label: 'Elements', kind: 'builtin', toggleable: true },
];

// A Portfolio carries its Lead (who made it) and the Progress of the work under it.
const PORTFOLIO_BUILTIN_COLUMNS: DataColumn[] = [
  { id: 'lead',     label: 'Lead',     kind: 'builtin', toggleable: true },
  { id: 'progress', label: 'Progress', kind: 'builtin', toggleable: true },
];

function builtinsFor(entity: ColumnEntity): DataColumn[] {
  return entity === 'object' ? OBJECT_BUILTIN_COLUMNS : entity === 'portfolio' ? PORTFOLIO_BUILTIN_COLUMNS : ELEMENT_BUILTIN_COLUMNS;
}
function defaultVisibleFor(entity: ColumnEntity): ColumnId[] {
  return entity === 'object' ? OBJECT_DEFAULT_VISIBLE : entity === 'portfolio' ? PORTFOLIO_DEFAULT_VISIBLE : ELEMENT_DEFAULT_VISIBLE;
}

// Element default — the SSR/empty snapshot fallback (the hook reconciles to the
// per-entity set once it knows the entity).
const DEFAULT_VISIBLE: ColumnId[] = ELEMENT_DEFAULT_VISIBLE;

/** Active sort applied to every section's elements. `null` means natural
 *  order (whatever the data layer returned — usually elements.order_index). */
export type SortDirection = 'asc' | 'desc';
export interface ColumnSort {
  id: ColumnId;
  direction: SortDirection;
}

function customId(c: CustomColumnWithValues): ColumnId {
  return `cc:${c.id}`;
}


function readJSON<T>(key: string | null): T | null {
  if (typeof window === 'undefined' || !key) return null;
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? JSON.parse(raw) as T : null;
  } catch { return null; }
}

function writeJSON(key: string | null, value: unknown) {
  if (typeof window === 'undefined' || !key) return;
  try { window.localStorage.setItem(key, JSON.stringify(value)); } catch { /* Keep in-session settings usable when storage is unavailable. */ }
}

// ─── Shared store ─────────────────────────────────────────────────────────
// One snapshot per storageKey. Mutators replace the snapshot by reference so
// useSyncExternalStore subscribers re-render. Reading on the server returns
// a stable EMPTY_SNAPSHOT so SSR doesn't hydrate-mismatch.


interface StoreEntry {
  snapshot: Snapshot;
  listeners: Set<() => void>;
}

const EMPTY_SNAPSHOT: Snapshot = Object.freeze({
  order: [],
  visibleIds: DEFAULT_VISIBLE,
  hiddenIds: [],
  widths: {},
  sort: null,
}) as Snapshot;

const STORES = new Map<string, StoreEntry>();

function keysFor(storageKey: string) {
  return {
    order:   `obj-list-cols:${storageKey}:order`,
    visible: `obj-list-cols:${storageKey}:visible`,
    // v3: widths are bounded by what each column holds; ones saved under
    // the old even grid start again from those.
    widths:  `obj-list-cols:${storageKey}:widths:v3`,
    sort:    `obj-list-cols:${storageKey}:sort`,
    hidden: `obj-list-cols:${storageKey}:hidden`,
    legacy:  `obj-list-cols:${storageKey}`,
  };
}

function loadSnapshot(storageKey: string): Snapshot {
  const k = keysFor(storageKey);
  const order = readJSON<ColumnId[]>(k.order);
  let visibleIds = readJSON<ColumnId[]>(k.visible);
  if (!Array.isArray(visibleIds)) {
    // Migrate the pre-multi-key visible blob written under the bare key.
    const legacy = readJSON<ColumnId[]>(k.legacy);
    visibleIds = Array.isArray(legacy) ? legacy : DEFAULT_VISIBLE;
  }
  const hidden = readJSON<unknown>(k.hidden);
  const widths = readJSON<Record<ColumnId, number>>(k.widths);
  const sortRaw = readJSON<unknown>(k.sort);
  return {
    order: Array.isArray(order) ? order : [],
    visibleIds,
    hiddenIds: Array.isArray(hidden) ? hidden.filter((id): id is string => typeof id === 'string') : [],
    widths: widths && typeof widths === 'object' ? widths : {},
    sort: isSort(sortRaw) ? sortRaw : null,
  };
}

// ─── The person's saved layouts ───────────────────────────────────────────
// localStorage answers at once, on this browser; the person's preferences
// (hooks/listLayouts) carry the same layouts to wherever else they sign in.
// They are read once per page load: a saved layout replaces what the browser
// remembered, unless the list was already changed in this session. A list
// this browser has a layout for and the account does not is sent up, so the
// first machine seeds the others. Every later change is saved a little
// after it is made.

/** null until the saved layouts have been read (or could not be). */
let savedLayouts: Record<string, Json> | null = null;
let syncStarted = false;
/** Lists changed in this session: what they hold now is newer than what was saved. */
const changedHere = new Set<string>();

function isCustomised(s: Snapshot): boolean {
  return s.order.length > 0 || s.hiddenIds.length > 0 || Object.keys(s.widths).length > 0 || s.sort !== null || s.visibleIds !== DEFAULT_VISIBLE;
}

function persistLocally(storageKey: string, next: Snapshot) {
  const k = keysFor(storageKey);
  writeJSON(k.order,   next.order);
  writeJSON(k.visible, next.visibleIds);
  writeJSON(k.hidden, next.hiddenIds);
  writeJSON(k.widths,  next.widths);
  writeJSON(k.sort,    next.sort);
}

/** Brings one list in line with the saved layouts, once they are known. */
function reconcileWithSaved(storageKey: string, entry: StoreEntry) {
  if (!savedLayouts || changedHere.has(storageKey)) return;
  const saved = fromSavedLayout(savedLayouts[storageKey]);
  if (saved) {
    entry.snapshot = saved;
    persistLocally(storageKey, saved);
    entry.listeners.forEach((fn) => fn());
  } else if (isCustomised(entry.snapshot)) {
    savedLayouts[storageKey] = toSavedLayout(entry.snapshot);
    saveListLayout(storageKey, savedLayouts[storageKey]);
  }
}

function startLayoutSync() {
  if (syncStarted || typeof window === 'undefined') return;
  syncStarted = true;
  void fetchListLayouts().then((layouts) => {
    if (!layouts) { syncStarted = false; return; }
    savedLayouts = layouts;
    STORES.forEach((entry, key) => reconcileWithSaved(key, entry));
  });
}

function getEntry(storageKey: string): StoreEntry {
  let entry = STORES.get(storageKey);
  if (!entry) {
    entry = { snapshot: loadSnapshot(storageKey), listeners: new Set() };
    STORES.set(storageKey, entry);
    reconcileWithSaved(storageKey, entry);
  }
  return entry;
}

function setSnapshot(storageKey: string, updater: (prev: Snapshot) => Snapshot) {
  const entry = getEntry(storageKey);
  const next = updater(entry.snapshot);
  if (next === entry.snapshot) return;
  entry.snapshot = next;
  persistLocally(storageKey, next);
  changedHere.add(storageKey);
  const saved = toSavedLayout(next);
  if (savedLayouts) savedLayouts[storageKey] = saved;
  saveListLayout(storageKey, saved);
  entry.listeners.forEach((fn) => fn());
}

export interface ListColumnsState {
  /** Every column the row renderer should emit, left→right, already filtered
   *  by visibility. */
  visibleColumns: DataColumn[];
  /** Every column the toggle menu should expose, in display order. */
  allColumns: DataColumn[];
  /** Resolved width for any column id, within its kind's bounds. */
  widthFor: (id: ColumnId) => number;
  /** The bounds a column's width moves within. */
  specFor: (id: ColumnId) => WidthSpec;
  /** True once the person has sized this column themselves. */
  isSized: (id: ColumnId) => boolean;
  /** True when `id` is in the visible set. */
  isVisible: (id: ColumnId) => boolean;
  /** Toggle a column's visibility. */
  toggleVisible: (id: ColumnId) => void;
  /** Reorder: drop the column with id `activeId` immediately before `overId`
   *  (or to the end when `overId` is null). */
  moveColumn: (activeId: ColumnId, overId: ColumnId | null) => void;
  /** Set the live width of `id` (persisted on every change so a reload
   *  recovers the last sized state). */
  setWidth: (id: ColumnId, width: number) => void;
  /** Forget a width set by hand: the column goes back to its own. */
  resetWidth: (id: ColumnId) => void;
  /** Currently active sort (or null = natural order). */
  sort: ColumnSort | null;
  /** Direct setter for the sort state — used by toolbar menus that pick
   *  both column and direction in one click rather than cycling. */
  setSort: (sort: ColumnSort | null) => void;
}

export interface UseListColumnsOptions {
  /** View-specific built-in columns injected into the catalogue (e.g. My
   *  Elements' "Objects" column). Kept out of the global BUILTIN_COLUMNS so
   *  they don't pollute views where they're meaningless. */
  extraColumns?: DataColumn[];
  /** Which column ids are visible by default for this view, overriding the
   *  per-entity default. Used to default-show an injected column. */
  defaultVisible?: ColumnId[];
  /** How tight the rows are set: compact ones need less width per column. */
  density?: 'comfortable' | 'compact';
  /** Which entity's built-in column set + default visibility to use.
   *  'element' (default) → Type / Due date / Assignee.
   *  'object' → Type / Due date / Lead / Progress / Elements.
   *  'portfolio' → Lead / Progress. */
  entity?: ColumnEntity;
}

/**
 * Force a custom column into a list's visible set — call this once, directly,
 * at the moment a "+ Add Property" flow finishes creating or placing a
 * column. Custom Properties default OFF (see the comment above
 * `effectiveVisible` below: an unrelated column showing up from elsewhere —
 * a teammate's library field syncing in — shouldn't clutter the table). But
 * a property *you* just created by picking its type in this exact popover is
 * different: the whole point of that action was to see it appear.
 *
 * A plain imperative call on the module-level store, not a reactive prop —
 * on purpose. An earlier version threaded a `revealColumnId` prop down
 * through five components into a `useEffect` keyed on it, and that prop had
 * nowhere safe to reset to `null` once consumed: whichever parent owned it
 * (e.g. ObjectDetailView, which outlives its ListTable across tab switches)
 * kept holding the same non-null value, so every remount of the list
 * (switching tabs and back, filtering to zero results and back) re-ran the
 * effect and silently re-added the column — overriding a user's own,
 * more recent decision to hide it. Calling this function once, at the
 * source of the creation event, has no state that can go stale like that.
 */
export function revealCustomColumn(storageKey: string | undefined | null, customColumnId: string) {
  if (!storageKey) return;
  const id: ColumnId = `cc:${customColumnId}`;
  setSnapshot(storageKey, (prev) => (
    prev.visibleIds.includes(id) ? prev : { ...prev, visibleIds: [...prev.visibleIds, id], hiddenIds: prev.hiddenIds.filter((hidden) => hidden !== id) }
  ));
}

export function useListColumns(
  storageKey: string | undefined,
  customColumns: CustomColumnWithValues[],
  options: UseListColumnsOptions = {},
): ListColumnsState {
  const { extraColumns, entity = 'element' } = options;
  // Per-entity built-in set + default visibility, unless the caller overrides
  // defaultVisible explicitly. Both fall back to stable module constants.
  const defaultVisible = options.defaultVisible ?? defaultVisibleFor(entity);
  // Subscribe to the shared store for this storageKey. When the storageKey
  // is missing the hook still returns a usable (read-only-ish) snapshot so
  // callers don't need to branch.
  const subscribe = useCallback((listener: () => void) => {
    if (!storageKey) return () => {};
    startLayoutSync();
    const entry = getEntry(storageKey);
    entry.listeners.add(listener);
    return () => { entry.listeners.delete(listener); };
  }, [storageKey]);
  const getSnapshot = useCallback(() => {
    if (!storageKey) return EMPTY_SNAPSHOT;
    return getEntry(storageKey).snapshot;
  }, [storageKey]);
  const getServerSnapshot = useCallback(() => EMPTY_SNAPSHOT, []);
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const { order, visibleIds, hiddenIds, widths, sort } = snapshot;

  // The full catalogue of columns this view knows about right now.
  const catalogue = useMemo<DataColumn[]>(() => {
    const customDefs: DataColumn[] = customColumns.map((c) => ({
      id: customId(c),
      label: c.name,
      kind: 'custom',
      toggleable: true,
      custom: c,
    }));
    return [...new Map([...builtinsFor(entity), ...(extraColumns ?? []), ...customDefs].map((c) => {
      const align = widthSpec(c).align;
      return [c.id, align ? { ...c, align } : c];
    })).values()];
  }, [customColumns, extraColumns, entity]);

  // ─── Reconcile with catalogue ─────────────────────────────────────────────
  // 1) Order: keep stored entries that still exist; append catalogue
  //    additions (new Properties) in their default position.
  const effectiveOrder = useMemo<ColumnId[]>(() => {
    const known = new Set(catalogue.map((c) => c.id));
    const kept = order.filter((id) => known.has(id));
    const keptSet = new Set(kept);
    const missing = catalogue.map((c) => c.id).filter((id) => !keptSet.has(id));
    return [...kept, ...missing];
  }, [order, catalogue]);

  // 2) Visible: keep stored visibility for known ids. New built-ins follow the
  //    per-entity default-visible list. Custom Properties default OFF — they
  //    live in the column "+" menu until the user toggles them on, so the list
  //    shows only its default Properties out of the box (custom Properties no longer
  //    auto-appear as columns and clutter the table).
  const effectiveVisible = useMemo<Set<ColumnId>>(() => {
    const known = new Set(catalogue.map((c) => c.id));
    const set = new Set<ColumnId>(visibleIds.filter((id) => known.has(id)));
    const everSeen = new Set<ColumnId>(visibleIds);
    for (const c of catalogue) {
      if (everSeen.has(c.id)) continue;
      if (c.kind === 'builtin' && defaultVisible.includes(c.id)) set.add(c.id);
    }
    for (const id of hiddenIds) set.delete(id);
    for (const c of catalogue) if (!c.toggleable) set.add(c.id);
    return set;
  }, [visibleIds, hiddenIds, catalogue, defaultVisible]);

  const catalogueById = useMemo(() => {
    const m = new Map<ColumnId, DataColumn>();
    for (const c of catalogue) m.set(c.id, c);
    return m;
  }, [catalogue]);

  const allColumns = useMemo<DataColumn[]>(
    () => effectiveOrder.map((id) => catalogueById.get(id)!).filter(Boolean),
    [effectiveOrder, catalogueById],
  );
  const visibleColumns = useMemo<DataColumn[]>(
    () => allColumns.filter((c) => effectiveVisible.has(c.id)),
    [allColumns, effectiveVisible],
  );

  // ─── Mutators ─────────────────────────────────────────────────────────────
  const { locale } = useI18n();
  const compact = options.density === 'compact';
  const specFor = useCallback((id: ColumnId): WidthSpec => {
    if (id === NAME_COL_KEY) return NAME_SPEC;
    return widthSpec(catalogueById.get(id) ?? { id }, { locale, compact });
  }, [catalogueById, locale, compact]);

  const widthFor = useCallback((id: ColumnId): number => {
    // Held to its bounds on read too, so a width saved under other bounds
    // never draws outside the current ones.
    const spec = specFor(id);
    const stored = widths[id];
    return typeof stored === 'number' && stored > 0 ? clampWidth(stored, spec) : spec.base;
  }, [widths, specFor]);

  const resetWidth = useCallback((id: ColumnId) => {
    if (!storageKey) return;
    setSnapshot(storageKey, (prev) => {
      if (!(id in prev.widths)) return prev;
      const widths = { ...prev.widths };
      delete widths[id];
      return { ...prev, widths };
    });
  }, [storageKey]);

  const isSized = useCallback((id: ColumnId) => typeof widths[id] === 'number' && widths[id] > 0, [widths]);

  const isVisible = useCallback(
    (id: ColumnId) => effectiveVisible.has(id),
    [effectiveVisible],
  );

  const toggleVisible = useCallback((id: ColumnId) => {
    if (!storageKey) return;
    setSnapshot(storageKey, (prev) => {
      const column = catalogueById.get(id);
      if (!column?.toggleable) return prev;
      const set = new Set(prev.visibleIds);
      const hidden = new Set(prev.hiddenIds);
      if (effectiveVisible.has(id)) { set.delete(id); hidden.add(id); }
      else { set.add(id); hidden.delete(id); }
      return { ...prev, visibleIds: Array.from(set), hiddenIds: Array.from(hidden) };
    });
  }, [storageKey, catalogueById, effectiveVisible]);

  const moveColumn = useCallback((activeId: ColumnId, overId: ColumnId | null) => {
    if (!storageKey || activeId === overId) return;
    setSnapshot(storageKey, (prev) => {
      // Reconcile here too — the persisted order may be missing the dragged
      // column if it's a new custom one. Use the effective order as base.
      const known = new Set(catalogue.map((c) => c.id));
      const kept = prev.order.filter((id) => known.has(id));
      const keptSet = new Set(kept);
      const base = [...kept, ...catalogue.map((c) => c.id).filter((id) => !keptSet.has(id))];
      const from = base.indexOf(activeId);
      if (from === -1) return prev;
      const next = [...base];
      next.splice(from, 1);
      if (overId == null) {
        next.push(activeId);
      } else {
        const to = next.indexOf(overId);
        if (to === -1) next.push(activeId);
        else next.splice(to, 0, activeId);
      }
      return { ...prev, order: next };
    });
  }, [storageKey, catalogue]);

  const setWidth = useCallback((id: ColumnId, width: number) => {
    if (!storageKey) return;
    const clamped = clampWidth(width, specFor(id));
    setSnapshot(storageKey, (prev) => {
      if (prev.widths[id] === clamped) return prev;
      return { ...prev, widths: { ...prev.widths, [id]: clamped } };
    });
  }, [storageKey, specFor]);


  const setSortDirect = useCallback((nextSort: ColumnSort | null) => {
    if (!storageKey) return;
    setSnapshot(storageKey, (prev) => ({ ...prev, sort: nextSort }));
  }, [storageKey]);

  return {
    visibleColumns,
    allColumns,
    widthFor,
    specFor,
    resetWidth,
    isSized,
    isVisible,
    toggleVisible,
    moveColumn,
    setWidth,
    sort,
    setSort: setSortDirect,
  };
}


// ─── Sort helpers ──────────────────────────────────────────────────────────
// Apply a ColumnSort to a list of Elements. Nulls always sort last regardless
// of direction so an empty cell never floats to the top when the user toggles
// desc. Uses localeCompare for strings, numeric comparison for numbers.

export type ElementLike = {
  type?: string | null;
  due_date?: string | null;
  assignees?: { worker?: { name?: string | null } | null }[] | null;
  custom_column_values?: Record<string, { value: unknown } | undefined> | null;
  status?: string | null;
  title?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  /** Comment rollup, attached by the surface (withCommentActivity). Sorting by
   *  Activity reads it; a surface that never fetched it sorts every row null. */
  activity?: ElementCommentActivity;
};

// Workflow-order index for Status — earlier pipeline stages sort first.
// Reuses the same canonical order the Status filter list (STATUS_ORDER)
// and the design tokens (shared/designTokens.ts STATUS) already declare, so
// sorting never contradicts what the Filter menu or status badges imply.
function statusWeight(s: ElementStatus | null | undefined): number | null {
  if (!s) return null;
  const idx = (STATUS_ORDER as readonly string[]).indexOf(s);
  return idx === -1 ? null : idx;
}

function compareKeys(a: unknown, b: unknown): number {
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b));
}

// Exported (as `sortKeyOf`, below) so the per-column key extraction can be
// tested on its own — it is the half of sorting that knows about Element
// shapes, and the half most likely to drift as those shapes change.
function keyOf(el: ElementLike, sort: ColumnSort, customColumns: CustomColumnWithValues[]): unknown {
  if (sort.id === 'labels') return (el as ElementLike & { labels?: string[] }).labels?.join(', ') || null;
  if (sort.id === 'objects') return (el as ElementLike & { objects?: { name: string }[] }).objects?.map((o) => o.name).join(', ') || null;
  if (sort.id === 'type') return el.type ?? null;
  if (sort.id === 'due_date') return el.due_date ?? null;
  if (sort.id === 'created_at') return el.created_at ?? null;
  if (sort.id === 'updated_at') return el.updated_at ?? null;
  // Recency, not volume: "what moved lately" is the question the column is
  // there to answer, and an old thread with forty comments is not the answer.
  // ISO timestamps compare lexicographically, so no parsing is needed.
  if (sort.id === 'activity') return el.activity?.lastCommentAt ?? null;
  if (sort.id === 'title') return el.title ?? null;
  // A Portfolio row carries its Lead's name and its Progress (PortfolioListRow).
  if (sort.id === 'lead') return (el as { leadName?: string | null }).leadName ?? null;
  if (sort.id === 'progress') return (el as { progress?: number }).progress ?? null;
  if (sort.id === 'assignee') {
    const first = el.assignees?.[0]?.worker?.name;
    return first ?? null;
  }
  if (sort.id === 'status') {
    return statusWeight(el.status as ElementStatus | null | undefined);
  }
  if (sort.id.startsWith('cc:')) {
    const colId = sort.id.slice(3);
    // Two storage shapes coexist: the live custom_column_values map on the
    // Element, or the per-column `values` map on the column definition. Read
    // both so sort works whichever the page loaded.
    const fromElement = el.custom_column_values?.[colId]?.value;
    const col = customColumns.find((c) => c.id === colId);
    const displayValue = (v: unknown) => col && ['select', 'multi_select', 'status'].includes(col.column_type) && v != null ? fieldValueText(v as import('@/types/database').Json, col.options) : v;
    if (fromElement !== undefined) return displayValue(fromElement);
    const fromCol = col?.values?.[(el as { id?: string }).id ?? '']?.value;
    return displayValue(fromCol) ?? null;
  }
  return null;
}

export { keyOf as sortKeyOf };

export function sortElements<T extends ElementLike>(
  elements: T[],
  sort: ColumnSort | null,
  customColumns: CustomColumnWithValues[],
): T[] {
  if (!sort) return elements;
  const dir = sort.direction === 'asc' ? 1 : -1;
  const out = [...elements];
  out.sort((a, b) => {
    const ka = keyOf(a, sort, customColumns);
    const kb = keyOf(b, sort, customColumns);
    // Nulls always last, irrespective of direction.
    if (ka == null && kb == null) return 0;
    if (ka == null) return 1;
    if (kb == null) return -1;
    return dir * compareKeys(ka, kb);
  });
  return out;
}
