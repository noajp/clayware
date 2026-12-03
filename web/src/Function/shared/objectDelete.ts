/** Where each Element goes when its home Object is deleted: the first other
 *  Object that lists it, grouped so each target is one write. An Element no
 *  other Object lists is not here; it goes with the Object. */
export function newHomes(otherLinks: readonly { element_id: string; object_id: string }[]): Map<string, string[]> {
  const placed = new Set<string>();
  const homes = new Map<string, string[]>();
  for (const { element_id, object_id } of otherLinks) {
    if (placed.has(element_id)) continue;
    placed.add(element_id);
    homes.set(object_id, [...(homes.get(object_id) ?? []), element_id]);
  }
  return homes;
}
