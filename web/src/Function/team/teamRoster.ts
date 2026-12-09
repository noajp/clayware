import type { ActivitySpaceMember, Element, Worker } from '@/types/database';

export type TeamElement = Pick<Element, 'id' | 'title' | 'display_id' | 'status' | 'due_date' | 'object_id' | 'start_date' | 'created_at' | 'updated_at'>;

export interface TeamRosterSource {
  workers: Worker[];
  spaceMembers: Pick<ActivitySpaceMember, 'user_id' | 'role'>[];
  /** People let in to part of the Space without being a member of it. */
  guests: { user_id: string }[];
  objects: { id: string; name?: string | null }[];
  elements: TeamElement[];
  assignees: { element_id: string; worker_id: string }[];
}

export interface TeamRosterEntry {
  worker: Worker;
  isMember: boolean;
  membership: string;
  /** Their seat in the Space ('owner' | 'member'); null for a guest or a
   *  Worker who is here through an Object or an assignment. */
  spaceRole: string | null;
  canManage: boolean;
  activeElements: TeamElement[];
  /** Every visible Element assigned to this Worker, open or not — the record
   * their assignment history and skill evidence are read from. */
  elements: TeamElement[];
}

/** Membership, an Object home, or an actual assignment gives a Worker a
 * place in this roster. Visibility alone never establishes Space membership. */
export function buildTeamRoster(source: TeamRosterSource, userId: string): TeamRosterEntry[] {
  const spaceMembers = new Map(source.spaceMembers.map((row) => [row.user_id, row.role]));
  const isSpaceOwner = spaceMembers.get(userId) === 'owner';
  const guests = new Set(source.guests.map((row) => row.user_id));
  const objects = new Set(source.objects.map((row) => row.id));
  const elements = new Map(source.elements.map((row) => [row.id, row]));
  const assignmentsByWorker = new Map<string, Set<string>>();
  for (const row of source.assignees) {
    if (!elements.has(row.element_id)) continue;
    const ids = assignmentsByWorker.get(row.worker_id) ?? new Set<string>();
    ids.add(row.element_id);
    assignmentsByWorker.set(row.worker_id, ids);
  }

  return [...new Map(source.workers.map((row) => [row.id, row])).values()].flatMap((worker): TeamRosterEntry[] => {
    const homeInScope = worker.object_id !== null && objects.has(worker.object_id);
    // An Object-scoped Worker identity belongs to its Object even when the
    // account behind it is a member of several Spaces.
    const accountInScope = worker.object_id === null || homeInScope;
    const spaceMember = accountInScope && worker.user_id !== null && spaceMembers.has(worker.user_id);
    const guest = accountInScope && worker.user_id !== null && guests.has(worker.user_id);
    const assignments = assignmentsByWorker.get(worker.id) ?? new Set<string>();
    if (!spaceMember && !guest && !homeInScope && assignments.size === 0) return [];
    const member = worker.type === 'human' && (spaceMember || guest);
    return [{
      worker,
      isMember: member,
      membership: spaceMember ? 'Space member' : guest ? 'Guest access' : homeInScope ? 'Object Worker' : 'Assigned Worker',
      spaceRole: spaceMember ? spaceMembers.get(worker.user_id!) ?? null : null,
      // An assignment from elsewhere is participation, not permission to
      // change that Worker's standing capacity across all of their work.
      canManage: worker.user_id === userId
        || (isSpaceOwner && (spaceMember || guest || homeInScope)),
      activeElements: [...assignments].map((id) => elements.get(id)!)
        .filter((element) => element.status !== 'done' && element.status !== 'cancelled')
        .sort((a, b) => (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999') || a.title.localeCompare(b.title)),
      elements: [...assignments].map((id) => elements.get(id)!),
    }];
  }).sort((a, b) => a.worker.name.localeCompare(b.worker.name) || a.worker.id.localeCompare(b.worker.id));
}

/** Blank restores the shared Worker-type default; zero means no standing
 * capacity and must never be mistaken for an empty input. */
export function parseCapacityDraft(value: string): number | null {
  const draft = value.trim();
  if (!draft) return null;
  const hours = Number(draft);
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(draft) || !Number.isFinite(hours) || hours < 0 || hours > 24) {
    throw new Error('Enter hours from 0 to 24, or leave blank to use the default.');
  }
  return hours;
}
