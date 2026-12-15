'use client';

import { parseDateOnly } from '@/Function/shared/dateUtils';
import type { ClaywareObjectWithChildren, CustomColumnWithValues, ElementWithDetails, Worker } from '@/hooks/useSupabase';
import type { SectionGroup } from '@/Function/shared/listControls/sectionGroup';
import { TITLE_MIN } from './columnWidths';

// Stable empty defaults — destructuring `= []` inline would allocate a NEW
// array every render, which breaks ElementRow's React.memo (the prop ref
// changes each time) and re-renders every row on any parent update (e.g. a
// checkbox toggle on a 100-row list). Shared frozen constants keep the ref
// identity stable so only the changed row re-renders.
export const EMPTY_CUSTOM_COLUMNS: CustomColumnWithValues[] = [];

export const EMPTY_ELEMENT_TYPES: string[] = [];

/** How many labels a row shows before it counts the rest. A row is read
 *  for its title first; labels past the second are a number, and the
 *  full list is one hover (or the Element's page) away. */
const ROW_LABELS_SHOWN = 2;

/** Pure. A row's labels as it draws them: the first few, and how many
 *  more there are. */
export function rowLabels(labels: readonly string[] | null | undefined, shown = ROW_LABELS_SHOWN): { shown: string[]; more: number } {
  const all = labels ?? [];
  return { shown: all.slice(0, shown), more: Math.max(0, all.length - shown) };
}

/** Pure. The width the rows' signals (comments, waits, labels) may take
 *  of Name as it is drawn: all they need, as long as the title keeps at
 *  least half of it and never less than its own least (TITLE_MIN). */
export function signalsTrackWidth(measured: number, drawnName: number): number {
  const titleFloor = Math.max(TITLE_MIN, Math.round(drawnName / 2));
  return Math.max(0, Math.min(measured, drawnName - titleFloor));
}

export const EMPTY_WORKERS: Worker[] = [];

/** One Portfolio as a list row: how deep in its tree it sits, and what its
 *  Lead and Progress columns show (the work under it, already reckoned). */
