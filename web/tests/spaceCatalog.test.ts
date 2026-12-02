import { describe, expect, it } from 'vitest';
import {
  byDomainOrder, mergeTemplates, mergeThresholds, mergeTypes, settingsErrorMessage, writeEach, writeProblem,
} from '@/Function/settings/spaceCatalog';
import { buildSpaceLabels, mergeLabelColors, renameLabelColorTo } from '@/Function/settings/labelCatalog';
import type { ElementTemplate } from '@/types/database';

// Settings shows one list for the Space over rows that each hold their own.
// What wins where two disagree, and what is said when a write is refused in
// part, must not depend on the order rows happen to arrive in.

const row = (id: string, order_index: number | null, created_at: string | null = null) => ({ id, order_index, created_at });

describe('the order that settles a disagreement', () => {
  it('is order_index, then age, then id', () => {
    const rows = [
      row('d', 1), row('c', 0, '2026-11-14T00:00:00Z'), row('b', 0, '2026-11-13T00:00:00Z'),
      row('z', 0, '2026-11-13T00:00:00Z'), row('a', 2),
    ];
    const expected = ['b', 'z', 'c', 'd', 'a'];
    expect([...rows].sort(byDomainOrder).map((r) => r.id)).toEqual(expected);
    expect([...rows].reverse().sort(byDomainOrder).map((r) => r.id)).toEqual(expected);
  });
});

describe('types', () => {
  const store = (element_types: string[], element_type_icons: Record<string, string> = {}) =>
    ({ element_types, element_type_icons, object_types: [], object_type_icons: {} });

  it('lists a name once whatever its case, in the order first met, with the first icon', () => {
    expect(mergeTypes([store(['Bug', 'Task']), store(['task', 'Idea'], { task: '🧩' }), store(['Task'], { Task: '🔥' })], 'element')).toEqual([
      { name: 'Bug', icon: null }, { name: 'Task', icon: '🧩' }, { name: 'Idea', icon: null },
    ]);
  });

  it('ignores an icon kept for a type nothing lists', () => {
    expect(mergeTypes([store([], { Gone: '🔥' })], 'element')).toEqual([]);
  });
});

describe('labels', () => {
  it('takes each colour from the first that has one', () => {
    expect(mergeLabelColors([{ Bug: 'red' }, { Bug: 'teal', Idea: 'pink' }])).toEqual({ Bug: 'red', Idea: 'pink' });
  });

  it('counts an Element in two parts of the Space once, and says what a change reaches', () => {
    const shared = { id: 'e1', labels: ['Bug'] };
    const entries = buildSpaceLabels([
      { rows: [shared, { id: 'e2', labels: ['Bug', 'Mine'] }], colors: { Bug: 'red' }, writable: true },
      { rows: [shared, { id: 'e3', labels: ['Bug', 'Theirs'] }], colors: { Bug: 'teal' }, writable: false },
    ]);
    expect(entries.find((e) => e.name === 'Bug')).toEqual({ name: 'Bug', count: 3, colorKey: 'red', reachable: 2, editable: true, stays: true });
    expect(entries.find((e) => e.name === 'Mine')).toMatchObject({ editable: true, stays: false });
    expect(entries.find((e) => e.name === 'Theirs')).toMatchObject({ editable: false, reachable: 0 });
  });

  it('a renamed label keeps the colour the list showed, and a merge leaves the other its own', () => {
    expect(renameLabelColorTo({ Bug: 'teal' }, 'Bug', 'Defect', 'red')).toEqual({ Defect: 'red' });
    expect(renameLabelColorTo({ Bug: 'teal', Defect: 'pink' }, 'Bug', 'Defect', 'red')).toEqual({ Defect: 'pink' });
    expect(renameLabelColorTo({}, 'Bug', 'Defect', 'red')).toEqual({});
  });
});

describe('thresholds', () => {
  it('takes each from the first row that sets it', () => {
    expect(mergeThresholds([{ risk_thresholds: { idle_hours: 4 } }, { risk_thresholds: { idle_hours: 9, due_soon_days: 2 } }]))
      .toEqual({ idle_hours: 4, due_soon_days: 2 });
  });
});

describe('templates', () => {
  const tpl = (id: string, domain_id: string, over: Partial<ElementTemplate> = {}): ElementTemplate => ({
    id, domain_id, name: 'Bug report', type: null, status: null, priority: null, labels: ['a', 'b'],
    assignee_worker_ids: [], description: null, estimated_hours: null, order_index: 0, created_at: '', updated_at: '', ...over,
  });

  it('shows alike rows as one and keeps rows that differ apart', () => {
    const merged = mergeTemplates([tpl('2', 'B', { labels: ['b', 'a'] }), tpl('3', 'B', { type: 'Bug' }), tpl('1', 'A')], ['A', 'B']);
    expect(merged.map((m) => m.rows.map((r) => r.id))).toEqual([['1', '2'], ['3']]);
    expect(merged[0].template.id).toBe('1');
  });

  it('leaves out rows of another Space', () => {
    expect(mergeTemplates([tpl('1', 'elsewhere')], ['A'])).toEqual([]);
  });
});

describe('a write to every part', () => {
  it('runs to the end and says which landed', async () => {
    const result = await writeEach(['a', 'b', 'c'], async (id) => { if (id === 'b') throw Object.assign(new Error('x'), { code: '42501' }); });
    expect(result.saved).toEqual(['a', 'c']);
    expect(result.failed).toEqual(['b']);
    expect(writeProblem(result)).toBe('Saved in 2 of 3 parts of this Space. The rest were left as they were: You don’t have permission to change this.');
  });

  it('says nothing when all of it landed, and only the reason when none did', async () => {
    expect(writeProblem(await writeEach(['a'], async () => undefined))).toBeNull();
    expect(writeProblem(await writeEach(['a'], async () => { throw new Error('Network down'); }))).toBe('Network down');
  });

  it('never names the row a refusal was about', () => {
    expect(settingsErrorMessage({ code: 'P0002', message: 'Domain not found or not accessible' })).not.toContain('Domain');
    expect(settingsErrorMessage(new Error('You are not a member of this Domain.'))).not.toContain('Domain');
    expect(settingsErrorMessage(null)).toBe('Something went wrong while saving.');
  });
});
