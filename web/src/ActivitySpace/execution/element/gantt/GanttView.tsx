'use client';

import { DatePopover } from '@/Function/shared/date/DateControl';
import { parseDateOnly, toDateOnlyString as fmtDateOnly, addDays, daysBetween, startOfDay, DAY_MS } from '@/Function/shared/dateUtils';
import { DisclosureTriangle } from '@/Function/shared/DisclosureTriangle';
import React, { useState, useMemo, useRef, useEffect, useCallback, type ReactNode } from 'react';
import type { ElementWithDetails } from '@/hooks/useSupabase';
import type { ClaywareObjectWithChildren, Phase, ObjectMilestone } from '@/types/database';
import { updateElement } from '@/hooks/useSupabase';
import { CalendarDays, ChevronDown, Plus, ZoomIn, ZoomOut } from '@/ui/icons';
import { Button } from '@/ui/button';
import { Input } from '@/ui/input';
import { Select } from '@/ui/select';
import { Popover, PopoverContent, PopoverTrigger } from '@/ui/popover';
import { DateField } from '@/Function/shared/date/DateControl';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, MenuCheck } from '@/ui/dropdown-menu';
import { ObjectIcon } from '@/Frame/icons';
import { statusColor } from '@/shared/designTokens';
import { ElementProgressMark, getElementProgress } from '@/Function/shared/ElementProgressMark';
import { WorkerAvatarStack } from '@/Function/shared/WorkerAvatar';
import { phaseWindowMs } from '@/Function/shared/phaseWindow';
import { MilestoneDiamond, MilestoneMark, useMilestoneColor } from '@/Function/shared/MilestoneDiamond';
import { ItemIcon } from '@/Function/shared/itemIcon/ItemIcon';
import { dragRange, linkRoute, roundedPath, separateLanes } from './ganttRange';
import { useWidgetActionSlot } from '@/Function/widget/WidgetActionSlot';
import { DEPENDENCY_KINDS, asDependencyKind, endsOfKind, kindOfEnds, type BarEnd, type DependencyKind } from '@/Function/shared/objectDependencyModel';
import { addElementDependency, removeElementDependency, setElementDependencyKind, useElementDependencies } from '@/hooks/elementDependencyData';
import { outlook, warmthGradient, warnsAboutTime } from '@/Function/shared/pace';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { MenuIcon } from '@/ui/icons/MenuIcon';

/** Pre-grouped band (e.g. a list's per-Object
 *  sections). When provided it wins over the legacy `object`-tree grouping. */
export interface GanttSection {
  id: string;
  name: string | null;
  icon?: ReactNode;
  elements?: ElementWithDetails[];
  /** Set on an Object's section bands (ListSection.objectSectionId): a
   *  section is not an Object, so its band carries no Object mark. */
  objectSectionId?: string | null;
}

interface GanttViewProps {
  elements: ElementWithDetails[];
  object?: ClaywareObjectWithChildren;
  sections?: GanttSection[];
  onRefresh?: () => void;
  /** Persistence override for drag-to-move / drag-to-resize / drag-to-schedule.
   *  Default = updateElement (Element bars). A Gantt of Objects
   *  passes updateObject here so dragging an Object bar writes
   *  objects.start_date / objects.due_date instead. */
  onItemUpdate?: (id: string, updates: { start_date?: string | null; due_date?: string | null }) => Promise<unknown>;
  /** The Space's Phases to draw as background bands across the timeline. Omit
   *  where there's no Space to scope them to (or none exist yet) — bands
   *  simply don't render. */
  phases?: Phase[];
  /** object_milestones rows to draw as ◇ markers across the timeline. Read-only
   *  here — the Object Overview's Milestones widget owns add/rename/move/delete. */
  milestones?: ObjectMilestone[];
  /** Opens an Element's detail from its row or bar. A drag on the bar never
   *  opens it. Omit and a click only selects the row. */
  onElementOpen?: (element: ElementWithDetails) => void;
  /** The scale it opens at: Elements by day, an Object's by week, a
   *  Portfolio under another by month, a top Portfolio by quarter. */
  defaultZoom?: ZoomLevel;
  /** What a row stands for. Both lay out alike — the name on a line of its
   *  own, the bar under it — an Element's row slimmer, an Object's roomier
   *  with its milestones under the bar and its own icon for the Status mark. */
  rowScale?: keyof typeof ROW_SCALE;
  /** Dependencies between rows, by row id: `to` waits for `from`. Drawn as a
   *  curve from the end of one bar to the start of the other, in the danger
   *  color when `conflict` (the dates break the order). */
  links?: GanttLink[];
  /** Present when the viewer may add a dependency: a bar grows a handle at
   *  its end; dragging it onto another bar asks for `to` to wait for `from`. */
  onLinkCreate?: (from: string, to: string, kind: DependencyKind) => void;
  /** Present when the viewer may change which ends a dependency ties. */
  onLinkKindChange?: (link: GanttLink, kind: DependencyKind) => void;
  /** Present when the viewer may remove one, from the mark on its line. */
  onLinkRemove?: (link: GanttLink) => void;
  /** Present when the viewer may add a milestone directly from the timeline toolbar. */
  onAddMilestone?: (input: { label: string; date: string; objectId?: string }) => Promise<void> | void;
  /** The Objects a new milestone may go to, when the timeline shows more than
   *  one's work: the form then asks which (`objectId`), the first by default. */
  milestoneTargets?: readonly { id: string; name: string }[];
}

export interface GanttLink {
  id?: string;
  from: string;
  to: string;
  /** Which ends it ties (fs when absent). */
  kind?: DependencyKind;
  /** The dates break it: drawn in red. */
  conflict?: boolean;
  /** Drawn in a quiet grey, never red or blue (Element dependencies). */
  quiet?: boolean;
}

export type ZoomLevel = 'day' | 'week' | 'month' | 'quarter';

// One shared horizontal scale: pixels per day. Headers, grid, bars, the
// today-line and drag math all derive from this so every zoom level stays
// aligned (the old per-zoom "column = 1 unit" header drifted off the bars).
const ZOOM_LABEL: Record<ZoomLevel, string> = { day: 'Day', week: 'Week', month: 'Month', quarter: 'Quarter' };

const PX_PER_DAY: Record<ZoomLevel, number> = { day: 40, week: 12, month: 4.5, quarter: 2 };

// Stable empty-array default so an omitted `phases` prop doesn't hand the
// Phase-band memo a fresh reference (and a re-render) every render.
const EMPTY_PHASES: Phase[] = [];
const EMPTY_MILESTONES: ObjectMilestone[] = [];
// Pointer travel under this many pixels still counts as a click on a bar.
const DRAG_CLICK_TOLERANCE_PX = 3;

function formatDate(date: Date, format: 'short' | 'full' | 'pill', locale: string): string {
  if (format === 'full') {
    return date.toLocaleDateString(locale, { year: 'numeric', month: '2-digit', day: '2-digit' });
  }
  return date.toLocaleDateString(locale, { month: 'short', day: 'numeric' });
}

// Visible horizon per zoom — the range is data-driven but never narrower
// than today−back … today+ahead, so coarse zooms (month / quarter) always
// show future runway instead of collapsing to the few dated elements.
const RANGE_HORIZON: Record<ZoomLevel, { back: number; ahead: number; pad: number }> = {
  day: { back: 7, ahead: 30, pad: 7 },
  week: { back: 28, ahead: 120, pad: 14 },
  month: { back: 90, ahead: 365, pad: 30 },
  quarter: { back: 180, ahead: 730, pad: 90 },
};

function getDateRange(elements: ElementWithDetails[], zoom: ZoomLevel): { start: Date; end: Date } {
  const today = startOfDay(new Date());
  const horizon = RANGE_HORIZON[zoom];
  let minDate = today;
  let maxDate = today;

  elements.forEach((el) => {
    for (const raw of [el.start_date, el.due_date]) {
      const d = parseDateOnly(raw, null);
      if (!d) continue;
      if (d < minDate) minDate = d;
      if (d > maxDate) maxDate = d;
    }
  });

  const start = addDays(minDate, -horizon.pad);
  const end = addDays(maxDate, horizon.pad);
  const floorStart = addDays(today, -horizon.back);
  const ceilEnd = addDays(today, horizon.ahead);
  return {
    start: start < floorStart ? start : floorStart,
    end: end > ceilEnd ? end : ceilEnd,
  };
}

// ---- two-tier timeline header ----

interface HeaderSpan { label: string; days: number }
interface HeaderUnit {
  label: string;
  sub?: string;
  days: number;
  startDay: number;
  isWeekend?: boolean;
  isToday?: boolean;
}

