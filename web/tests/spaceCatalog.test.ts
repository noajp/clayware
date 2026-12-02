import { describe, expect, it } from 'vitest';
import {
  EMPTY_SPACE_SETTINGS, byDomainOrder, isNotThereYet, mergeTemplates, mergeTypes, settingsErrorMessage, settingsOfDomains, spaceTypes, typeIconNames,
} from '@/Function/settings/spaceCatalog';
import type { ElementTemplate } from '@/types/database';

// The Space's settings, and the Domain rows that held them read as one while
// a database has no settings row. What wins where two disagree must not depend
// on the order rows arrive in, and is what the migration copied
// (supabase/tests/space_settings.after.sql).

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

describe('several Domains as the Space’s one', () => {
  const domain = (id: string, order_index: number | null, over: Partial<typeof EMPTY_SPACE_SETTINGS>) =>
    ({ ...EMPTY_SPACE_SETTINGS, id, order_index, created_at: null, ...over });
  const rows = [
    domain('late', 1, {
      element_types: ['Idea'], object_types: ['PROJECT', 'Area'], object_type_icons: { Project: 'Late', Area: 'Map' },
      label_colors: { Bug: 'teal', Late: 'grey' }, risk_thresholds: { due_soon_days: 1, stall_minutes: 30 },
    }),
    domain('first', 0, {
      element_types: ['bug', 'Task'], element_type_icons: { Bug: 'Bug', Gone: 'Star' }, object_types: ['Project'],
      label_colors: { Bug: 'red' }, risk_thresholds: { due_soon_days: 7 },
    }),
  ];
  it('takes each type, icon, colour and threshold from the first that has it', () => {
    const want = {
      element_types: ['bug', 'Task', 'Idea'], element_type_icons: { bug: 'Bug' },
      object_types: ['Project', 'Area'], object_type_icons: { Project: 'Late', Area: 'Map' },
      label_colors: { Bug: 'red', Late: 'grey' }, risk_thresholds: { due_soon_days: 7, stall_minutes: 30 },
    };
    expect(settingsOfDomains(rows)).toEqual(want);
    expect(settingsOfDomains([...rows].reverse())).toEqual(want);
    expect(settingsOfDomains([])).toEqual(EMPTY_SPACE_SETTINGS);
    expect(EMPTY_SPACE_SETTINGS.label_colors).toEqual({});
  });
});

describe('the Space’s types', () => {
  const settings = { ...EMPTY_SPACE_SETTINGS, element_types: ['Bug', 'Task'], element_type_icons: { bug: 'A', Task: 'B' } };
  it('carries each icon, whatever the case it is held under', () => {
    expect(spaceTypes(settings, 'element')).toEqual([{ name: 'Bug', icon: 'A' }, { name: 'Task', icon: 'B' }]);
    expect(typeIconNames(settings, 'element', 'BUG')).toEqual(['bug']);
  });
});

describe('templates', () => {
  const tpl = (id: string, domain_id: string, over: Partial<ElementTemplate> = {}): ElementTemplate => ({
    id, domain_id, name: 'Bug report', type: null, status: null, priority: null, labels: ['a', 'b'],
    assignee_worker_ids: [], description: null, estimated_hours: null, order_index: 0, created_at: '', updated_at: '', ...over,
  });

  it('shows alike rows as one and keeps rows that differ apart', () => {
    const merged = mergeTemplates([tpl('2', 'B', { labels: ['b', 'a'] }), tpl('3', 'B', { type: 'Bug' }), tpl('1', 'A')], ['A', 'B']);
    expect(merged.map((t) => t.id)).toEqual(['1', '3']);
  });

  it('leaves out rows of another Space', () => {
    expect(mergeTemplates([tpl('1', 'elsewhere')], ['A'])).toEqual([]);
  });
});

describe('what a failed write says', () => {
  it('never names the row a refusal was about', () => {
    expect(settingsErrorMessage({ code: '42501', message: 'Only an owner of this Space can change its settings' })).toBe('You don’t have permission to change this.');
    expect(settingsErrorMessage({ code: 'P0002', message: 'not found' })).toBe('You don’t have permission to change this.');
    expect(settingsErrorMessage(new Error('Network down'))).toBe('Network down');
    expect(settingsErrorMessage(null)).toBe('Something went wrong while saving.');
  });

  it('does not read a database that is not migrated yet as a refusal', () => {
    for (const code of ['42P01', '42703', 'PGRST202', 'PGRST204', 'PGRST205']) expect(isNotThereYet({ code })).toBe(true);
    expect(isNotThereYet({ code: '42501' })).toBe(false);
    expect(isNotThereYet(null)).toBe(false);
    expect(settingsErrorMessage({ code: 'PGRST202', message: 'Could not find the function' })).toBe('Something went wrong while saving.');
  });
});
