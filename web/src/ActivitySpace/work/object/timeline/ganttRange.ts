import { addDays, daysBetween, startOfDay } from '@/Function/shared/dateUtils';

export type ZoomLevel = 'day' | 'week' | 'month' | 'quarter';

/** One shared horizontal scale: pixels per day at each zoom. Headers, grid,
 *  bars, the today-line and drag math all derive from it. */
export const PX_PER_DAY: Record<ZoomLevel, number> = { day: 40, week: 12, month: 4.5, quarter: 2 };

/** Room kept before the first date and after the last, in days: about one
 *  header unit, so a bar never sits against the pane's edge. */
const RANGE_PAD: Record<ZoomLevel, number> = { day: 3, week: 7, month: 21, quarter: 45 };

/** The span shown when nothing is dated: a little before today, more after. */
const EMPTY_HORIZON: Record<ZoomLevel, { back: number; ahead: number }> = {
  day: { back: 7, ahead: 30 },
  week: { back: 14, ahead: 90 },
  month: { back: 30, ahead: 180 },
  quarter: { back: 90, ahead: 365 },
};

/** Pure. The first day of the header unit `date` falls in: the Monday of its
 *  week, the 1st of its month, the 1st of its quarter. */
function unitStart(date: Date, zoom: ZoomLevel): Date {
  const d = startOfDay(date);
  if (zoom === 'day') return d;
  if (zoom === 'week') return addDays(d, -((d.getDay() + 6) % 7));
  if (zoom === 'month') return new Date(d.getFullYear(), d.getMonth(), 1);
  return new Date(d.getFullYear(), Math.floor(d.getMonth() / 3) * 3, 1);
}

/** Pure. The first day after the header unit `date` falls in. */
function unitEnd(date: Date, zoom: ZoomLevel): Date {
  const start = unitStart(date, zoom);
  if (zoom === 'day') return addDays(start, 1);
  if (zoom === 'week') return addDays(start, 7);
  if (zoom === 'month') return new Date(start.getFullYear(), start.getMonth() + 1, 1);
  return new Date(start.getFullYear(), start.getMonth() + 3, 1);
}

/**
 * Pure. The days a timeline shows: from a little before the earliest of the
 * dates and today to a little after the latest, on whole header units (so no
 * cut-off "Q" at the left edge), and on to the pane's right edge when that is
 * all shorter than the pane. Nothing dated: a short span around today.
 */
export function timelineRange(dates: readonly Date[], today: Date, zoom: ZoomLevel, pxPerDay: number, paneWidth: number): { start: Date; end: Date } {
  const day = startOfDay(today);
  let first = day;
  let last = day;
  for (const d of dates) {
    if (d < first) first = d;
    if (d > last) last = d;
  }
  const pad = RANGE_PAD[zoom];
  const from = dates.length ? addDays(first, -pad) : addDays(day, -EMPTY_HORIZON[zoom].back);
  const to = dates.length ? addDays(last, pad) : addDays(day, EMPTY_HORIZON[zoom].ahead);
  const start = unitStart(from, zoom);
  let end = unitEnd(to, zoom);
  const fill = Math.ceil(paneWidth / pxPerDay);
  if (daysBetween(start, end) < fill) end = unitEnd(addDays(start, fill), zoom);
  return { start, end };
}

/** The narrowest pane a fit is measured against: a narrower one (a phone)
 *  scrolls sideways at a scale its bars stay readable at. */
const MIN_FIT_WIDTH = 960;

/**
 * Pure. The scale a timeline opens at: the finest of week, month and quarter
 * at which every dated row fits in the pane (`spanDays` from the first date to
 * the last), padded as `timelineRange` pads it. Quarter when none does.
 */
export function fittingZoom(spanDays: number, paneWidth: number): ZoomLevel {
  const room = Math.max(paneWidth, MIN_FIT_WIDTH);
  for (const zoom of ['week', 'month', 'quarter'] as const) {
    if ((spanDays + 1 + 2 * RANGE_PAD[zoom]) * PX_PER_DAY[zoom] <= room) return zoom;
  }
  return 'quarter';
}

