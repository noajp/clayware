/** Whether an Object is shown in the open Space: its own, or one the viewer
 *  was invited to from outside — of a Space they are not a member of. Until
 *  their Spaces are known (null), only its own. */
export function objectInSpace(
  o: { activity_space_id?: string | null }, spaceId: string | null, mySpaceIds: ReadonlySet<string> | null,
): boolean {
  if (o.activity_space_id) return o.activity_space_id === spaceId || (!!mySpaceIds && !mySpaceIds.has(o.activity_space_id));
  return !!mySpaceIds;
}
