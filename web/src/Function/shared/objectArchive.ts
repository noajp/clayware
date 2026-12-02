// Archived Objects — the rules every surface shares.
//
// An Object no longer in use is archived (objects.archived_at): its data
// stays, it opens by id (links, search, Element detail), and it leaves every
// list and picker. Lists that read `objects` directly go through
// `onlyActiveObjects`; the server RPCs (get_explorer_data, get_now_work,
// get_my_elements) filter on their own. Only whoever manages the Object may
// archive or restore it (alcon_internal.user_manages_object).

/** The column the database stamps when an Object is archived. */
const ARCHIVED_AT = 'archived_at';

export function isArchivedObject(object: { archived_at?: string | null } | null | undefined): boolean {
  return !!object?.archived_at;
}

/** Narrow a PostgREST `objects` read to the Objects still in use. */
export function onlyActiveObjects<Q extends { is(column: string, value: null): Q }>(query: Q): Q {
  return query.is(ARCHIVED_AT, null);
}

export interface ManagedObject {
  id: string;
  activity_space_id?: string | null;
  domain_id?: string | null;
  user_id?: string | null;
  lead_id?: string | null;
}

/** What the viewer is, read once. An undefined part is still loading. */
export interface MyStanding {
  userId: string;
  objectRoles?: ReadonlyMap<string, string>;
  domainRoles?: ReadonlyMap<string, string>;
  spaceRoles?: ReadonlyMap<string, string>;
  workerIds?: ReadonlySet<string>;
}

/**
 * Whether the viewer manages this Object (archives, restores, invites, changes
 * its members' roles) — the same answer as alcon_internal.user_manages_object:
 * its owners and admins, its Space's owners, and its lead and who made it while
 * they work in it; for one still in a Domain, that Domain's owners and admins.
 * What is still loading counts as allowed, like the other access rules: the
 * write is checked by the database either way.
 */
export function canManageObject(mine: MyStanding, object: ManagedObject): boolean {
  const manages = (role: string | undefined) => role === 'owner' || role === 'admin';
  if (object.domain_id) return mine.domainRoles === undefined || manages(mine.domainRoles.get(object.domain_id));
  const { objectRoles, spaceRoles, workerIds } = mine;
  if (!objectRoles || !spaceRoles || !workerIds) return true;
  const role = objectRoles.get(object.id);
  const spaceRole = object.activity_space_id ? spaceRoles.get(object.activity_space_id) : undefined;
  if (manages(role) || spaceRole === 'owner') return true;
  const worksInIt = !!spaceRole || (!!role && role !== 'viewer');
  return worksInIt && (object.user_id === mine.userId || (!!object.lead_id && workerIds.has(object.lead_id)));
}

/**
 * How many of a Portfolio's linked Objects are in use. The links
 * (strategy_objects) keep archived Objects; counts shown next to the list of
 * Objects count only the ones the list shows (`activeIds`).
 */
export function countActiveObjects(objectIds: readonly string[], activeIds: ReadonlySet<string>): number {
  let n = 0;
  for (const id of new Set(objectIds)) if (activeIds.has(id)) n++;
  return n;
}

/**
 * A realtime UPDATE that archives or restores an Object cannot be patched in
 * place: lists must drop or regain it, and its Elements leave or rejoin the
 * active reads (My Elements, Now). `caches` are every cached copy the client
 * holds — explorer lists, the Object opened by id, the Space's Archived list.
 * True when a cached copy disagrees with the new state, or when the row is
 * archived and no copy is cached: lists leave archived Objects out, so an
 * archive seen from elsewhere (Home, another Space) still has to refetch the
 * reads that hold its Elements.
 */
export function archiveStateChanged(
  caches: readonly { objects: readonly { id: string; archived_at?: string | null }[] }[],
  objectId: string,
  archivedAt: string | null | undefined,
): boolean {
  const archived = !!archivedAt;
  let found = false;
  for (const data of caches) {
    for (const o of data.objects) {
      if (o.id !== objectId) continue;
      if (isArchivedObject(o) !== archived) return true;
      found = true;
    }
  }
  return !found && archived;
}
