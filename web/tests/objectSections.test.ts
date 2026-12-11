import { describe, expect, it } from 'vitest';
import type { ElementWithDetails } from '@/hooks/useSupabase';
import { buildSections } from '@/Function/shared/listControls/group';
import { DEFAULT_STATE, type ListControlsState } from '@/Function/shared/listControls/types';
import {
  partitionBySection,
  moveSection,
} from '@/Function/shared/listControls/sectionPartition';
import { moveAcrossSections } from '@/Function/shared/listTable/rowReorder';

// An Object's sections (Asana's sections): which band each Element shows in,
// what survives the filter, and where a dropped row lands.

const LABELS = { untitled: 'Untitled section' };

function element(id: string, extra: Partial<ElementWithDetails> = {}): ElementWithDetails {
  return {
    id, title: id, status: 'todo', priority: null, type: null, labels: [],
    due_date: null, assignees: [], order_index: 0, ...extra,
  } as ElementWithDetails;
}

const ids = (els: ElementWithDetails[] | undefined) => (els ?? []).map((e) => e.id);

describe('partitionBySection', () => {
  it('is one unnamed list for an Object with no sections', () => {
    const bands = partitionBySection([element('a'), element('b')], [], {}, LABELS);
    expect(bands).toHaveLength(1);
    expect(bands[0]).toMatchObject({ name: '', objectSectionId: null });
    expect(ids(bands[0].elements)).toEqual(['a', 'b']);
  });

  it('files Elements under their sections in the sections’ order', () => {
    const sections = [
      { id: 's2', name: 'Later', order_index: 2 },
      { id: 's1', name: 'Now', order_index: 1 },
    ];
    const bands = partitionBySection([element('a'), element('b')], sections, { a: 's2', b: 's1' }, LABELS);
    expect(bands.map((b) => b.name)).toEqual(['Now', 'Later']);
    expect(bands.map((b) => ids(b.elements))).toEqual([['b'], ['a']]);
    expect(bands.map((b) => b.objectSectionId)).toEqual(['s1', 's2']);
  });

  it('shows an Element not yet seen in a section — or in one that is gone — in the first, as the database files it', () => {
    const sections = [{ id: 's1', name: 'セクション', order_index: 1 }, { id: 's2', name: 'Later', order_index: 2 }];
    const bands = partitionBySection([element('new'), element('orphan'), element('b')], sections, { orphan: 'gone', b: 's2' }, LABELS);
    expect(bands.map((b) => ids(b.elements))).toEqual([['new', 'orphan'], ['b']]);
  });

  it('keeps empty sections and names a blank one', () => {
    const bands = partitionBySection([element('a')], [
      { id: 's1', name: '  ', order_index: 1 },
      { id: 's2', name: 'Empty', order_index: 2 },
    ], { a: 's1' }, LABELS);
    expect(bands.map((b) => b.objectSectionId)).toEqual(['s1', 's2']);
    expect(bands[0].name).toBe('Untitled section');
    expect(bands[1]).toMatchObject({ keepWhenEmpty: true, elements: [] });
  });
});

describe('buildSections with section bands', () => {
  const bands = partitionBySection(
    [element('a', { status: 'done' }), element('b')],
    [{ id: 's1', name: 'Now', order_index: 1 }, { id: 's2', name: 'Later', order_index: 2 }],
    { a: 's1', b: 's2' },
    LABELS,
  );
  const controls = (patch: Partial<ListControlsState['filter']>): ListControlsState => ({
    ...DEFAULT_STATE,
    filter: { ...DEFAULT_STATE.filter, ...patch },
    display: { ...DEFAULT_STATE.display, groupBy: 'object' },
  });

  it('keeps a section the filter empties, so it stays a place to drop into', () => {
    const byStatus = buildSections([], bands, controls({ status: ['todo'] }), null);
    expect(byStatus.map((s) => [s.name, ids(s.elements)])).toEqual([['Now', []], ['Later', ['b']]]);
    const unfiltered = buildSections([], bands, controls({}), null);
    expect(unfiltered.map((s) => s.name)).toEqual(['Now', 'Later']);
    const narrowed = buildSections([], bands, controls({ query: 'b' }), null);
    expect(narrowed.map((s) => [s.name, ids(s.elements)])).toEqual([['Now', []], ['Later', ['b']]]);
  });
});

describe('moveSection', () => {
  it('puts a dragged section in the place of the one it lands on', () => {
    expect(moveSection(['a', 'b', 'c', 'd'], 'd', 'b')).toEqual(['a', 'd', 'b', 'c']);
    expect(moveSection(['a', 'b', 'c', 'd'], 'a', 'c')).toEqual(['b', 'c', 'a', 'd']);
    expect(moveSection(['a', 'b'], 'a', 'b')).toEqual(['b', 'a']);
  });
  it('does nothing for the same section or one not in the list', () => {
    expect(moveSection(['a', 'b'], 'a', 'a')).toBeNull();
    expect(moveSection(['a', 'b'], 'x', 'a')).toBeNull();
    expect(moveSection(['a', 'b'], 'a', 'x')).toBeNull();
  });
});

describe('moveAcrossSections', () => {
  const rows = (...xs: string[]) => xs.map((id) => ({ id }));
  const bands = [rows('a', 'b'), rows('c', 'd'), rows()];

  it('lands on the side of the hovered row the line was drawn on', () => {
    expect(moveAcrossSections(bands, 'a', 'd', 'before')).toEqual({ band: 1, orderedIds: ['c', 'a', 'd'] });
    expect(moveAcrossSections(bands, 'a', 'd', 'after')).toEqual({ band: 1, orderedIds: ['c', 'd', 'a'] });
  });

  it('puts a row dropped on a section header first, empty sections included', () => {
    expect(moveAcrossSections(bands, 'a', { band: 1 })).toEqual({ band: 1, orderedIds: ['a', 'c', 'd'] });
    expect(moveAcrossSections(bands, 'a', { band: 2 })).toEqual({ band: 2, orderedIds: ['a'] });
  });

  it('leaves a drop inside the row’s own section to the reorder', () => {
    expect(moveAcrossSections(bands, 'a', 'b')).toBeNull();
    expect(moveAcrossSections(bands, 'a', { band: 0 })).toBeNull();
    expect(moveAcrossSections(bands, 'zz', 'c')).toBeNull();
  });
});
