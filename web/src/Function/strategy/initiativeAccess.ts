// Who may change a Portfolio, decided once.
//
// The write rule on `strategies` (alcon_internal.user_can_edit_strategy):
// its creator, its members and up (strategy_members, through the Portfolios
// it is nested in too), the owners and admins of its Vision, and the owners
// of its Space. Who manages it (invites, roles, deleting) is narrower: its
// owners and admins, its Vision's, and its Space's owners. RLS enforces both,
// but the page has to know the same answer ahead of the write: a refused edit
// matched 0 rows, the optimistic UI kept the change, and the loss showed only
// on reload (ELE_STR-021). Pure, so the rule is testable and cannot drift
// between the title, the Object picker and the child links — and
// strategy_children's INSERT needs it true for the child as well as the parent.

const ROLE_RANK: Record<string, number> = { owner: 4, admin: 3, member: 2, viewer: 1 };

/** The rank of a member role; 0 for none. */
function roleRank(role: string | null | undefined): number {
  return (role && ROLE_RANK[role]) || 0;
}

/** One role per id: the strongest of those given for it. */
export function strongestRoles(pairs: Iterable<readonly [string, string]>): ReadonlyMap<string, string> {
  const out = new Map<string, string>();
  for (const [id, role] of pairs) if (roleRank(role) > roleRank(out.get(id))) out.set(id, role);
  return out;
}

export interface PortfolioReach {
  /** The viewer's role in the Portfolio, through it or a Portfolio it is in. */
  role?: string | null;
  /** The viewer's role in the Portfolio's Vision. */
  visionRole?: string | null;
}

/** Whether the viewer manages the Portfolio: invites to it, changes its
 *  members' roles, deletes it. */
export function managesInitiative(
  userId: string | null | undefined,
  ownsItsSpace = false,
  reach: PortfolioReach = {},
): boolean {
  return !!userId && (ownsItsSpace || roleRank(reach.role) >= ROLE_RANK.admin || roleRank(reach.visionRole) >= ROLE_RANK.admin);
}

/** True when the signed-in user is the Portfolio's creator, a member of it
 *  who works in it, or manages it. */
export function canEditInitiative(
  userId: string | null | undefined,
  createdBy: string | null | undefined,
  ownsItsSpace = false,
  reach: PortfolioReach = {},
): boolean {
  return !!userId && ((!!createdBy && userId === createdBy) || roleRank(reach.role) >= ROLE_RANK.member
    || managesInitiative(userId, ownsItsSpace, reach));
}

/** Whether a Portfolio belongs in the active Space's lists. Every Space the
 *  viewer belongs to reads its Portfolios, so those of the viewer's other
 *  Spaces stay there; one reached only through a shared Object (a Space the
 *  viewer is not in) or with no Space still shows, as before. */
export function showsInSpace(s: { activity_space_id: string | null }, activeSpaceId: string | null, mySpaceIds: readonly string[]): boolean {
  return !s.activity_space_id || s.activity_space_id === activeSpaceId || !mySpaceIds.includes(s.activity_space_id);
}