/** Tier 1 — context band. Months for day/week zoom, years for month/quarter. */
function buildHeaderSpans(start: Date, totalDays: number, zoom: ZoomLevel, locale: string): HeaderSpan[] {
  const spans: HeaderSpan[] = [];
  let cursor = 0;
  while (cursor < totalDays) {
    const date = addDays(start, cursor);
    let next: Date;
    let label: string;
    if (zoom === 'day' || zoom === 'week') {
      next = new Date(date.getFullYear(), date.getMonth() + 1, 1);
      label = date.toLocaleDateString(locale, { month: 'long', year: 'numeric' });
    } else {
      next = new Date(date.getFullYear() + 1, 0, 1);
      label = String(date.getFullYear());
    }
    const days = Math.min(daysBetween(date, next), totalDays - cursor);
    spans.push({ label, days });
    cursor += days;
  }
  return spans;
}

/** Tier 2 — unit cells. Day numbers / week starts / months / quarters. */
function buildHeaderUnits(start: Date, totalDays: number, zoom: ZoomLevel, locale: string): HeaderUnit[] {
  const units: HeaderUnit[] = [];
  const today = startOfDay(new Date());
  let cursor = 0;
  while (cursor < totalDays) {
    const date = addDays(start, cursor);
    if (zoom === 'day') {
      units.push({
        label: String(date.getDate()),
        sub: date.toLocaleDateString(locale, { weekday: 'narrow' }),
        days: 1,
        startDay: cursor,
        isWeekend: date.getDay() === 0 || date.getDay() === 6,
        isToday: daysBetween(date, today) === 0,
      });
      cursor += 1;
    } else if (zoom === 'week') {
      const days = Math.min(7, totalDays - cursor);
      units.push({ label: formatDate(date, 'pill', locale), days, startDay: cursor });
      cursor += days;
    } else if (zoom === 'month') {
      const next = new Date(date.getFullYear(), date.getMonth() + 1, 1);
      const days = Math.min(daysBetween(date, next), totalDays - cursor);
      units.push({
        label: date.toLocaleDateString(locale, { month: 'short' }),
        days,
        startDay: cursor,
      });
      cursor += days;
    } else {
      const q = Math.floor(date.getMonth() / 3);
      const next = new Date(date.getFullYear(), (q + 1) * 3, 1);
      const days = Math.min(daysBetween(date, next), totalDays - cursor);
      units.push({ label: `Q${q + 1}`, days, startDay: cursor });
      cursor += days;
    }
  }
  return units;
}

// Row and bar heights by what a row stands for: an Element's row is
// compact; an Object is a bigger unit of work, so its rows stand further
// apart and its bar is thicker.
// An Object row is laid out as Linear lays out a project: its name on a
// line of its own, a quiet bar under it, and its milestones' names under
// the bar — so the row is tall and the bar is slim.
// An Element's row is the same, slimmer and with nothing under its bar.
const EMPTY_LINKS: GanttLink[] = [];
const ROW_SCALE = {
  element: { row: 60, bar: 20, barTop: 30 },
  object: { row: 88, bar: 30, barTop: 32 },
} as const;
const ROW_TITLE_TOP = 8;      // px from the row's top to the name line
const UNDATED_ROW_H = 32;     // an undated Element's row: its name line alone
const SECTION_HEADER_H = 32;
// Bars are a quiet grey whatever their Status — the mark on the name line
// says the Status; the bar's fill says only how much is done.
const BAR_HUE = statusColor('todo');
const SECTION_GAP = 8;
const HEADER_TIER1_H = 20;
const HEADER_TIER2_H = 28;

// Continuous zoom multiplier applied on top of the preset px/day. The
// magnifier +/− steps through it; clamped so bars stay usable.
const ZOOM_MIN = 0.35;
const ZOOM_MAX = 4;
const ZOOM_STEP = 1.25;

