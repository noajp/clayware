// Who may change an Object, decided once — the same answer the database
// gives, given ahead of the write.
//
// objects UPDATE is `user_is_object_member(id)`. Someone who sees an Object
// without being on object_members gets a refused write (0 rows) that the UI
// used to swallow into console.error (ELE_STR-026). Pure, so the rule is
// testable and identical on every surface that draws an Object row.

/**
 * `memberships` is the set of Object ids the viewer belongs to, or undefined
 * while it is still loading. Unknown is treated as allowed: the write is
 * still guarded by RLS and rolled back on refusal, and a control that flips
 * from disabled to enabled a moment after mount reads as a flicker, not as
 * caution.
 */
export function canEditObject(memberships: ReadonlySet<string> | undefined, objectId: string): boolean {
  return memberships === undefined || memberships.has(objectId);
}

/**
 * A viewer reads everything in an Object and changes nothing there: someone
 * invited to look on, who reaches it no other way (its Space's members work in
 * it), or a viewer of the Domain it is in. Unknown (still loading) is not
 * view-only, by the same rule as above: RLS refuses the write either way.
 */
export function isViewOnly(
  object: { id: string; activity_space_id?: string | null; domain_id?: string | null },
  mine: { objectRoles?: ReadonlyMap<string, string>; domainRoles?: ReadonlyMap<string, string>; spaceRoles?: ReadonlyMap<string, string> },
): boolean {
  const role = mine.objectRoles?.get(object.id);
  if (role && role !== 'viewer') return false;
  const domainRole = object.domain_id ? mine.domainRoles?.get(object.domain_id) : undefined;
  if (domainRole) return domainRole === 'viewer';
  if (role !== 'viewer') return false;
  return !!object.domain_id || !mine.spaceRoles?.has(object.activity_space_id ?? '');
}
