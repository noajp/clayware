import { describe, expect, it } from 'vitest';
import { portfolioOfObject } from '@/ActivitySpace/work/strategy/initiative/initiativeTree';
import { objectInSpace } from '@/Function/space/objectInSpace';
import { activityTree, litRow, objectRowKey, portfolioRowKey, rowsOf, visionRowKey } from '@/Frame/sidebar/activityTree';

const p = (id: string, over: Partial<{ vision_id: string | null; parentIds: string[]; objectIds: string[]; order_index: number }> = {}) =>
  ({ id, name: id, vision_id: 'v1', parentIds: [] as string[], objectIds: [] as string[], ...over });
const o = (id: string, over: Record<string, unknown> = {}) => ({ id, name: id, activity_space_id: 's1', ...over });
const V = [{ id: 'v1' }, { id: 'v2' }];

describe('which Objects the Space has', () => {
  const mine = new Set(['s1', 's2']);
  it('reads the Object’s own Space', () => {
    expect(objectInSpace(o('a'), 's1', mine)).toBe(true);
    expect(objectInSpace(o('a', { activity_space_id: 's2' }), 's1', mine)).toBe(false);
  });
  it('keeps one the viewer was invited to from a Space they are not a member of', () => {
    expect(objectInSpace(o('a', { activity_space_id: 's9' }), 's1', mine)).toBe(true);
    expect(objectInSpace(o('a', { activity_space_id: null }), 's1', mine)).toBe(true);
  });
  it('takes nothing for an invitation before the viewer’s Spaces are known', () => {
    expect(objectInSpace(o('a', { activity_space_id: 's9' }), 's1', null)).toBe(false);
    expect(objectInSpace(o('a'), 's1', null)).toBe(true);
  });
});

describe('the Activity tree', () => {
  it('nests Vision, Portfolio and Object, and leaves the rest apart', () => {
    const tree = activityTree(V, [p('a', { objectIds: ['x'] }), p('b', { parentIds: ['a'], objectIds: ['y'] }), p('c', { vision_id: 'v2' })], [o('x'), o('y'), o('z')]);
    expect(tree.visions.map((v) => v.portfolios.map((b) => b.portfolio.id))).toEqual([['a'], ['c']]);
    expect(tree.visions[0].portfolios[0].children[0].objects.map((x) => x.id)).toEqual(['y']);
    expect(tree.rest.map((x) => x.id)).toEqual(['z']);
  });
  it('shows an Object in every Portfolio that holds it, and not among the rest', () => {
    const tree = activityTree(V, [p('a', { objectIds: ['x'] }), p('b', { objectIds: ['x'] })], [o('x')]);
    expect(tree.visions[0].portfolios.map((b) => b.objects.length)).toEqual([1, 1]);
    expect(tree.rest).toEqual([]);
  });
  it('lists every Object when there is no Vision or Portfolio', () => {
    const tree = activityTree([], [], [o('b', { order_index: 2 }), o('a', { order_index: 1 }), o('c'), o('d')]);
    expect(tree.rest.map((x) => x.id)).toEqual(['a', 'b', 'c', 'd']);
  });
  it('keeps a Portfolio whose Vision is not visible, and survives a loop', () => {
    const tree = activityTree(V, [p('a', { vision_id: 'hidden', objectIds: ['x'] }), p('m', { parentIds: ['n'] }), p('n', { parentIds: ['m'] })], [o('x')]);
    expect(tree.loose.map((b) => b.portfolio.id)).toEqual(['a']);
    expect(tree.visions[0].portfolios.length).toBeGreaterThan(0);
    expect(tree.rest).toEqual([]);
  });
  it('shows a held Object whichever Space it is of, and lists alone only the Space’s own', () => {
    const tree = activityTree(V, [p('a', { objectIds: ['x'] })], [o('x', { activity_space_id: 's2' }), o('y', { activity_space_id: 's2' }), o('z')], (x) => x.activity_space_id === 's1');
    expect(tree.visions[0].portfolios[0].objects.map((x) => x.id)).toEqual(['x']);
    expect(tree.rest.map((x) => x.id)).toEqual(['z']);
  });
  it('ignores a linked Object the viewer cannot see', () => {
    expect(activityTree(V, [p('a', { objectIds: ['gone'] })], []).visions[0].portfolios[0].objects).toEqual([]);
  });
});

describe('the row that lights', () => {
  const tree = activityTree(V, [p('a', { objectIds: ['x'] }), p('b', { objectIds: ['x'] }), p('c', { parentIds: ['a'] })], [o('x'), o('z')]);
  it('names the open item and the rows above it', () => {
    expect(rowsOf(tree, { kind: 'vision', id: 'v2' })).toEqual([{ key: visionRowKey('v2'), path: [], portfolioId: null }]);
    expect(rowsOf(tree, { kind: 'vision', id: null })).toEqual([{ key: visionRowKey('v1'), path: [], portfolioId: null }]);
    expect(rowsOf(tree, { kind: 'portfolio', id: 'c' })).toEqual([{ key: portfolioRowKey('a/c'), path: [visionRowKey('v1'), portfolioRowKey('a')], portfolioId: 'c' }]);
    expect(rowsOf(tree, { kind: 'object', id: 'z', portfolioId: null })).toEqual([{ key: objectRowKey(null, 'z'), path: [], portfolioId: null }]);
    expect(rowsOf(tree, null)).toEqual([]);
  });
  it('is the one it was opened from, else one under that Portfolio, else the first', () => {
    const open = { kind: 'object', id: 'x', portfolioId: null } as const;
    const rows = rowsOf(tree, open);
    expect(rows.length).toBe(2);
    expect(litRow(rows, open, objectRowKey('b', 'x'))?.key).toBe(objectRowKey('b', 'x'));
    expect(litRow(rows, open, 'object:gone/x')?.key).toBe(objectRowKey('a', 'x'));
    expect(litRow(rows, { ...open, portfolioId: 'b' }, null)?.key).toBe(objectRowKey('b', 'x'));
    // The Portfolio it was opened from outranks a row picked before.
    expect(litRow(rows, { ...open, portfolioId: 'b' }, objectRowKey('a', 'x'))?.key).toBe(objectRowKey('b', 'x'));
    expect(litRow(rows, { ...open, portfolioId: 'gone' }, null)?.key).toBe(objectRowKey('a', 'x'));
    expect(litRow([], open, 'x')).toBeNull();
  });
});

describe('the Portfolio an Object is named under', () => {
  const list = [p('b', { objectIds: ['x'], order_index: 2 }), p('a', { objectIds: ['x'], order_index: 1 }), p('c')];
  it('is the one it was opened from, else the first that holds it', () => {
    expect(portfolioOfObject(list, 'x', 'b')?.id).toBe('b');
    expect(portfolioOfObject(list, 'x', 'c')?.id).toBe('a');
    expect(portfolioOfObject(list, 'x', null)?.id).toBe('a');
    expect(portfolioOfObject(list, 'z', 'a')).toBeNull();
  });
});
