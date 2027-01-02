'use client';

import { DatePopover } from '@/Function/shared/date/DateControl';
import { parseDateOnly, toDateOnlyString as fmtDateOnly, addDays, daysBetween, startOfDay } from '@/Function/shared/dateUtils';
import React, { useState, useMemo, useRef, useEffect, useLayoutEffect, useCallback } from 'react';
import type { ElementWithDetails } from '@/hooks/useSupabase';
import type { ObjectMilestone } from '@/types/database';
import { CalendarDays, ChevronDown, Plus, ZoomIn, ZoomOut } from '@/ui/icons';
import { Button } from '@/ui/button';
import { Input } from '@/ui/input';
import { Select } from '@/ui/select';
import { Popover, PopoverContent, PopoverTrigger } from '@/ui/popover';
import { DateField } from '@/Function/shared/date/DateControl';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, MenuCheck } from '@/ui/dropdown-menu';
import { ObjectIcon } from '@/Frame/icons';
import { statusColor } from '@/shared/designTokens';
import { getElementProgress } from '@/Function/shared/ElementProgressMark';
import { WorkerAvatarStack } from '@/Function/shared/WorkerAvatar';
import { ProgressDiamond, useMilestoneColor } from '@/Function/shared/MilestoneDiamond';
import { ItemIcon } from '@/Function/shared/itemIcon/ItemIcon';
import { dragRange, fittingZoom, linkRoute, PX_PER_DAY, roundedPath, separateLanes, spreadMarks, timelineRange, type ZoomLevel } from './ganttRange';
import { DEPENDENCY_KINDS, endsOfKind, kindOfEnds, type BarEnd, type DependencyKind } from '@/Function/shared/objectDependencyModel';
import { outlook, warmthGradient, warnsAboutTime } from '@/Function/shared/pace';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { MenuIcon } from '@/ui/icons/MenuIcon';

/** Objects on a timeline: one row per Object, its name on a line of its own
 *  over its bar, its milestones under the bar. The rows are Element-shaped
 *  (objectGanttBar.ts). */
interface GanttViewProps {
  elements: ElementWithDetails[];
  onRefresh?: () => void;
  /** Saves a bar's dates after a drag (updateObject). */
  onItemUpdate: (id: string, updates: { start_date?: string | null; due_date?: string | null }) => Promise<unknown>;
  /** object_milestones rows, drawn under their Object's bar. Read-only here —
   *  the Object Overview's Milestones widget owns rename/move/delete. */
  milestones?: ObjectMilestone[];
  /** How far each milestone has come (milestoneProgress.ts), filling its
   *  diamond as in the Milestones widget. Omit and it is an empty outline. */
  milestoneProgressOf?: (milestone: ObjectMilestone) => number;
  /** Opens an Object from its name or bar. A drag on the bar never opens it.
   *  Omit and a click only selects the row. */
  onElementOpen?: (element: ElementWithDetails) => void;
  /** The scale it opens at while no row is dated. With dated rows it opens
   *  at the finest of week, month and quarter that shows them all in the pane. */
  defaultZoom?: ZoomLevel;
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
}

export type { ZoomLevel };

const ZOOM_LABEL: Record<ZoomLevel, string> = { day: 'Day', week: 'Week', month: 'Month', quarter: 'Quarter' };

// Stable empty-array defaults, so an omitted prop doesn't hand the memos a
// fresh reference (and a re-render) every render.
const EMPTY_MILESTONES: ObjectMilestone[] = [];
// Pointer travel under this many pixels still counts as a click on a bar.
const DRAG_CLICK_TOLERANCE_PX = 3;

function formatDate(date: Date, format: 'short' | 'full' | 'pill', locale: string): string {
  if (format === 'full') {
    return date.toLocaleDateString(locale, { year: 'numeric', month: '2-digit', day: '2-digit' });
  }
  return date.toLocaleDateString(locale, { month: 'short', day: 'numeric' });
}

/** The dates the rows carry, for the range they need. */
function rowDates(elements: ElementWithDetails[]): Date[] {
  const out: Date[] = [];
  for (const el of elements) {
    for (const raw of [el.start_date, el.due_date]) {
      const d = parseDateOnly(raw, null);
      if (d) out.push(d);
    }
  }
  return out;
}

/** How wide a header label is, near enough to keep it clear of today's pill. */
const labelWidth = (text: string, px: number) => text.length * px * 0.62 + 8;

// ---- two-tier timeline header ----