export function GanttView({
  elements,
  object,
  sections,
  onRefresh,
  onItemUpdate,
  onElementOpen,
  phases = EMPTY_PHASES,
  milestones = EMPTY_MILESTONES,
  defaultZoom = 'day',
  rowScale = 'element',
  links: linksProp,
  onLinkCreate: onLinkCreateProp,
  onLinkRemove: onLinkRemoveProp,
  onLinkKindChange: onLinkKindChangeProp,
  onAddMilestone,
  milestoneTargets,
}: GanttViewProps) {
  const ROW_H = ROW_SCALE[rowScale].row;
  const BAR_H = ROW_SCALE[rowScale].bar;
  const BAR_TOP = ROW_SCALE[rowScale].barTop;
  const todayKey = fmtDateOnly(new Date());
  // Present when the Timeline sits under a tab bar (an Object's, a Portfolio's).
  const tabBarSlot = useWidgetActionSlot();

  // Elements bring their own dependencies (their depends_on edges) and are
  // linked, re-tied and unlinked here; a caller that passes `links` (the
  // Objects' Timeline) owns them instead. Element lines stay grey.
  const ownsElementLinks = rowScale === 'element' && linksProp === undefined;
  // The lists of Elements carry no edges, so the dependencies are read here.
  const elementIds = useMemo(() => elements.map((el) => el.id), [elements]);
  const dependencyEdges = useElementDependencies(elementIds, ownsElementLinks);
  const elementLinks = useMemo<GanttLink[]>(() => {
    if (!ownsElementLinks) return EMPTY_LINKS;
    return dependencyEdges.map((edge) => {
      const attributes = (edge.attributes ?? {}) as { kind?: unknown };
      return { id: edge.id, from: edge.from_element, to: edge.to_element, kind: asDependencyKind(attributes.kind), quiet: true };
    });
  }, [ownsElementLinks, dependencyEdges]);
  const links = linksProp ?? elementLinks;
  const { onLinkCreate, onLinkRemove, onLinkKindChange } = useMemo(() => {
    if (!ownsElementLinks) {
      return { onLinkCreate: onLinkCreateProp, onLinkRemove: onLinkRemoveProp, onLinkKindChange: onLinkKindChangeProp };
    }
    const after = (work: Promise<void>) => {
      void work.then(() => onRefresh?.()).catch((e) => console.error('Dependency change failed', e));
    };
    return {
      onLinkCreate: onLinkCreateProp ?? ((from: string, to: string, kind: DependencyKind) => {
        if (from === to || elementLinks.some((l) => l.from === from && l.to === to)) return;
        after(addElementDependency(from, to, kind));
      }),
      onLinkRemove: onLinkRemoveProp ?? ((link: GanttLink) => { if (link.id) after(removeElementDependency(link.id)); }),
      onLinkKindChange: onLinkKindChangeProp ?? ((link: GanttLink, kind: DependencyKind) => { if (link.id) after(setElementDependencyKind(link.id, kind)); }),
    };
  }, [ownsElementLinks, onLinkCreateProp, onLinkRemoveProp, onLinkKindChangeProp, elementLinks, onRefresh]);
  const objectRows = rowScale === 'object';
  // Drawing a dependency: from a bar's end handle to wherever the pointer is,
  // in the timeline's own coordinates. Over any part of another dated row it
  // snaps to that row's bar — its nearer end — and released there, it links.
  const canvasRef = useRef<HTMLDivElement | null>(null);
  // The row under the pointer: its bar shows its dependency handles. Set from
  // anywhere on the row (its lane, name, bar or handles), so reaching for a
  // handle never hides it.
  const [hoveredBar, setHoveredBar] = useState<string | null>(null);
  const [linking, setLinking] = useState<{ from: string; fromEnd: BarEnd; x: number; y: number; to: string | null; toEnd: BarEnd } | null>(null);
  const linkCreateRef = useRef(onLinkCreate);
  useEffect(() => { linkCreateRef.current = onLinkCreate; }, [onLinkCreate]);
  const linkingFrom = linking?.from ?? null;
  const linkingEnd = linking?.fromEnd ?? 'finish';
  useEffect(() => {
    if (!linkingFrom) return;
    const at = (e: MouseEvent) => {
      const canvas = canvasRef.current;
      const rect = canvas?.getBoundingClientRect();
      if (!canvas || !rect) return null;
      const point = { x: e.clientX - rect.left, y: e.clientY - rect.top };
      const row = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-row-id]');
      const to = row?.getAttribute('data-row-id') ?? null;
      const bar = to && to !== linkingFrom
        ? canvas.querySelector<HTMLElement>(`[data-bar-id="${CSS.escape(to)}"]`)
        : null;
      if (!bar || !to) return { ...point, to: null, toEnd: 'start' as BarEnd };
      const b = bar.getBoundingClientRect();
      const toEnd: BarEnd = e.clientX < b.left + b.width / 2 ? 'start' : 'finish';
      return { x: (toEnd === 'start' ? b.left : b.right) - rect.left, y: b.top + b.height / 2 - rect.top, to, toEnd };
    };
    const move = (e: MouseEvent) => { const p = at(e); if (p) setLinking({ from: linkingFrom, fromEnd: linkingEnd, ...p }); };
    const up = (e: MouseEvent) => {
      const p = at(e);
      if (p?.to) linkCreateRef.current?.(linkingFrom, p.to, kindOfEnds(linkingEnd, p.toEnd));
      setLinking(null);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    return () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
  }, [linkingFrom, linkingEnd]);

  /** Where a row's bar starts, from the row's top. */
  const barTopOf = (rowTop: number) => rowTop + BAR_TOP;
  // Bars persist their dates through this callback. Defaults to updateElement
  // for the Element Gantt; a Gantt of Objects overrides it with
  // updateObject so dragging an Object bar writes objects.start_date /
  // objects.due_date. Wrapped in useCallback so the drag effects' deps stay
  // stable (otherwise every parent render would re-attach window listeners).
  const { t, locale } = useI18n();
  const persistDates = useCallback(
    (id: string, u: { start_date?: string | null; due_date?: string | null }) =>
      onItemUpdate ? onItemUpdate(id, u) : updateElement(id, u),
    [onItemUpdate],
  );
  const [zoom, setZoom] = useState<ZoomLevel>(defaultZoom);
  const [zoomScale, setZoomScale] = useState(1);
  const [milestoneOpen, setMilestoneOpen] = useState(false);
  const [milestoneLabel, setMilestoneLabel] = useState('');
  const [milestoneDate, setMilestoneDate] = useState<string>(() => fmtDateOnly(new Date()));
  const [milestoneTarget, setMilestoneTarget] = useState('');
  // Milestones draw in the person's colour (Settings); a late one in red.
  const milestoneTone = useMilestoneColor();
  const [savingMilestone, setSavingMilestone] = useState(false);
  const [collapsedSections, setCollapsedSections] = useState<Set<string>>(new Set());
  const [selectedElement, setSelectedElement] = useState<string | null>(null);
  // Set on a mouseup that moved the bar, so the click that follows the drag
  // does not also open the Element. Cleared on the next mousedown on a bar.
  const draggedRef = useRef(false);
  const activateElement = (element: ElementWithDetails) => {
    if (onElementOpen) {
      setSelectedElement(element.id);
      onElementOpen(element);
    } else {
      setSelectedElement(selectedElement === element.id ? null : element.id);
    }
  };
  const [dragging, setDragging] = useState<{ elementId: string; type: 'move' | 'resize-start' | 'resize-end'; startX: number; originalStart: Date | null; originalEnd: Date | null } | null>(null);
  const [dragDaysDelta, setDragDaysDelta] = useState(0);
  // Drag-to-schedule an undated row: anchor day + current day while dragging
  // across its empty lane. laneLeft is the lane's viewport x at mousedown.
  const [creating, setCreating] = useState<{ elementId: string; anchorDay: number; currentDay: number; laneLeft: number } | null>(null);
  const timelineRef = useRef<HTMLDivElement>(null);
  const bodyScrollRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const pxPerDay = PX_PER_DAY[zoom] * zoomScale;
  const zoomBy = (factor: number) =>
    setZoomScale((s) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, s * factor)));

  // Calculate date range
  const dateRange = useMemo(() => getDateRange(elements, zoom), [elements, zoom]);
  const totalDays = daysBetween(dateRange.start, dateRange.end);
  const timelineWidth = totalDays * pxPerDay;

  const headerSpans = useMemo(
    () => buildHeaderSpans(dateRange.start, totalDays, zoom, locale),
    [dateRange.start, totalDays, zoom, locale]
  );
  const headerUnits = useMemo(
    () => buildHeaderUnits(dateRange.start, totalDays, zoom, locale),
    [dateRange.start, totalDays, zoom, locale]
  );

  // The current Object supplies the fallback section's name.
  const objectNameMap = useMemo(
    () => new Map(object ? [[object.id, object.name]] : []),
    [object],
  );

  // Bands: explicit `sections` prop when given (keeps the caller's order and
  // names, e.g. Phase 1 / Phase 2), else group by parent Object name.
  const elementsBySection = useMemo(() => {
    if (sections) {
      return sections
        .filter((s) => (s.elements?.length ?? 0) > 0)
        // An Object's section is not an Object: its band carries no Object mark.
        .map((s) => ({ key: s.id, name: s.name || null, icon: s.icon, plain: s.objectSectionId !== undefined, elements: s.elements ?? [] }));
    }
    const sectionMap = new Map<string | null, ElementWithDetails[]>();
    elements.forEach((el) => {
      const key = el.object_id ? objectNameMap.get(el.object_id) ?? null : null;
      if (!sectionMap.has(key)) sectionMap.set(key, []);
      sectionMap.get(key)!.push(el);
    });
    return Array.from(sectionMap.entries()).map(([name, els]) => ({
      key: name ?? '__no_section__',
      name,
      icon: undefined as ReactNode,
      plain: false,
      elements: els,
    }));
  }, [sections, elements, objectNameMap]);

  // Compute vertical layout: precompute top-offsets per element id
  // An undated Element has no bar under its name: its row is only the name line.
  const rowHeightOf = useCallback((el: ElementWithDetails) =>
    (rowScale === 'element' && !el.start_date && !el.due_date ? UNDATED_ROW_H : ROW_H), [rowScale, ROW_H]);
  const layout = useMemo(() => {
    const tops = new Map<string, number>();
    const sectionTops = new Map<string, number>(); // section key → top
    let y = 0;
    elementsBySection.forEach(({ key, name, elements: sectionElements }) => {
      if (name) {
        sectionTops.set(key, y);
        y += SECTION_HEADER_H;
      }
      const isCollapsed = collapsedSections.has(key);
      if (!isCollapsed) {
        sectionElements.forEach(el => {
          tops.set(el.id, y);
          y += rowHeightOf(el);
        });
      }
      y += SECTION_GAP;
    });
    return { tops, sectionTops, totalHeight: y };
  }, [elementsBySection, collapsedSections, rowHeightOf]);

  // Calculate position for an Element bar (with drag offset applied)
  const getBarPosition = useCallback((element: ElementWithDetails): { left: number; width: number } | null => {
    let startDate = parseDateOnly(element.start_date, null);
    let endDate = parseDateOnly(element.due_date, null);

    if (!startDate && !endDate) return null;

    // The element being dragged previews where the drag would put it.
    if (dragging && dragging.elementId === element.id && dragDaysDelta !== 0) {
      ({ start: startDate, end: endDate } = dragRange({ start: startDate, end: endDate }, dragging.type, dragDaysDelta));
    }

    const effectiveStart = startDate ?? endDate!;
    const effectiveEnd = endDate ?? startDate!;

    const daysFromStart = daysBetween(dateRange.start, effectiveStart);
    // Due date is inclusive: a same-day bar still occupies one full day cell.
    const duration = Math.max(1, daysBetween(effectiveStart, effectiveEnd) + 1);

    return {
      left: daysFromStart * pxPerDay,
      width: duration * pxPerDay,
    };
  }, [dateRange.start, pxPerDay, dragging, dragDaysDelta]);

  const linkGeometries = (() => {
    const raw = links.map((link) => {
      const source = elements.find((el) => el.id === link.from);
      const target = elements.find((el) => el.id === link.to);
      const sourcePos = source && getBarPosition(source);
      const targetPos = target && getBarPosition(target);
      const sourceTop = layout.tops.get(link.from);
      const targetTop = layout.tops.get(link.to);
      if (!sourcePos || !targetPos || sourceTop === undefined || targetTop === undefined) return null;
      const ends = endsOfKind(link.kind ?? 'fs');
      const sx = ends.from === 'start' ? sourcePos.left : sourcePos.left + Math.max(sourcePos.width, 20);
      const tx = ends.to === 'start' ? targetPos.left : targetPos.left + Math.max(targetPos.width, 20);
      const sy = barTopOf(sourceTop) + BAR_H / 2;
      const ty = barTopOf(targetTop) + BAR_H / 2;
      return { link, sx, sy, tx, ty, route: linkRoute(sx, sy, ends.from === 'start' ? -1 : 1, tx, ty, ends.to === 'start' ? 1 : -1, ROW_H, LINK_OUT) };
    });
    const drawn = raw.filter((r): r is NonNullable<typeof r> => r !== null);
    // Lines that would run down the same rows on one vertical take lanes of their own.
    const routes = separateLanes(drawn.map((r) => r.route), LINK_LANE);
    const byLink = new Map<GanttLink, { sx: number; sy: number; tx: number; ty: number; markX: number; markY: number; d: string; stroke: string }>();
    drawn.forEach((r, i) => {
      const route = routes[i];
      byLink.set(r.link, {
        sx: r.sx, sy: r.sy, tx: r.tx, ty: r.ty,
        markX: route.mark[0],
        markY: route.mark[1],
        d: roundedPath(route.points, LINK_RADIUS),
        // The key blue for an order kept, the key red for one the dates break;
        // grey where colour says nothing (Elements).
        stroke: r.link.quiet ? 'color-mix(in oklab, var(--muted-foreground) 75%, transparent)'
          : r.link.conflict ? 'var(--status-danger)' : 'var(--accent-default)',
      });
    });
    return byLink;
  })();
  /** A dependency's line, between the ends its kind ties: out of the first
   *  bar's start (leftward) or finish (rightward) in a straight run, rounded
   *  turns, and into the second bar's start (from the left) or finish (from
   *  the right); when the second bar starts behind the first's end it doubles
   *  back between the rows. The mark sits on the run between the rows. */
  const linkGeometry = (link: GanttLink) => linkGeometries.get(link) ?? null;

  // Handle drag start
  const handleDragStart = (e: React.MouseEvent, elementId: string, type: 'move' | 'resize-start' | 'resize-end') => {
    e.preventDefault();
    e.stopPropagation();
    draggedRef.current = false;

    const element = elements.find(el => el.id === elementId);
    if (!element) return;

    setDragging({
      elementId,
      type,
      startX: e.clientX,
      originalStart: parseDateOnly(element.start_date, null),
      originalEnd: parseDateOnly(element.due_date, null),
    });
  };

  // Handle drag move and mouse up
  useEffect(() => {
    if (!dragging) return;

    const handleMouseMove = (e: MouseEvent) => {
      const deltaX = e.clientX - dragging.startX;
      const delta = Math.round(deltaX / pxPerDay);
      setDragDaysDelta(delta);
    };

    const handleMouseUp = async (e: MouseEvent) => {
      if (!dragging) return;

      const deltaX = e.clientX - dragging.startX;
      const daysDelta = Math.round(deltaX / pxPerDay);
      // At month/quarter zoom a few pixels already move the dates; any move
      // of the dates is a drag, never a click.
      draggedRef.current = daysDelta !== 0 || Math.abs(deltaX) > DRAG_CLICK_TOLERANCE_PX;

      if (daysDelta !== 0) {
        const { start: newStartDate, end: newEndDate } = dragRange(
          { start: dragging.originalStart, end: dragging.originalEnd }, dragging.type, daysDelta);

        // Save to database. A range pulled back to one day is a due date
        // alone, as the list's date cell stores it.
        try {
          const updates: { start_date?: string | null; due_date?: string } = {};
          if (newEndDate) updates.due_date = fmtDateOnly(newEndDate);
          if (newStartDate) {
            updates.start_date = newEndDate && fmtDateOnly(newStartDate) === fmtDateOnly(newEndDate) ? null : fmtDateOnly(newStartDate);
          }

          if (Object.keys(updates).length > 0) {
            await persistDates(dragging.elementId, updates);
            onRefresh?.();
          }
        } catch (error) {
          console.error('Failed to update element dates:', error);
        }
      }

      setDragging(null);
      setDragDaysDelta(0);
    };

    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);

    return () => {
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
    };
  }, [dragging, pxPerDay, onRefresh, persistDates]);

  // Drag-to-schedule: track the pointer while sweeping an undated row's lane,
  // then persist [min, max] as start/due on release (single day → due only).
  useEffect(() => {
    if (!creating) return;

    const dayAtX = (clientX: number) => {
      const day = Math.floor((clientX - creating.laneLeft) / pxPerDay);
      return Math.max(0, Math.min(totalDays - 1, day));
    };

    const handleMouseMove = (e: MouseEvent) => {
      const day = dayAtX(e.clientX);
      setCreating((prev) => (prev ? { ...prev, currentDay: day } : prev));
    };

    const handleMouseUp = async (e: MouseEvent) => {
      const day = dayAtX(e.clientX);
      const from = Math.min(creating.anchorDay, day);
      const to = Math.max(creating.anchorDay, day);
      const startDate = addDays(dateRange.start, from);
      const dueDate = addDays(dateRange.start, to);
      try {
        await persistDates(
          creating.elementId,
          from === to
            ? { due_date: fmtDateOnly(dueDate) }
            : { start_date: fmtDateOnly(startDate), due_date: fmtDateOnly(dueDate) }
        );
        onRefresh?.();
      } catch (error) {
        console.error('Failed to schedule item:', error);
      }
      setCreating(null);
    };

    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);
    return () => {
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
    };
  }, [creating, pxPerDay, totalDays, dateRange.start, onRefresh, persistDates]);

  const scrollToToday = useCallback((smooth: boolean) => {
    const daysFromStart = daysBetween(dateRange.start, startOfDay(new Date()));
    const containerW = containerRef.current?.clientWidth ?? 0;
    const scrollPosition = (daysFromStart * pxPerDay) - (containerW / 2);
    const target = Math.max(0, scrollPosition);
    if (bodyScrollRef.current) {
      bodyScrollRef.current.scrollTo({ left: target, behavior: smooth ? 'smooth' : 'auto' });
    }
    if (timelineRef.current) {
      timelineRef.current.scrollLeft = target;
    }
  }, [dateRange.start, pxPerDay]);

  // Scroll to today on mount
  useEffect(() => {
    scrollToToday(false);
  }, [scrollToToday]);

  // Find dependencies for drawing arrows


  const toggleSection = (key: string) => {
    const next = new Set(collapsedSections);
    if (next.has(key)) next.delete(key); else next.add(key);
    setCollapsedSections(next);
  };


  /** A row's mark: an Object's own icon, an Element's Status mark. */
  const rowMark = (element: ElementWithDetails, size: number) => (
    <span className="flex shrink-0 text-muted-foreground">
      {objectRows
        ? <ItemIcon icon={element.icon ?? null} color={element.color ?? null} size={size} fallback={<ObjectIcon size={size} />} />
        : <ElementProgressMark status={element.status} progress={getElementProgress(element)} size={size} />}
    </span>
  );
  const titleText = objectRows ? 'text-[13px] font-semibold' : 'text-[12px] font-medium';
  /** A row's mark and name; the name opens it, from the keyboard too. */
  const rowTitle = (element: ElementWithDetails, className: string) => (
    <>
      {rowMark(element, 14)}
      <button type="button" title={element.title} className={`pointer-events-auto min-w-0 truncate rounded-sm text-left outline-none hover:underline focus-visible:ring-2 focus-visible:ring-[var(--accent-default)] ${className}`}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={() => activateElement(element)}>
        {element.title}
      </button>
    </>
  );

  // Out, the scale, in, and back to today — one quiet group.
  const scaleControl = (
    <div className="flex h-7 items-center gap-0.5">
      <button type="button" onClick={() => zoomBy(1 / ZOOM_STEP)} disabled={zoomScale <= ZOOM_MIN + 1e-6}
        title={t('Zoom out')} aria-label={t('Zoom out')}
        className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-[var(--surface-strong)] hover:text-foreground disabled:pointer-events-none disabled:opacity-40">
        <ZoomOut size={14} />
      </button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="xs" title={t('Scale')} className="min-w-[72px] text-muted-foreground hover:text-foreground">
            {t(ZOOM_LABEL[zoom])}
            {Math.abs(zoomScale - 1) > 1e-6 && <span className="tabular-nums text-muted-foreground">{Math.round(zoomScale * 100)}%</span>}
            <ChevronDown size={12} className="text-muted-foreground" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {(['day', 'week', 'month', 'quarter'] as ZoomLevel[]).map((z) => (
            <DropdownMenuItem key={z} onSelect={() => { setZoom(z); setZoomScale(1); }}>
              <span className="flex-1">{t(ZOOM_LABEL[z])}</span>
              {zoom === z && <MenuCheck />}
            </DropdownMenuItem>
          ))}
          {Math.abs(zoomScale - 1) > 1e-6 && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => setZoomScale(1)}><MenuIcon name="reset" />{t('Reset zoom')}</DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <button type="button" onClick={() => zoomBy(ZOOM_STEP)} disabled={zoomScale >= ZOOM_MAX - 1e-6}
        title={t('Zoom in')} aria-label={t('Zoom in')}
        className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-[var(--surface-strong)] hover:text-foreground disabled:pointer-events-none disabled:opacity-40">
        <ZoomIn size={14} />
      </button>
      <span aria-hidden className="mx-0.5 h-4 w-px bg-border" />
      <Button variant="ghost" size="xs" onClick={() => scrollToToday(true)} title={t('Today')} className="text-muted-foreground hover:text-foreground">
        <CalendarDays size={14} />
        {t('Today')}
      </Button>
      {onAddMilestone && (
        <>
          <span aria-hidden className="mx-0.5 h-4 w-px bg-border" />
          <Popover open={milestoneOpen} onOpenChange={(open) => {
            setMilestoneOpen(open);
            if (open) {
              setMilestoneLabel('');
              setMilestoneDate(fmtDateOnly(new Date()));
              setMilestoneTarget((cur) => (milestoneTargets?.some((o) => o.id === cur) ? cur : milestoneTargets?.[0]?.id ?? ''));
            }
          }}>
            <PopoverTrigger asChild>
              <Button variant="ghost" size="xs" title={t('Add milestone')} className="text-muted-foreground hover:text-foreground">
                <Plus size={14} />
                {t('Milestone')}
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-[260px] p-3">
              <form
                className="space-y-2.5"
                onSubmit={async (e) => {
                  e.preventDefault();
                  const trimmed = milestoneLabel.trim();
                  if (!trimmed || !milestoneDate || savingMilestone || (milestoneTargets && !milestoneTarget)) return;
                  setSavingMilestone(true);
                  try {
                    await onAddMilestone({ label: trimmed, date: milestoneDate, ...(milestoneTargets ? { objectId: milestoneTarget } : {}) });
                    setMilestoneOpen(false);
                  } catch (error) {
                    // Not saved: the form stays open with what was typed.
                    console.error('Milestone was not added:', error);
                  } finally {
                    setSavingMilestone(false);
                  }
                }}
              >
                <div className="text-[12px] font-medium text-foreground">{t('New milestone')}</div>
                {milestoneTargets && (
                  <Select value={milestoneTarget} onChange={(e) => setMilestoneTarget(e.target.value)} aria-label={t('Object')} className="w-full">
                    {milestoneTargets.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                  </Select>
                )}
                <Input
                  value={milestoneLabel}
                  onChange={(e) => setMilestoneLabel(e.target.value)}
                  placeholder={t('Milestone name')}
                  aria-label={t('Milestone name')}
                  className="h-8 text-[13px]"
                  autoFocus
                />
                <DateField
                  value={milestoneDate}
                  onChange={(next) => setMilestoneDate(next ?? fmtDateOnly(new Date()))}
                  placeholder="Milestone date"
                  clearable={false}
                  variant="secondary"
                  block
                />
                <div className="flex justify-end gap-1.5 pt-1">
                  <Button type="button" variant="ghost" size="xs" onClick={() => setMilestoneOpen(false)}>
                    {t('Cancel')}
                  </Button>
                  <Button type="submit" variant="primary" size="xs" disabled={!milestoneLabel.trim() || !milestoneDate || savingMilestone || (!!milestoneTargets && !milestoneTarget)}>
                    <Plus size={12} />{t('Add')}
                  </Button>
                </div>
              </form>
            </PopoverContent>
          </Popover>
        </>
      )}
    </div>
  );

  return (
    <div className="flex flex-col h-full bg-card">
      {/* The timeline's own controls (scale, today, milestone) stand in a
          strip of their own under the tab bar, at its right end beneath
          Filter and Display, so the tabs keep the tab bar's width. Without a
          tab bar the strip names the Object too. */}
      <div className="sticky top-0 z-30 flex items-center gap-3 border-b border-border bg-card px-4 py-1.5">
        {!tabBarSlot && object?.name && <span className="min-w-0 truncate text-[12px] leading-4 text-muted-foreground">{object.name}</span>}
        <div className="ml-auto">{scaleControl}</div>
      </div>

      {/* Main content */}
      <div className="flex-1 flex overflow-hidden" ref={containerRef}>
        {/* Right panel - Timeline */}
        <div className="flex-1 overflow-hidden flex flex-col">
          {/* Timeline header — tier 1: month/year context band, tier 2: units */}
          <div
            className="border-b border-border/60 overflow-x-hidden"
            ref={timelineRef}
            style={{ scrollbarWidth: 'none', height: HEADER_TIER1_H + HEADER_TIER2_H }}
          >
            <div className="relative" style={{ width: timelineWidth }}>
              {zoom !== 'day' && (() => {
                const left = daysBetween(dateRange.start, startOfDay(new Date())) * pxPerDay + pxPerDay / 2;
                if (left <= 0 || left >= timelineWidth) return null;
                // Today, named in the date row itself — where the line below points.
                return (
                  <span className="absolute z-10 -translate-x-1/2 whitespace-nowrap rounded-md bg-[var(--accent-default)] px-1.5 text-[10px] font-semibold leading-[18px] text-white"
                    style={{ left, top: HEADER_TIER1_H + (HEADER_TIER2_H - 18) / 2 }}>
                    {formatDate(new Date(), 'pill', locale)}
                  </span>
                );
              })()}
              <div className="flex" style={{ height: HEADER_TIER1_H }}>
                {headerSpans.map((span, idx) => (
                  <div
                    key={idx}
                    className="flex-shrink-0 flex items-center border-l border-border/40 first:border-l-0 overflow-hidden"
                    style={{ width: span.days * pxPerDay }}
                  >
                    <span className="sticky left-0 px-2 text-[10px] font-semibold text-muted-foreground whitespace-nowrap">
                      {span.label}
                    </span>
                  </div>
                ))}
              </div>
              <div className="flex" style={{ height: HEADER_TIER2_H }}>
                {headerUnits.map((unit, idx) => (
                  <div
                    key={idx}
                    className={`flex-shrink-0 flex flex-col items-center justify-center leading-none ${
                      unit.isWeekend && !unit.isToday ? 'opacity-60' : ''
                    }`}
                    style={{ width: unit.days * pxPerDay }}
                  >
                    {zoom === 'day' ? (
                      <>
                        <span className={`text-[9px] mb-0.5 ${unit.isToday ? 'text-[var(--accent-default)] font-semibold' : 'text-muted-foreground/70'}`}>
                          {unit.sub}
                        </span>
                        {unit.isToday ? (
                          <span className="min-w-[20px] h-[18px] px-1 rounded-md bg-[var(--accent-default)] text-white text-[11px] font-semibold flex items-center justify-center">
                            {unit.label}
                          </span>
                        ) : (
                          <span className="text-[11px] font-medium text-muted-foreground">{unit.label}</span>
                        )}
                      </>
                    ) : (
                      <span className="text-[11px] font-medium text-muted-foreground whitespace-nowrap px-1 truncate max-w-full">
                        {unit.label}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Timeline body */}
          <div
            ref={bodyScrollRef}
            tabIndex={0}
            role="region"
            aria-label={t('Timeline')}
            className="flex-1 overflow-auto"
            onScroll={(e) => {
              const el = e.currentTarget;
              // Horizontal: keep the two-tier header aligned with the bars.
              if (timelineRef.current) timelineRef.current.scrollLeft = el.scrollLeft;
            }}
          >
            <div
              ref={canvasRef}
              className="relative"
              // Fill to at least the scroll viewport so the day grid lines,
              // weekend tints and today-line span the full height — not just
              // down to the last row.
              style={{ width: timelineWidth, minHeight: `max(${Math.max(layout.totalHeight, 100)}px, 100%)` }}
              onMouseOver={(e) => {
                const row = (e.target as HTMLElement).closest<HTMLElement>('[data-row-id]')?.getAttribute('data-row-id') ?? null;
                setHoveredBar((cur) => (cur === row ? cur : row));
              }}
              onMouseLeave={() => setHoveredBar(null)}
            >
              {/* Grid background — unit boundaries + weekend tint (day zoom) */}
              <div className="absolute inset-0 flex">
                {headerUnits.map((unit, idx) => (
                  <div
                    key={idx}
                    className={`flex-shrink-0 border-r border-border/25 ${
                      unit.isWeekend ? 'bg-foreground/[0.015]' : ''
                    }`}
                    style={{ width: unit.days * pxPerDay }}
                  />
                ))}
              </div>

              {/* Phase bands — each Phase's date range as a background
                  band across the full timeline height. Reads the window
                  through phaseWindowMs (phaseWindow.ts) so "how wide is the
                  band" agrees with every other Phase-date reading in the app
                  (burn-up, forecast) — end_date is the Phase's last working
                  day, not the divider after it. */}
              {phases.map((phase, idx) => {
                const win = phaseWindowMs(phase);
                if (!win) return null;
                const left = ((win.t0 - dateRange.start.getTime()) / DAY_MS) * pxPerDay;
                const right = ((win.t1 - dateRange.start.getTime()) / DAY_MS) * pxPerDay;
                if (right <= 0 || left >= timelineWidth) return null;
                const clampedLeft = Math.max(0, left);
                const clampedWidth = Math.min(timelineWidth, right) - clampedLeft;
                return (
                  <div
                    key={phase.id}
                    className={`absolute top-0 bottom-0 pointer-events-none border-x border-border/30 ${
                      idx % 2 === 0 ? 'bg-primary/[0.04]' : 'bg-foreground/[0.03]'
                    }`}
                    style={{ left: clampedLeft, width: clampedWidth }}
                  >
                    <span className="absolute top-1 left-1.5 text-[10px] font-medium text-muted-foreground/70 truncate max-w-[calc(100%-8px)]">
                      {phase.name}
                    </span>
                  </div>
                );
              })}

              {/* Section rows: a tint across the timeline, and the
                  section's name at the pane's left edge, which folds it. */}
              {elementsBySection.map(({ key, name, icon, plain, elements: sectionElements }) => {
                if (!name) return null;
                const top = layout.sectionTops.get(key);
                if (top === undefined) return null;
                const isCollapsed = collapsedSections.has(key);
                const span = sectionSpan(sectionElements);
                return (
                  <div
                    key={`tint-${key}`}
                    className="pointer-events-none absolute left-0 flex items-center bg-foreground/[0.025]"
                    style={{ top, height: SECTION_HEADER_H, width: timelineWidth }}
                  >
                    <button
                      type="button"
                      onClick={() => toggleSection(key)}
                      aria-expanded={!isCollapsed}
                      title={isCollapsed ? t('Expand') : t('Collapse')}
                      className="group pointer-events-auto sticky left-2 z-[6] flex max-w-[320px] items-center gap-1.5 rounded-md bg-card px-1.5 py-0.5 text-left transition-colors hover:bg-[var(--surface-strong)]"
                    >
                      <span className="flex size-3.5 shrink-0 items-center justify-center text-muted-foreground/70 transition-colors group-hover:text-foreground">
                        <DisclosureTriangle open={!isCollapsed} />
                      </span>
                      {(icon || !plain) && (
                        <span className="flex size-3.5 shrink-0 items-center justify-center text-muted-foreground">
                          {icon ?? <ObjectIcon size={12} />}
                        </span>
                      )}
                      <span className="truncate text-[12px] font-medium text-foreground">{name}</span>
                      {span && (
                        <span className="shrink-0 whitespace-nowrap text-[11px] tabular-nums text-muted-foreground">
                          {formatDate(span.first, 'pill', locale)} – {formatDate(span.last, 'pill', locale)}
                        </span>
                      )}
                    </button>
                  </div>
                );
              })}

              {/* A group's whole span: from its first start to its last due,
                  drawn as a bracket on the group's own row — the Object's
                  schedule read off its Elements. Its dates stand beside the
                  group's name. */}
              {elementsBySection.map(({ key, name, elements: sectionElements }) => {
                if (!name) return null;
                const top = layout.sectionTops.get(key);
                const span = sectionSpan(sectionElements);
                if (top === undefined || !span) return null;
                const left = daysBetween(dateRange.start, span.first) * pxPerDay;
                const width = Math.max((daysBetween(span.first, span.last) + 1) * pxPerDay, 12);
                const color = 'color-mix(in oklab, var(--muted-foreground) 55%, transparent)';
                return (
                  <div key={`span-${key}`} className="pointer-events-none absolute z-[5]" style={{ left, width, top: top + 13 }}>
                    <div className="h-[4px] rounded-[1px]" style={{ backgroundColor: color }} />
                    <span className="absolute left-0 top-[4px] h-[5px] w-[5px]" style={{ backgroundColor: color, clipPath: 'polygon(0 0, 100% 0, 0 100%)' }} />
                    <span className="absolute right-0 top-[4px] h-[5px] w-[5px]" style={{ backgroundColor: color, clipPath: 'polygon(0 0, 100% 0, 100% 100%)' }} />
                  </div>
                );
              })}

              {/* Today line with pill label */}
              {(() => {
                const daysFromStart = daysBetween(dateRange.start, startOfDay(new Date()));
                const leftPos = daysFromStart * pxPerDay + (pxPerDay / 2);
                if (leftPos > 0 && leftPos < timelineWidth) {
                  return (
                    // The line alone marks today: a label on it sat over the
                    // dates in the header above. The header already tints today.
                    <div
                      className="absolute top-0 bottom-0 z-10 pointer-events-none"
                      style={{ left: leftPos - 0.5, width: 1, backgroundColor: 'color-mix(in oklab, var(--accent-default) 70%, transparent)' }}
                    />
                  );
                }
                return null;
              })()}

              {/* Milestones — one ◇ per object_milestones row, drawn chart-wide
                  (not tied to a row/section) since a milestone date matters
                  regardless of the current grouping. Same MilestoneDiamond
                  atom the Portfolio Timeline uses; read-only here (no onClick),
                  so add/delete stays that view's job. */}
              {!objectRows && milestones.map((m) => {
                const date = parseDateOnly(m.date, null);
                if (!date) return null;
                const left = daysBetween(dateRange.start, date) * pxPerDay + pxPerDay / 2;
                if (left < 0 || left > timelineWidth) return null;
                return (
                  <React.Fragment key={m.id}>
                    <div
                      className="absolute top-0 bottom-0 z-10 pointer-events-none"
                      style={{ left: left - 0.5, width: 1, borderLeft: '1px dashed var(--border-strong)' }}
                    />
                    <MilestoneDiamond left={left} top={4} label={m.label} date={m.date} className="z-20" />
                  </React.Fragment>
                );
              })}

              {/* Element bars + empty-lane schedule targets */}
              {elementsBySection.map(({ key, elements: sectionElements }) => {
                const isCollapsed = collapsedSections.has(key);
                if (isCollapsed) return null;

                return sectionElements.map((element) => {
                  const top = layout.tops.get(element.id);
                  if (top === undefined) return null;

                  const barPos = getBarPosition(element);

                  // Undated row — it names itself where its bar would be. An
                  // Element's whole row is a lane: sweeping it schedules the
                  // Element (a preview bar while dragging).
                  if (!barPos) {
                    // An undated Object only names itself: its dates are set on
                    // the Object, not swept onto the timeline.
                    if (objectRows) {
                      return (
                        <div key={element.id} data-row-id={element.id} className="pointer-events-none absolute" style={{ left: 0, width: timelineWidth, top: top + ROW_TITLE_TOP }}>
                          <span className="sticky left-3 inline-flex max-w-[320px] items-center gap-1.5 text-[13px] font-medium text-muted-foreground">
                            {rowMark(element, 14)}
                            <span className="truncate">{element.title}</span>
                            <span className="shrink-0 text-[11px] font-normal text-muted-foreground/70">{t('No dates')}</span>
                          </span>
                        </div>
                      );
                    }
                    const isCreatingThis = creating?.elementId === element.id;
                    const previewFrom = isCreatingThis ? Math.min(creating.anchorDay, creating.currentDay) : 0;
                    const previewTo = isCreatingThis ? Math.max(creating.anchorDay, creating.currentDay) : 0;
                    return (
                      <div key={element.id}>
                        <div
                          data-row-id={element.id}
                          className="group/lane absolute cursor-crosshair transition-colors hover:bg-muted/25"
                          style={{ left: 0, width: timelineWidth, top, height: UNDATED_ROW_H }}
                          onMouseDown={(e) => {
                            e.preventDefault();
                            const rect = e.currentTarget.getBoundingClientRect();
                            const day = Math.max(0, Math.min(totalDays - 1, Math.floor((e.clientX - rect.left) / pxPerDay)));
                            setCreating({ elementId: element.id, anchorDay: day, currentDay: day, laneLeft: rect.left });
                          }}
                        >
                          <span className="sticky left-3 inline-flex h-full max-w-[420px] items-center gap-1.5 select-none">
                            {rowTitle(element, `${titleText} text-muted-foreground`)}
                            <span className="shrink-0 text-[11px] text-muted-foreground/70">{t('No dates')}</span>
                            {!isCreatingThis && (
                              <span className="pointer-events-none shrink-0 text-[11px] text-muted-foreground opacity-0 transition-opacity group-hover/lane:opacity-100">
                                · {t('Drag to schedule')}
                              </span>
                            )}
                          </span>
                        </div>
                        {isCreatingThis && (
                          <div
                            className="pointer-events-none absolute z-10 rounded-[6px] border-2 border-dashed border-[var(--border-strong)] bg-[var(--surface-strong)]"
                            style={{
                              height: BAR_H,
                              left: previewFrom * pxPerDay,
                              width: Math.max((previewTo - previewFrom + 1) * pxPerDay, 8),
                              top: barTopOf(top),
                            }}
                          />
                        )}
                      </div>
                    );
                  }

                  const isDraggingThis = dragging?.elementId === element.id;
                  const isDone = element.status === 'done';
                  const isBlocked = element.status === 'blocked';
                  const barWidth = Math.max(barPos.width, 20);
                  const progress = getElementProgress(element);
                  // An Object's unfinished work takes on colour as the schedule
                  // really runs: clear at its start, a pale blue or red from there
                  // to today by whether it keeps pace, red from its first
                  // milestone on. Elements are not painted: their bars stay plain.
                  const startIdx = Math.round(barPos.left / pxPerDay);
                  const firstMilestone = objectRows
                    ? milestones.filter((m) => m.object_id === element.id).map((m) => m.date).sort()[0]
                    : undefined;
                  const milestoneDay = firstMilestone ? parseDateOnly(firstMilestone, null) : null;
                  const warmth = objectRows && warnsAboutTime(element.status)
                    ? warmthGradient(
                        barWidth,
                        (daysBetween(dateRange.start, startOfDay(new Date())) - startIdx + 1) * pxPerDay,
                        outlook(progress, element.start_date, element.due_date, todayKey),
                        milestoneDay ? (daysBetween(dateRange.start, milestoneDay) - startIdx + 0.5) * pxPerDay : null)
                    : null;
                  const assignedWorkers = (element.assignees ?? [])
                    .map((a) => a.worker)
                    .filter((w): w is NonNullable<typeof w> => !!w);

                  return (
                    <React.Fragment key={element.id}>
                    {/* The row itself: hovering anywhere on it shows the bar's
                        dependency handles, and a line dropped on it ties to its bar. */}
                    <div data-row-id={element.id} className="absolute" style={{ left: 0, width: timelineWidth, top, height: ROW_H }} />
                    {(() => {
                      const dueParsed = element.due_date ? parseDateOnly(element.due_date, null) : null;
                      const overdue = !isDone && !!dueParsed && dueParsed < startOfDay(new Date());
                      const pct = Math.round(isDone ? 100 : progress);
                      return (
                      // The name rides above its bar and stays in view while
                      // any of the bar is: the wrapper spans the bar, the
                      // name sticks to the pane's left edge inside it.
                      <div data-row-id={element.id} className="pointer-events-none absolute" style={{ left: barPos.left, width: Math.max(barWidth, 360), top: top + ROW_TITLE_TOP }}>
                        <span className="sticky left-3 inline-flex max-w-full items-center gap-1.5">
                          {rowTitle(element, `${titleText} ${isDone ? 'text-muted-foreground' : 'text-foreground'}`)}
                          {assignedWorkers.length > 0 && <WorkerAvatarStack workers={assignedWorkers} max={2} size={16} itemClassName="border-card" />}
                          {pct > 0 && (
                            <span
                              className="inline-flex h-[18px] shrink-0 items-center rounded-md px-1.5 text-[10.5px] font-semibold tabular-nums"
                              style={{ color: BAR_HUE, backgroundColor: `color-mix(in oklab, ${BAR_HUE} 15%, transparent)` }}
                            >
                              {pct}%
                            </span>
                          )}
                          {dueParsed && (
                            // The due date opens the calendar: a new day saves at
                            // once (a start after it moves back to it).
                            <DatePopover value={element.due_date ? element.due_date.slice(0, 10) : null} clearable={false}
                              onChange={(next) => {
                                if (!next) return;
                                const start = element.start_date ? element.start_date.slice(0, 10) : null;
                                void persistDates(element.id, start && start > next ? { start_date: next, due_date: next } : { due_date: next })
                                  .then(() => onRefresh?.())
                                  .catch((error) => console.error('Failed to update the due date:', error));
                              }}>
                              <button type="button" aria-label={t('Change due date')}
                                className={`pointer-events-auto flex shrink-0 items-center gap-1 rounded px-1 -mx-1 text-[11px] font-medium tabular-nums transition-colors hover:bg-[var(--surface-strong)] ${overdue ? 'text-[var(--status-danger)]' : 'text-muted-foreground hover:text-foreground'}`}>
                                <CalendarDays size={10} />
                                {formatDate(dueParsed, 'pill', locale)}
                              </button>
                            </DatePopover>
                          )}
                        </span>
                      </div>
                      );
                    })()}
                    {objectRows && milestones.filter((m) => m.object_id === element.id).map((m) => {
                      const date = parseDateOnly(m.date, null);
                      if (!date) return null;
                      const left = daysBetween(dateRange.start, date) * pxPerDay + pxPerDay / 2;
                      if (left < 0 || left > timelineWidth) return null;
                      const barEnd = barPos.left + barWidth;
                      const barCenterY = barTopOf(top) + BAR_H / 2;
                      const pastDue = !isDone && date < startOfDay(new Date());
                      const tone = pastDue ? 'var(--status-danger)' : milestoneTone;
                      const connLeft = left > barEnd ? barEnd : left < barPos.left ? left : null;
                      const connWidth = left > barEnd ? left - barEnd : left < barPos.left ? barPos.left - left : 0;
                      const shortDate = formatDate(date, 'pill', locale);
                      return (
                        <React.Fragment key={m.id}>
                          {/* Dashed connector linking the Milestone back to its Object bar */}
                          {connLeft !== null && connWidth > 4 && (
                            <div
                              aria-hidden="true"
                              className="pointer-events-none absolute z-10 border-t border-dashed"
                              style={{
                                left: connLeft,
                                width: connWidth,
                                top: barCenterY,
                                borderColor: `color-mix(in oklab, ${tone} 55%, transparent)`,
                              }}
                            />
                          )}
                          {/* Crisp Milestone diamond + readable label & date pill */}
                          <div
                            className="pointer-events-none absolute z-20 flex -translate-x-1/2 flex-col items-center"
                            style={{ left, top: barCenterY - 10 }}
                            title={m.label ? `${m.label} · ${shortDate}` : shortDate}
                          >
                            <MilestoneMark color={tone} />
                            <span className="mt-1 inline-flex max-w-[140px] items-center gap-1 whitespace-nowrap rounded-md border border-[var(--border-default)] bg-card px-1.5 py-0.5 text-[10.5px] font-medium leading-none text-foreground shadow-[var(--shadow-card)]">
                              <span className="truncate">{m.label || t('Milestone')}</span>
                              <span className="shrink-0 tabular-nums text-muted-foreground">{shortDate}</span>
                            </span>
                          </div>
                        </React.Fragment>
                      );
                    })}
                    {isDraggingThis && (() => {
                      // While a bar is dragged or stretched, the date each moving
                      // edge lands on is named above it.
                      const dayAt = (offset: number) => { const d = new Date(dateRange.start); d.setDate(d.getDate() + offset); return d; };
                      const startDay = Math.round(barPos.left / pxPerDay);
                      const endDay = startDay + Math.max(1, Math.round(barPos.width / pxPerDay)) - 1;
                      const pill = 'pointer-events-none absolute z-30 -translate-x-1/2 whitespace-nowrap rounded-md bg-[var(--accent-default)] px-1.5 text-[10px] font-semibold leading-[18px] text-white';
                      const pillTop = barTopOf(top) - 22;
                      return (
                        <>
                          {dragging.type !== 'resize-end' && <span className={pill} style={{ left: barPos.left, top: pillTop }}>{formatDate(dayAt(startDay), 'pill', locale)}</span>}
                          {dragging.type !== 'resize-start' && <span className={pill} style={{ left: barPos.left + barWidth, top: pillTop }}>{formatDate(dayAt(endDay), 'pill', locale)}</span>}
                        </>
                      );
                    })()}
                    {/* High-contrast Linear Roadmap bar: an even rim all round (no
                        status cap on its left end), proportional fill + 2px solid
                        bottom progress bar. */}
                    <div
                      className={`absolute rounded-[6px] cursor-pointer group border bg-[var(--surface-strong)] transition-[border-color,box-shadow] overflow-hidden ${
                        selectedElement === element.id || linking?.to === element.id ? 'border-[var(--accent-default)] ring-1 ring-[var(--accent-default)]/40'
                          : isBlocked ? 'border-[var(--status-danger)]/60' : 'border-[var(--border-default)] hover:border-[var(--border-strong)]'
                      } ${isDraggingThis ? 'border-[var(--accent-default)] shadow-lg' : ''}`}
                      data-bar-id={element.id}
                      data-row-id={element.id}
                      style={{
                        left: barPos.left,
                        width: barWidth,
                        height: BAR_H,
                        top: barTopOf(top),
                        // Lifted off the timeline: a step lighter than its ground, with a shadow under it.
                        boxShadow: isDraggingThis ? undefined : 'var(--shadow-1)',
                      }}
                      onClick={() => { if (!draggedRef.current) activateElement(element); }}
                      onMouseDown={(e) => handleDragStart(e, element.id, 'move')}
                    >
                      {warmth && (
                        <div className="pointer-events-none absolute inset-0 rounded-[inherit]" style={{ backgroundImage: warmth }} />
                      )}
                      {/* Proportional progress fill + crisp 2px bottom progress rule
                          (also fills cleanly at 100% done so 18% vs 100% pops instantly). */}
                      {(progress > 0 || isDone) && !warmth && (() => {
                        const fillPct = Math.min(100, isDone ? 100 : progress);
                        const fillHue = BAR_HUE;
                        return (
                          <>
                            <div
                              className="absolute inset-y-0 left-0 pointer-events-none"
                              style={{
                                width: `${fillPct}%`,
                                backgroundColor: `color-mix(in oklab, ${fillHue} 26%, transparent)`,
                              }}
                            />
                            <div
                              className="absolute bottom-0 left-0 h-[2px] pointer-events-none"
                              style={{
                                width: `${fillPct}%`,
                                backgroundColor: fillHue,
                              }}
                            />
                          </>
                        );
                      })()}

                      {/* Resize handles — the bar's two ends. Uncoloured: the
                          resize cursor shows them. */}
                      <div
                        className="absolute left-0 top-0 bottom-0 w-2.5 cursor-ew-resize rounded-l-md"
                        onMouseDown={(e) => { e.stopPropagation(); handleDragStart(e, element.id, 'resize-start'); }}
                        onClick={(e) => e.stopPropagation()}
                      />
                      <div
                        className="absolute right-0 top-0 bottom-0 w-2.5 cursor-ew-resize rounded-r-md"
                        onMouseDown={(e) => { e.stopPropagation(); handleDragStart(e, element.id, 'resize-end'); }}
                        onClick={(e) => e.stopPropagation()}
                      />

                    </div>

                    {onLinkCreate && !dragging && (['start', 'finish'] as const).map((end) => (
                      // A dependency handle at each end: drag one onto another
                      // row to tie this end to that bar's nearer end. A 20px
                      // target around a 10px dot, shown while the pointer is
                      // anywhere on the row — at rest they would sit on the
                      // very lines they draw.
                      <button key={end} type="button" data-row-id={element.id} title={t('Drag to add dependency')} aria-label={t('Drag to add dependency')}
                        className={`group/handle absolute z-20 flex size-5 cursor-crosshair items-center justify-center transition-opacity ${hoveredBar === element.id || linking?.from === element.id ? 'opacity-100' : 'opacity-0 focus-visible:opacity-100'}`}
                        style={{ left: end === 'start' ? barPos.left - 22 : barPos.left + barWidth + 2, top: barTopOf(top) + (BAR_H - 20) / 2 }}
                        onMouseDown={(e) => {
                          e.preventDefault(); e.stopPropagation();
                          const rect = canvasRef.current?.getBoundingClientRect();
                          if (rect) setLinking({ from: element.id, fromEnd: end, x: e.clientX - rect.left, y: e.clientY - rect.top, to: null, toEnd: 'start' });
                        }}>
                        <span className="size-2.5 rounded-full border-2 border-[var(--accent-default)] bg-card transition-[transform,background-color] group-hover/handle:scale-125 group-hover/handle:bg-[var(--accent-default)]" />
                      </button>
                    ))}
                    </React.Fragment>
                  );
                });
              })}

              {/* Dependency arrows */}
              <svg className="absolute inset-0 pointer-events-none" style={{ width: timelineWidth, height: layout.totalHeight }}>
                {links.map((link) => {
                  const g = linkGeometry(link);
                  if (!g) return null;
                  return (
                    <g key={`link-${link.from}-${link.to}`}>
                      <path d={g.d} fill="none" stroke={g.stroke} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                      <circle cx={g.sx} cy={g.sy} r="2.5" fill={g.stroke} />
                      <circle cx={g.tx} cy={g.ty} r="2.5" fill={g.stroke} />
                    </g>
                  );
                })}
                {linking && (() => {
                  const source = elements.find((el) => el.id === linking.from);
                  const pos = source && getBarPosition(source);
                  const top = layout.tops.get(linking.from);
                  if (!pos || top === undefined) return null;
                  const fromStart = linking.fromEnd === 'start';
                  const sx = fromStart ? pos.left : pos.left + Math.max(pos.width, 20);
                  const sy = barTopOf(top) + BAR_H / 2;
                  // Over a bar it has snapped to that bar's end, and comes in from its side.
                  const route = linkRoute(sx, sy, fromStart ? -1 : 1, linking.x, linking.y, linking.to && linking.toEnd === 'finish' ? -1 : 1, ROW_H, LINK_OUT);
                  return <path d={roundedPath(route.points, LINK_RADIUS)}
                    fill="none" stroke="var(--accent-default)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" strokeDasharray="3 3" />;
                })()}
              </svg>

              {/* Each dependency's mark, at the middle of its line: what waits
                  for what, and the way to remove it. */}
              {links.map((link) => {
                const g = linkGeometry(link);
                if (!g) return null;
                const source = elements.find((el) => el.id === link.from);
                const target = elements.find((el) => el.id === link.to);
                return (
                  <DropdownMenu key={`mark-${link.from}-${link.to}`}>
                    <DropdownMenuTrigger asChild>
                      <button type="button" aria-label={`${source?.title ?? ''} → ${target?.title ?? ''}`}
                        className="absolute z-20 flex size-3.5 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border bg-card transition-transform hover:scale-125"
                        style={{ left: g.markX, top: g.markY, borderColor: g.stroke }}>
                        <span className="h-px w-1.5" style={{ backgroundColor: g.stroke }} />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="start" className="w-72">
                      <div className="flex items-center gap-2 px-2 py-1.5 text-[13px] text-foreground">
                        <ItemIcon icon={source?.icon ?? null} color={source?.color ?? null} size={14} fallback={<ObjectIcon size={14} />} />
                        <span className="min-w-0 truncate">{source?.title}</span>
                      </div>
                      <div className="px-2 py-1 text-[12px] text-muted-foreground">{t('Blocking')}</div>
                      <div className="flex items-center gap-2 px-2 py-1.5 text-[13px] text-foreground">
                        <ItemIcon icon={target?.icon ?? null} color={target?.color ?? null} size={14} fallback={<ObjectIcon size={14} />} />
                        <span className="min-w-0 truncate">{target?.title}</span>
                      </div>
                      {link.conflict && <div className="px-2 py-1 text-[12px] text-[var(--status-danger)]">{t('Dates overlap')}</div>}
                      <DropdownMenuSeparator />
                      {DEPENDENCY_KINDS.map((kind) => (
                        <DropdownMenuItem key={kind} disabled={!onLinkKindChange}
                          onSelect={() => { if ((link.kind ?? 'fs') !== kind) onLinkKindChange?.(link, kind); }}>
                          <span className="w-6 shrink-0 font-mono text-[11px] text-muted-foreground">{kind.toUpperCase()}</span>
                          <span className="flex-1">{t(DEPENDENCY_KIND_LABEL[kind])}</span>
                          {(link.kind ?? 'fs') === kind && <MenuCheck />}
                        </DropdownMenuItem>
                      ))}
                      {onLinkRemove && (
                        <>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem onSelect={() => onLinkRemove(link)}>
                            <MenuIcon name="unlink" />
                            {t('Remove dependency')}
                          </DropdownMenuItem>
                        </>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                );
              })}
            </div>
          </div>
        </div>
      </div>

    </div>
  );
}

/** Pure. A group's whole span, from its first start to its last due; null
 *  when none of its Elements has a date. */
function sectionSpan(elements: ElementWithDetails[]): { first: Date; last: Date } | null {
  let first: Date | null = null;
  let last: Date | null = null;
  for (const el of elements) {
    const a = parseDateOnly(el.start_date, null) ?? parseDateOnly(el.due_date, null);
    const b = parseDateOnly(el.due_date, null) ?? parseDateOnly(el.start_date, null);
    if (a && (!first || a < first)) first = a;
    if (b && (!last || b > last)) last = b;
  }
  return first && last ? { first, last } : null;
}

/** A dependency drawn as an elbow with rounded corners: out of the source's
 *  end, down (or up) to the target's row, into its start. A target that
 *  starts before the source ends is reached by going round, between rows. */
/** How far a dependency line runs straight out of a bar, and back in. */
const LINK_OUT = 22;
/** The rounding at a dependency line's turns: enough to soften them, little
 *  enough that the runs between stay straight. */
const LINK_RADIUS = 14;
/** How far apart two dependency lines run where they would share a vertical. */
const LINK_LANE = 8;

/** What each kind of dependency says, in words. */
const DEPENDENCY_KIND_LABEL: Record<DependencyKind, string> = {
  fs: 'Finish to start',
  ss: 'Start to start',
  ff: 'Finish to finish',
  sf: 'Start to finish',
};