// What a drag on a Gantt bar does to its dates. A bar may have only a due
// date or only a start (it is drawn one day long); pulling either edge of it
// still makes a range — the missing end is taken to be the same day as the
// one that is set. An edge never passes the other: the range stays at least
// one day.

export type GanttDrag = 'move' | 'resize-start' | 'resize-end';

export interface DayRange { start: Date | null; end: Date | null }

/** Pure. The dates after dragging `type` by `days`. Moving shifts only the
 *  ends that are set; resizing fills the missing end first. */
export function dragRange(range: DayRange, type: GanttDrag, days: number): DayRange {
  if (!range.start && !range.end) return range;
  if (type === 'move') {
    return {
      start: range.start ? addDays(range.start, days) : null,
      end: range.end ? addDays(range.end, days) : null,
    };
  }
  const start = range.start ?? range.end!;
  const end = range.end ?? range.start!;
  if (type === 'resize-start') {
    const moved = addDays(start, days);
    return { start: daysBetween(moved, end) < 0 ? end : moved, end };
  }
  const moved = addDays(end, days);
  return { start, end: daysBetween(start, moved) < 0 ? start : moved };
}

/** Which way a dependency line runs where it meets a bar: +1 rightward, -1 leftward. */
type Run = 1 | -1;

export interface LinkRoute {
  /** The corners of the line, from the first bar to the second. */
  points: [number, number][];
  /** Where its mark sits: on the run between the two bars' rows. */
  mark: [number, number];
}

/**
 * Pure. A dependency line's route between two bar ends, as straight runs and
 * turns. It leaves (sx, sy) running `exit` (rightward out of a bar's finish,
 * leftward out of its start) and arrives at (tx, ty) running `entry`
 * (rightward into a start, leftward into a finish), going `out` px straight at
 * each end. When the two runs can meet on one vertical it is that one; when
 * the ends face away from each other the line doubles back between the rows
 * (`rowH` apart).
 */
export function linkRoute(sx: number, sy: number, exit: Run, tx: number, ty: number, entry: Run, rowH: number, out: number): LinkRoute {
  const x1 = sx + exit * out;
  const x2 = tx - entry * out;
  if (exit !== entry) {
    // Out one side and in from the same side: the vertical stands outside both.
    const v = exit === 1 ? Math.max(x1, x2) : Math.min(x1, x2);
    return { points: [[sx, sy], [v, sy], [v, ty], [tx, ty]], mark: [v, (sy + ty) / 2] };
  }
  // The second bar lies ahead of the first (however closely): one vertical
  // halfway between them. Doubling back is only for a second bar that starts
  // behind the first one's end — a close pair otherwise steps sideways.
  if ((tx - sx) * exit >= 0) {
    const v = (sx + tx) / 2;
    return { points: [[sx, sy], [v, sy], [v, ty], [tx, ty]], mark: [v, (sy + ty) / 2] };
  }
  const midY = sy + Math.sign(ty - sy || 1) * rowH / 2;
  return {
    points: [[sx, sy], [x1, sy], [x1, midY], [x2, midY], [x2, ty], [tx, ty]],
    mark: [x2, (midY + ty) / 2],
  };
}

/**
 * Pure. Lines laid side by side instead of on top of each other: each
 * route's inner verticals (not the runs at the bars) that would sit within
 * `gap` px of another route's vertical over the same rows move to the nearest
 * free lane, `gap` apart — never past the corners either side, so a line
 * still turns the way it did. A mark on a moved vertical moves with it.
 */
