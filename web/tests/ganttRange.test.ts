import { describe, expect, it } from 'vitest';
import { dragRange, fittingZoom, linkRoute, PX_PER_DAY, spreadMarks, timelineRange } from '@/ActivitySpace/work/execution/object/timeline/ganttRange';

const d = (day: number) => new Date(2026, 10, day);
const ymd = (x: Date | null) => (x ? `${x.getMonth() + 1}/${x.getDate()}` : null);
const show = (r: { start: Date | null; end: Date | null }) => [ymd(r.start), ymd(r.end)];

describe('Gantt drag', () => {
  it('turns a due-only bar into a range by pulling its start edge', () => {
    expect(show(dragRange({ start: null, end: d(10) }, 'resize-start', -3))).toEqual(['11/7', '11/10']);
  });

  it('turns a start-only bar into a range by pulling its end edge', () => {
    expect(show(dragRange({ start: d(10), end: null }, 'resize-end', 4))).toEqual(['11/10', '11/14']);
  });

  it('never lets an edge pass the other', () => {
    expect(show(dragRange({ start: d(5), end: d(8) }, 'resize-start', 6))).toEqual(['11/8', '11/8']);
    expect(show(dragRange({ start: d(5), end: d(8) }, 'resize-end', -9))).toEqual(['11/5', '11/5']);
  });

  it('moves only the ends that are set', () => {
    expect(show(dragRange({ start: null, end: d(10) }, 'move', 2))).toEqual([null, '11/12']);
    expect(show(dragRange({ start: d(1), end: d(3) }, 'move', -1))).toEqual(['10/31', '11/2']);
  });
});

describe('Timeline range', () => {
  const ymdFull = (x: Date) => `${x.getFullYear()}/${x.getMonth() + 1}/${x.getDate()}`;
  // A month and a half of work around today (2026-12-11), as on a shop's opening plan.
  const dates = [new Date(2026, 10, 3), new Date(2026, 11, 12)];
  const today = new Date(2026, 11, 11);

  it('shows the rows and today, not two years ahead', () => {
    const r = timelineRange(dates, today, 'quarter', PX_PER_DAY.quarter, 0);
    expect(ymdFull(r.start)).toBe('2026/7/1');
    expect(ymdFull(r.end)).toBe('2027/4/1');
  });

  it('starts and ends on whole units', () => {
    const r = timelineRange(dates, today, 'week', PX_PER_DAY.week, 0);
    expect(r.start.getDay()).toBe(1);
    expect(r.end.getDay()).toBe(1);
    expect(r.start <= dates[0] && r.end > dates[1]).toBe(true);
  });

  it('reaches the pane\'s right edge when the rows are shorter', () => {
    const r = timelineRange(dates, today, 'week', 12, 1600);
    expect((r.end.getTime() - r.start.getTime()) / 86400000 * 12).toBeGreaterThanOrEqual(1600);
  });

  it('keeps today in range when the work is all ahead', () => {
    const r = timelineRange([new Date(2027, 5, 1)], today, 'month', PX_PER_DAY.month, 0);
    expect(r.start <= today).toBe(true);
  });

  it('opens at the finest scale that shows every row', () => {
    expect(fittingZoom(39, 1400)).toBe('week');
    expect(fittingZoom(100, 1400)).toBe('week');
    expect(fittingZoom(130, 1400)).toBe('month');
    expect(fittingZoom(250, 1400)).toBe('month');
    expect(fittingZoom(900, 1400)).toBe('quarter');
    expect(fittingZoom(5000, 1400)).toBe('quarter');
  });

  it('scrolls a narrow pane at a readable scale instead of shrinking the bars', () => {
    expect(fittingZoom(41, 375)).toBe('week');
    expect(fittingZoom(41, 0)).toBe('week');
    expect(fittingZoom(150, 375)).toBe('month');
  });
});

describe('Dependency marks', () => {
  it('never stacks two marks on one another', () => {
    const a = linkRoute(100, 40, 1, 200, 300, 1, 88, 22);
    const b = linkRoute(100, 40, 1, 200, 300, 1, 88, 22);
    const [ma, mb] = spreadMarks([a, b], 18).map((r) => r.mark);
    expect(Math.abs(ma[1] - mb[1])).toBeGreaterThanOrEqual(18);
    expect(ma[0]).toBe(mb[0]);
  });

  it('leaves a lone mark where it was', () => {
    const a = linkRoute(100, 40, 1, 200, 300, 1, 88, 22);
    expect(spreadMarks([a], 18)[0].mark).toEqual(a.mark);
  });
});