interface HeaderSpan { label: string; short: string; days: number }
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
    let short: string;
    if (zoom === 'day' || zoom === 'week') {
      next = new Date(date.getFullYear(), date.getMonth() + 1, 1);
      label = date.toLocaleDateString(locale, { month: 'long', year: 'numeric' });
      short = date.toLocaleDateString(locale, { month: 'short' });
    } else {
      next = new Date(date.getFullYear() + 1, 0, 1);
      label = String(date.getFullYear());
      short = label;
    }
    const days = Math.min(daysBetween(date, next), totalDays - cursor);
    spans.push({ label, short, days });
    cursor += days;
  }
  return spans;
}

/** Tier 2 — unit cells. Day numbers / the day each week starts / months / quarters. */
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
      // The month stands on the tier above, so the day alone is enough here.
      units.push({ label: String(date.getDate()), days, startDay: cursor });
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

// A row is laid out as Linear lays out a project: its name on a line of its
// own, a quiet bar under it, and its milestones' names under the bar — so the
// row is tall and the bar is slim.
const EMPTY_LINKS: GanttLink[] = [];
const ROW_H = 88;
const BAR_H = 30;
const BAR_TOP = 32;           // px from the row's top to the bar
const ROW_TITLE_TOP = 8;      // px from the row's top to the name line
const NAME_MIN_W = 360;       // px a name may take, however short its bar
const ROW_GAP_END = 8;        // room under the last row
// Bars are a quiet grey; the fill says only how much is done.
const BAR_HUE = statusColor('todo');
const HEADER_TIER1_H = 20;
const HEADER_TIER2_H = 28;

// Continuous zoom multiplier applied on top of the preset px/day. The
// magnifier +/− steps through it; clamped so bars stay usable.
const ZOOM_MIN = 0.35;
const ZOOM_MAX = 4;
const ZOOM_STEP = 1.25;