export interface PortfolioListRow {
  id: string;
  /** Unique among the rows: a Portfolio held by two others is listed under each. */
  key: string;
  name: string;
  icon: string | null;
  color: string | null;
  depth: number;
  /** The Portfolios it sits inside, outermost first: shown before its name
   *  when the row stands on its own (a flat list), so the nesting still reads. */
  path?: string[];
  /** Under its name, quieter. */
  description?: string | null;
  /** In the tree: for each level from the top down to its own, whether the
   *  guide line at that level runs on below this row (more rows follow at
   *  that level). Its own level's line always comes down to it. */
  guides?: boolean[];
  /** In the tree, Portfolios sit inside it: a line runs down from its mark. */
  hasChildren?: boolean;
  /** Share of the Elements under it marked done, 0–100. */
  progress: number;
  lead: Worker | null;
  /** The Lead's name, which sorting by Lead reads. */
  leadName: string | null;
  activity_space_id?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

export const EMPTY_ELEMENT_IDS: string[] = [];

export type ElementUpdate = Partial<Pick<ElementWithDetails, 'status' | 'start_date' | 'due_date' | 'title' | 'type'>>;

export function formatDateShort(value: string, locale?: string): string {
  const d = parseDateOnly(value);
  return d ? d.toLocaleDateString(locale, { month: 'short', day: 'numeric' }) : value;
}

export interface ListSection {
  id: string;
  name: string;
  /** Optional icon rendered in the section band before the name (e.g.
   *  ObjectIcon for "Elements grouped by Object" sections). */
  icon?: React.ReactNode;
  /** Optional small label rendered after the count, faded out (e.g.
   *  "no parent Object"). */
  subtitle?: string;
  objects: ClaywareObjectWithChildren[];
  /** A Portfolio list's rows (entity 'portfolio'), in the tree's order. */
  portfolios?: PortfolioListRow[];
  elements?: ElementWithDetails[];
  /** Set when the band is a group bucket rather than an Object — which field
   *  the list is grouped by and which of its values this band holds. The add
   *  paths read it so a row created here inherits the value that put every
   *  other row in the band. Absent for Object bands and un-grouped lists. */
  group?: SectionGroup;
  /** Set when the band is one of an Object's sections (Asana's sections):
   *  the section's id, or null for an Object with no sections (one unnamed
   *  band). Absent for every other kind of band. */
  objectSectionId?: string | null;
  /** Keep the band on screen when the filter leaves it empty — a section is
   *  a place to drop and add into even with nothing in it. */
  keepWhenEmpty?: boolean;
}

// The column layout (visibility / order / width) lives in `useListColumns`.
// Status shows inline in the row — the status mark — so it isn't a
// column. Type, Due date, Assignee, and
// every user-defined Property are columns the user can reorder, resize, and
// (where toggleable) show/hide.

// dnd-kit id prefixes — the shared DndContext routes drags by inspecting
// the active id. Header reorders, Object-row reorders, and Element-row
// reorders all live under one context and the prefix tells them apart.
export const HEADER_DRAG_PREFIX = 'col:';

export const OBJECT_DRAG_PREFIX = 'obj:';

// Droppable id of a section band's header row, so an Element can be dropped
// onto a section — the only way into an empty one.
export const SECTION_DROP_PREFIX = 'sec:';
// Sortable id of a section band, picked up to move the whole section.
export const SECTION_DRAG_PREFIX = 'secdrag:';

/** What a list whose bands are an Object's sections can do with them. The
 *  host owns the writes; the table only says what the user asked for. */
export interface ListSectionEditor {
  onAdd: (name: string) => void | Promise<void>;
  onRename: (sectionId: string, name: string) => void | Promise<void>;
  /** `count` is how many Elements the band holds, for the confirmation. */
  onDelete: (sectionId: string, name: string, count: number) => void | Promise<void>;
  /** Save the sections' order (every section's id, top to bottom), after
   *  one was dragged to a new place. */
  onReorder: (orderedIds: string[]) => void | Promise<void>;
  /** An Element dropped into another section's band: file it there, and
   *  save that band's order (every row's id, top to bottom, the moved one
   *  in place). */
  onMoveElement: (elementId: string, sectionId: string, orderedIds: string[]) => void | Promise<void>;
}

// Blue insertion line drawn on a row that's the current drop target. An
// inset box-shadow (not a border) so it doesn't shift layout, applied to
// every <td> so the line runs unbroken across the row. The shadow VALUE is
// fed through an inherited `--drop-line` CSS variable set inline on the
// <tr> — Tailwind v4's arbitrary `shadow-[inset_0_-2px…]` mis-parses the
// negative offset, so we keep the class static and put the real CSS in the
// variable, which is plain CSS and reliable. `var(--primary)` is the app's
// Oxford-blue accent.
export const DROP_LINE_CLASS = '[&>td]:shadow-[var(--drop-line,0_0_transparent)]';

// While a row shows the drop line, square off its cells. The hover/selection
// pill rounds the lead and last cells' ::before pieces; left as-is, the inset
// box-shadow hugs that radius and the line's left end reads as a curve. The
// `!` wins over the rounding utilities regardless of class order.
export const DROP_LINE_SQUARE = '[&>td]:!rounded-none [&>td]:before:!rounded-none';

// Gray, slightly-thick (2px) insertion line — muted rather than the accent
// blue so it reads as a neutral "drops here" guide.
export function dropLineVar(edge: 'before' | 'after' | undefined): string | undefined {
  if (edge === 'before') return 'inset 0 2px 0 0 var(--muted-foreground)';
  if (edge === 'after') return 'inset 0 -2px 0 0 var(--muted-foreground)';
  return undefined;
}

// Row hover / selection highlight is the section band's shape and colour: a
// rounded pill 4px in from both ends of the row, as the band is. The lead
// cell keeps its 30px inset, so it paints its part as a ::before from 4px in
// (LEAD_CELL), rounded on the left; the last cell paints its part as a
// ::before ending 4px short, rounded on the right (this). The cells between
// take the tint as their background.
export const ROW_ROUND_BASE =
  "[&>td:last-child]:relative [&>td:last-child]:isolate [&>td:last-child]:before:pointer-events-none [&>td:last-child]:before:absolute [&>td:last-child]:before:inset-y-0 [&>td:last-child]:before:left-0 [&>td:last-child]:before:right-1 [&>td:last-child]:before:-z-10 [&>td:last-child]:before:rounded-r-lg [&>td:last-child]:before:content-['']";
/** The last cell's share of the hover / selection tint (see ROW_ROUND_BASE). */
export const ROW_END_HOVER = '[&:hover>td:last-child]:before:bg-muted/70';
export const ROW_END_SELECTED = '[&>td:last-child]:before:bg-[var(--accent-default)]/15 dark:[&>td:last-child]:before:bg-[var(--accent-default)]/20 [&:hover>td:last-child]:before:bg-[var(--accent-default)]/20 dark:[&:hover>td:last-child]:before:bg-[var(--accent-default)]/25';
/** The hover tint of the cells between the lead and the last: the band's. */
export const ROW_MID_HOVER = '[&:hover>td:not(.sticky):not(:first-child):not(:last-child)]:bg-muted/70';

/** The lead cell's share of the row highlight (see ROW_ROUND_BASE). Behind
 *  the mark (-z), so the mark stays crisp. No colour transition anywhere in
 *  the pill: the sticky cells' tint is a background-image (untransitionable),
 *  so a fade on the other cells made the pill arrive in pieces — the whole
 *  pill now switches in one frame. */
export const LEAD_CELL = "before:pointer-events-none before:absolute before:inset-y-0 before:left-1 before:right-0 before:-z-10 before:rounded-l-lg before:content-['']";
export const LEAD_CELL_HOVER = 'group-hover:before:bg-muted/70';
export const LEAD_CELL_SELECTED = 'before:bg-[var(--accent-default)]/15 dark:before:bg-[var(--accent-default)]/20 group-hover:before:bg-[var(--accent-default)]/20 dark:group-hover:before:bg-[var(--accent-default)]/25';

// For a CONTIGUOUS block of selected rows, square off the corners that touch
// the neighbour so the block reads as one continuous pill instead of a stack
// of separate chips with notches between them. `selPrev`/`selNext` say whether
// the row immediately above / below is also selected.
export function selectionSquareClass(selPrev?: boolean, selNext?: boolean): string {
  let s = '';
  if (selPrev) s += ' [&>td:first-child]:before:!rounded-tl-none [&>td:last-child]:before:!rounded-tr-none';
  if (selNext) s += ' [&>td:first-child]:before:!rounded-bl-none [&>td:last-child]:before:!rounded-br-none';
  return s;
}

// Element rows still scroll horizontally, so their sticky cells (status +
// Name) must keep an OPAQUE background-color to mask columns sliding under.
// The row tint therefore can't just swap their background-color to a
// translucent blue — instead these paint the translucent tint as a
// background-IMAGE (a flat gradient) layered over the opaque bg-card, which
// composites to the exact same colour the non-sticky cells show.
// Every cell between the lead and the last takes the selection this way —
// the scrolling ones too — so the whole row is one colour whatever lies
// under it.
export const STICKY_TINT_SELECTED =
  '[&>td:not(:first-child):not(:last-child)]:bg-card [&>td:not(:first-child):not(:last-child)]:bg-[linear-gradient(color-mix(in_oklab,var(--accent-default)_15%,transparent),color-mix(in_oklab,var(--accent-default)_15%,transparent))] dark:[&>td:not(:first-child):not(:last-child)]:bg-[linear-gradient(color-mix(in_oklab,var(--accent-default)_20%,transparent),color-mix(in_oklab,var(--accent-default)_20%,transparent))] [&:hover>td:not(:first-child):not(:last-child)]:bg-[linear-gradient(color-mix(in_oklab,var(--accent-default)_20%,transparent),color-mix(in_oklab,var(--accent-default)_20%,transparent))] dark:[&:hover>td:not(:first-child):not(:last-child)]:bg-[linear-gradient(color-mix(in_oklab,var(--accent-default)_25%,transparent),color-mix(in_oklab,var(--accent-default)_25%,transparent))]';

export const STICKY_TINT_HOVER =
  '[&:hover>td.sticky:not(:first-child)]:bg-[linear-gradient(color-mix(in_oklab,var(--muted)_70%,transparent),color-mix(in_oklab,var(--muted)_70%,transparent))]';
