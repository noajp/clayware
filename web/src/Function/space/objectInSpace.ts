/** Whether an Object is the open Space's: filed in one of the Domains given
 *  (the Space's, and those the viewer was invited to from outside), or
 *  naming the Space itself. */
export function objectInSpace(o: { domain_id?: string | null; activity_space_id?: string | null }, spaceId: string | null, domainIds: ReadonlySet<string>): boolean {
  if (o.domain_id && domainIds.has(o.domain_id)) return true;
  return !!o.activity_space_id && o.activity_space_id === spaceId;
}