export function GanttView({
  elements,
  onRefresh,
  onItemUpdate,
  onElementOpen,
  milestones = EMPTY_MILESTONES,
  milestoneProgressOf,
  defaultZoom = 'week',
  links = EMPTY_LINKS,
  onLinkCreate,
  onLinkRemove,
  onLinkKindChange,
  onAddMilestone,
  milestoneTargets,
}: GanttViewProps) {
  const todayKey = fmtDateOnly(new Date());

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
  const { t, locale } = useI18n();
  const persistDates = onItemUpdate;
  const [zoom, setZoom] = useState<ZoomLevel>(defaultZoom);
  const [zoomScale, setZoomScale] = useState(1);
  const [milestoneOpen, setMilestoneOpen] = useState(false);
  const [milestoneLabel, setMilestoneLabel] = useState('');
  const [milestoneDate, setMilestoneDate] = useState<string>(() => fmtDateOnly(new Date()));
  const [milestoneTarget, setMilestoneTarget] = useState('');
  // Milestones draw in the person's colour (Settings); a late one in red.
  const milestoneTone = useMilestoneColor();
  const [savingMilestone, setSavingMilestone] = useState(false);
  const [selectedElement, setSelectedElement] = useState<string | null>(null);
  // Set on a mouseup that moved the bar, so the click that follows the drag
  // does not also open the Object. Cleared on the next mousedown on a bar.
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
  const timelineRef = useRef<HTMLDivElement>(null);
  const bodyScrollRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const pxPerDay = PX_PER_DAY[zoom] * zoomScale;
  const zoomBy = (factor: number) =>
    setZoomScale((s) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, s * factor)));

  // The pane's width: the range reaches at least to its right edge, and the
  // scale it opens at is the one that fits the rows in it.
  const [paneWidth, setPaneWidth] = useState(0);
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setPaneWidth(el.clientWidth));
    observer.observe(el);
    setPaneWidth(el.clientWidth);
    return () => observer.disconnect();
  }, []);
  const dates = useMemo(() => rowDates(elements), [elements]);
  // Once, when the pane and the first dated rows are known: the finest scale
  // that shows every dated row. A scale the person picks afterwards stays.
  const fittedRef = useRef(false);
  useEffect(() => {
    if (fittedRef.current || paneWidth <= 0 || dates.length === 0) return;
    fittedRef.current = true;
    const first = Math.min(...dates.map((d) => d.getTime()));
    const last = Math.max(...dates.map((d) => d.getTime()));
    setZoom(fittingZoom(daysBetween(new Date(first), new Date(last)), paneWidth));
    setZoomScale(1);
  }, [paneWidth, dates]);

  const dateRange = useMemo(
    () => timelineRange(dates, new Date(), zoom, pxPerDay, paneWidth),
    [dates, zoom, pxPerDay, paneWidth],
  );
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

  // Each row's top, in order.
  const layout = useMemo(() => {
    const tops = new Map<string, number>();
    elements.forEach((el, i) => tops.set(el.id, i * ROW_H));
    return { tops, totalHeight: elements.length * ROW_H + ROW_GAP_END };
  }, [elements]);

  // Calculate position for an Object's bar (with drag offset applied)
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
    const routes = spreadMarks(separateLanes(drawn.map((r) => r.route), LINK_LANE), LINK_MARK_GAP);
    const byLink = new Map<GanttLink, { sx: number; sy: number; tx: number; ty: number; markX: number; markY: number; d: string; stroke: string }>();
    drawn.forEach((r, i) => {
      const route = routes[i];
      byLink.set(r.link, {
        sx: r.sx, sy: r.sy, tx: r.tx, ty: r.ty,
        markX: route.mark[0],
        markY: route.mark[1],
        d: roundedPath(route.points, LINK_RADIUS),
        // The key blue for an order kept, the key red for one the dates break.
        stroke: r.link.conflict ? 'var(--status-danger)' : 'var(--accent-default)',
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

  // Today is centred on opening and when the scale changes. New dates keep the
  // place being read: where the range now starts earlier or later, the scroll
  // moves by as many days, so the same dates stay on screen.
  const shownFrom = useRef<{ start: Date; pxPerDay: number } | null>(null);
  useLayoutEffect(() => {
    const was = shownFrom.current;
    shownFrom.current = { start: dateRange.start, pxPerDay };
    if (!was || was.pxPerDay !== pxPerDay) { scrollToToday(false); return; }
    const moved = daysBetween(dateRange.start, was.start) * pxPerDay;
    const body = bodyScrollRef.current;
    if (!moved || !body) return;
    body.scrollLeft += moved;
    if (timelineRef.current) timelineRef.current.scrollLeft = body.scrollLeft;
  }, [dateRange.start, pxPerDay, scrollToToday]);

  // Today's pill in the header's date row (the day zoom marks the day cell instead).
  const todayPill = (() => {
    if (zoom === 'day') return null;
    const left = daysBetween(dateRange.start, startOfDay(new Date())) * pxPerDay + pxPerDay / 2;
    if (left <= 0 || left >= timelineWidth) return null;
    const label = formatDate(new Date(), 'pill', locale);
    return { left, label, width: labelWidth(label, 10) + 4 };
  })();

  /** A row's mark: the Object's own icon. */
  const rowMark = (element: ElementWithDetails, size: number) => (
    <span className="flex shrink-0 text-muted-foreground">
      <ItemIcon icon={element.icon ?? null} color={element.color ?? null} size={size} fallback={<ObjectIcon size={size} />} />
    </span>
  );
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
          strip of their own at its right end, so the tabs above keep their
          width. */}
      <div className="sticky top-0 z-30 flex items-center gap-3 border-b border-border bg-card px-4 py-1.5">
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
            {/* The last row's name may run past the last day, so the body can scroll
                further than the days do; the header keeps the same room, or it
                would stop short and its dates stand off the bars. */}
            <div className="relative" style={{ width: timelineWidth + NAME_MIN_W }}>
              {todayPill && (
                // Today, named in the date row itself — where the line below points.
                <span className="absolute z-10 -translate-x-1/2 whitespace-nowrap rounded-md bg-[var(--accent-default)] px-1.5 text-[10px] font-semibold leading-[18px] text-white"
                  style={{ left: todayPill.left, top: HEADER_TIER1_H + (HEADER_TIER2_H - 18) / 2 }}>
                  {todayPill.label}
                </span>
              )}
              <div className="flex" style={{ height: HEADER_TIER1_H }}>
                {headerSpans.map((span, idx) => (
                  <div
                    key={idx}
                    className="flex-shrink-0 flex items-center border-l border-border/40 first:border-l-0 overflow-hidden"
                    style={{ width: span.days * pxPerDay }}
                  >
                    {/* A span too narrow for its name takes the short one, or none — never a cut-off word. */}
                    {(() => {
                      const w = span.days * pxPerDay - 16;
                      const text = labelWidth(span.label, 10) <= w ? span.label : labelWidth(span.short, 10) <= w ? span.short : null;
                      return text && (
                        <span className="sticky left-0 px-2 text-[10px] font-semibold text-muted-foreground whitespace-nowrap">
                          {text}
                        </span>
                      );
                    })()}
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
                      // A label today's pill would cover gives way to it.
                      <span className={`text-[11px] font-medium text-muted-foreground whitespace-nowrap px-1 truncate max-w-full ${
                        todayPill && Math.abs((unit.startDay + unit.days / 2) * pxPerDay - todayPill.left) < (labelWidth(unit.label, 11) + todayPill.width) / 2 + 4 ? 'invisible' : ''
                      }`}>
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

              {/* The Objects' rows */}
              {elements.map((element) => {
                  const top = layout.tops.get(element.id);
                  if (top === undefined) return null;

                  const barPos = getBarPosition(element);

                  // An undated Object only names itself: its dates are set on
                  // the Object, not swept onto the timeline.
                  if (!barPos) {
                    return (
                      <div key={element.id} data-row-id={element.id} className="pointer-events-none absolute z-[15]" style={{ left: 0, width: timelineWidth, top: top + ROW_TITLE_TOP }}>
                        <span className="sticky left-3 -mx-1 inline-flex max-w-[320px] items-center gap-1.5 rounded-md bg-card px-1 text-[13px] font-medium text-muted-foreground">
                          {rowMark(element, 14)}
                          <span className="truncate">{element.title}</span>
                          <span className="shrink-0 text-[11px] font-normal text-muted-foreground/70">{t('No dates')}</span>
                        </span>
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
                  // milestone on.
                  const startIdx = Math.round(barPos.left / pxPerDay);
                  const firstMilestone = milestones.filter((m) => m.object_id === element.id).map((m) => m.date).sort()[0];
                  const milestoneDay = firstMilestone ? parseDateOnly(firstMilestone, null) : null;
                  const warmth = warnsAboutTime(element.status)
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
                      // Finished work is not late, however old its date (an Object's bar
                      // carries its Elements' progress, never Done itself).
                      const overdue = !isDone && progress < 100 && !!dueParsed && dueParsed < startOfDay(new Date());
                      const pct = Math.round(isDone ? 100 : progress);
                      return (
                      // The name rides above its bar and stays in view while
                      // any of the bar is: the wrapper spans the bar, the
                      // name sticks to the pane's left edge inside it.
                      // It stands over the dependency lines and the today line,
                      // on the card's own ground, so a line passes behind it.
                      <div data-row-id={element.id} className="pointer-events-none absolute z-[15]" style={{ left: barPos.left, width: Math.max(barWidth, NAME_MIN_W), top: top + ROW_TITLE_TOP }}>
                        <span className="sticky left-3 -mx-1 inline-flex max-w-full items-center gap-1.5 rounded-md bg-card px-1">
                          {rowTitle(element, 'text-[13px] font-semibold text-foreground')}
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
                    {milestones.filter((m) => m.object_id === element.id).map((m) => {
                      const date = parseDateOnly(m.date, null);
                      if (!date) return null;
                      const left = daysBetween(dateRange.start, date) * pxPerDay + pxPerDay / 2;
                      if (left < 0 || left > timelineWidth) return null;
                      const barEnd = barPos.left + barWidth;
                      const barCenterY = barTopOf(top) + BAR_H / 2;
                      const progress = isDone ? 1 : milestoneProgressOf?.(m) ?? 0;
                      const pastDue = progress < 1 && date < startOfDay(new Date());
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
                            <ProgressDiamond progress={progress} late={pastDue} />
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
                      className={`absolute rounded-[8px] cursor-pointer group border bg-[var(--surface-strong)] transition-[border-color,box-shadow] overflow-hidden ${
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

/** A dependency drawn as an elbow with rounded corners: out of the source's
 *  end, down (or up) to the target's row, into its start. A target that
 *  starts before the source ends is reached by going round, between rows. */
/** How far a dependency line runs straight out of a bar, and back in. */
const LINK_OUT = 24;
/** The rounding at a dependency line's turns: a wide, soft bend, kept under half
 *  a row so the runs between stay straight. */
const LINK_RADIUS = 20;
/** How far apart two dependency lines run where they would share a vertical. */
const LINK_LANE = 8;
/** How far apart two dependency marks (14px circles) sit at the least. */
const LINK_MARK_GAP = 18;

/** What each kind of dependency says, in words. */
const DEPENDENCY_KIND_LABEL: Record<DependencyKind, string> = {
  fs: 'Finish to start',
  ss: 'Start to start',
  ff: 'Finish to finish',
  sf: 'Start to finish',
};