export function separateLanes(routes: readonly LinkRoute[], gap: number): LinkRoute[] {
  const out: LinkRoute[] = routes.map((r) => ({
    points: r.points.map(([x, y]) => [x, y] as [number, number]),
    mark: [r.mark[0], r.mark[1]],
  }));
  const placed: { x: number; y1: number; y2: number; route: number }[] = [];
  const side = (v: number, edge: number) => Math.sign(v - edge);
  out.forEach((route, r) => {
    const pts = route.points;
    for (let i = 1; i + 2 < pts.length; i++) {
      const x = pts[i][0];
      if (pts[i + 1][0] !== x) continue;
      const y1 = Math.min(pts[i][1], pts[i + 1][1]);
      const y2 = Math.max(pts[i][1], pts[i + 1][1]);
      const before = pts[i - 1][0];
      const after = pts[i + 2][0];
      const keepsTurns = (c: number) => side(c, before) === side(x, before) && side(c, after) === side(x, after);
      const free = (c: number) => !placed.some((p) => p.route !== r && Math.abs(p.x - c) < gap
        && Math.min(y2, p.y2) - Math.max(y1, p.y1) > 1);
      let lane = x;
      for (let step = 0; step <= 8; step++) {
        const c = x + (step % 2 === 1 ? 1 : -1) * Math.ceil(step / 2) * gap;
        if (keepsTurns(c) && free(c)) { lane = c; break; }
      }
      if (lane !== x) {
        pts[i][0] = lane;
        pts[i + 1][0] = lane;
        if (route.mark[0] === x && route.mark[1] >= y1 && route.mark[1] <= y2) route.mark[0] = lane;
      }
      placed.push({ x: lane, y1, y2, route: r });
    }
  });
  return out;
}

/** Pure. A route drawn as an SVG path, its turns rounded by up to `radius`. */
export function roundedPath(points: readonly [number, number][], radius: number): string {
  let d = `M ${points[0][0]} ${points[0][1]}`;
  for (let i = 1; i < points.length - 1; i++) {
    const [px, py] = points[i - 1];
    const [cx, cy] = points[i];
    const [nx, ny] = points[i + 1];
    // A run between two turns is shared by both; the first and the last run turn once.
    const before = Math.hypot(cx - px, cy - py) / (i === 1 ? 1 : 2);
    const after = Math.hypot(nx - cx, ny - cy) / (i === points.length - 2 ? 1 : 2);
    const r = Math.min(radius, before, after);
    const ax = cx - Math.sign(cx - px) * r, ay = cy - Math.sign(cy - py) * r;
    const bx = cx + Math.sign(nx - cx) * r, by = cy + Math.sign(ny - cy) * r;
    d += ` L ${ax} ${ay} Q ${cx} ${cy} ${bx} ${by}`;
  }
  const [ex, ey] = points[points.length - 1];
  return `${d} L ${ex} ${ey}`;
}

/**
 * Pure. Each line's mark moved along its own vertical run until it sits at
 * least `gap` px from every mark placed before it, so two marks never stack
 * on one another. A mark stays inside its run, `gap / 2` from either end;
 * when its run has no free place it stays where it was.
 */
export function spreadMarks(routes: readonly LinkRoute[], gap: number): LinkRoute[] {
  const placed: [number, number][] = [];
  return routes.map((route) => {
    const [mx, my] = route.mark;
    const pts = route.points;
    let y1 = my;
    let y2 = my;
    for (let i = 0; i + 1 < pts.length; i++) {
      const [ax, ay] = pts[i];
      const [bx, by] = pts[i + 1];
      if (ax === mx && bx === mx && my >= Math.min(ay, by) && my <= Math.max(ay, by)) {
        y1 = Math.min(ay, by) + gap / 2;
        y2 = Math.max(ay, by) - gap / 2;
        break;
      }
    }
    const clear = (y: number) => placed.every(([px, py]) => Math.abs(px - mx) >= gap || Math.abs(py - y) >= gap);
    let y = my;
    for (let step = 0; step <= 16; step++) {
      const c = my + (step % 2 === 1 ? 1 : -1) * Math.ceil(step / 2) * (gap / 2);
      if ((step === 0 || (c >= y1 && c <= y2)) && clear(c)) { y = c; break; }
    }
    placed.push([mx, y]);
    return { points: route.points, mark: [mx, y] };
  });
}
