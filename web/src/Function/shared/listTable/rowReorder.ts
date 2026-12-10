import { arrayMove } from '@dnd-kit/sortable';

/** The new order_index of every row in the first section that holds both the
 *  dragged row and the row it was dropped on, numbered from 1 in the
 *  DISPLAYED order — so the saved order matches where the user dropped, not
 *  the raw fetch order. Null when no single section holds both (a drop across
 *  sections is not a reorder). */
export function reorderWithinSections<T extends { id: string }>(
  sections: readonly (readonly T[])[],
  activeId: string,
  overId: string,
): { id: string; order_index: number }[] | null {
  for (const rows of sections) {
    const from = rows.findIndex((x) => x.id === activeId);
    const to = rows.findIndex((x) => x.id === overId);
    if (from === -1 || to === -1) continue;
    return arrayMove([...rows], from, to).map((x, i) => ({ id: x.id, order_index: i + 1 }));
  }
  return null;
}

/** A row dropped into a band other than its own: which band (by index) it
 *  lands in, and that band's rows top to bottom with the dropped one in
 *  place. `over` is a row id, or `{ band }` for a drop on a band's header —
 *  that puts the row first. `edge` says which side of the hovered row the
 *  drop line was drawn on. Null when the drop stays in the row's own band
 *  (a reorder, not a move) or the target is unknown. */
export function moveAcrossSections<T extends { id: string }>(
  sections: readonly (readonly T[])[],
  activeId: string,
  over: string | { band: number },
  edge: 'before' | 'after' = 'after',
): { band: number; orderedIds: string[] } | null {
  const from = sections.findIndex((rows) => rows.some((x) => x.id === activeId));
  if (from === -1) return null;
  if (typeof over !== 'string') {
    if (over.band === from || over.band < 0 || over.band >= sections.length) return null;
    return { band: over.band, orderedIds: [activeId, ...sections[over.band].map((x) => x.id)] };
  }
  const band = sections.findIndex((rows) => rows.some((x) => x.id === over));
  if (band === -1 || band === from) return null;
  const ids = sections[band].map((x) => x.id).filter((id) => id !== activeId);
  const at = ids.indexOf(over);
  ids.splice(edge === 'before' ? at : at + 1, 0, activeId);
  return { band, orderedIds: ids };
}
