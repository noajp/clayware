// An Object's Elements, split into its sections (Asana's sections).
//
// The list's 'object' grouping keeps whatever partition the host hands it.
// Inside one Object that partition is the Object's sections: one band per
// section, in the section order. While an Object has sections every Element
// sits in one of them — an Element the list has not seen filed yet (just
// created, or its section just deleted) shows in the first, where the
// database puts it. Sections stay on screen when empty, so there is always a
// place to drop or add into. An Object with no sections is one unnamed band.

import type { ElementWithDetails } from '@/hooks/useSupabase';
import type { ListSection } from '@/Function/shared/listTable/shared';

const SECTION_BAND_PREFIX = 'section:';

export interface SectionLike {
  id: string;
  name: string;
  order_index: number;
}

export function partitionBySection(
  elements: readonly ElementWithDetails[],
  sections: readonly SectionLike[],
  sectionOf: Readonly<Record<string, string | null>>,
  labels: { untitled: string },
): ListSection[] {
  const ordered = [...sections].sort((a, b) => a.order_index - b.order_index);
  if (ordered.length === 0) {
    return [{ id: '__all__', name: '', objects: [], elements: [...elements], objectSectionId: null }];
  }
  const known = new Set(ordered.map((s) => s.id));
  const bySection = new Map<string, ElementWithDetails[]>(ordered.map((s) => [s.id, []]));
  for (const el of elements) {
    const sid = sectionOf[el.id];
    bySection.get(sid && known.has(sid) ? sid : ordered[0].id)!.push(el);
  }
  return ordered.map((s) => ({
    id: SECTION_BAND_PREFIX + s.id,
    name: s.name.trim() || labels.untitled,
    objects: [],
    elements: bySection.get(s.id) ?? [],
    objectSectionId: s.id,
    keepWhenEmpty: true,
  }));
}

/** The section ids in their new order after one is dragged onto another:
 *  it takes that one's place, and the ones between shift by one. Null when
 *  either is not in the list or they are the same. */
export function moveSection(orderedIds: readonly string[], id: string, ontoId: string): string[] | null {
  const from = orderedIds.indexOf(id);
  const to = orderedIds.indexOf(ontoId);
  if (from === -1 || to === -1 || from === to) return null;
  const next = [...orderedIds];
  next.splice(from, 1);
  next.splice(to, 0, id);
  return next;
}
