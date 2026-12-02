import { displayIdOf } from '@/Function/shared/element/displayId';
import type { SearchResult } from '@/Function/shared/searchData';

// ⌘K finds Elements in the Space that is open: an Element is of its Object's
// Space. Rows come with the Object embedded; this keeps only the ones whose
// Object is the Space's. The viewer's own personal Elements (no Object, owned by
// them) belong to no Space and are found from every Space.

const ELEMENT_COLUMNS = 'id, title, description, object_id, owner_id, display_id';

/** The embed `globalSearch` selects with each Space-scoped Element row. */
export const ELEMENT_SEARCH_SELECT =
  `${ELEMENT_COLUMNS}, object:objects!elements_object_id_fkey!inner(activity_space_id)`;

/** The viewer's personal Elements: no Object, so nothing to embed. */
export const PERSONAL_ELEMENT_SEARCH_SELECT = ELEMENT_COLUMNS;

export interface ElementSearchRow {
  id: string;
  title: string;
  description: string | null;
  object_id: string | null;
  owner_id: string | null;
  display_id: string | null;
  object?: { activity_space_id: string | null } | null;
}

export function elementSearchResults(
  rows: readonly ElementSearchRow[],
  spaceId: string | null,
  userId: string | null,
): SearchResult[] {
  const out: SearchResult[] = [];
  const seen = new Set<string>();
  for (const r of rows) {
    if (seen.has(r.id)) continue;
    const personal = !r.object_id && !!userId && r.owner_id === userId;
    const inSpace = !!spaceId && !!r.object && r.object.activity_space_id === spaceId;
    if (!personal && !inSpace) continue;
    seen.add(r.id);
    out.push({
      kind: 'element',
      id: r.id,
      title: r.title,
      snippet: r.description,
      objectId: r.object_id,
      displayId: displayIdOf(r),
    });
  }
  return out;
}
