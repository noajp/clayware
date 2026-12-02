// The statuses a Space defines for itself (work_statuses).
//
// An Element, an Object and a Portfolio each stand in one of the same seven
// stages — Backlog, To Do, In Progress, In Review, Done, Blocked, Cancelled —
// and that stage is what lists, boards and reports go by. Within a stage a
// Space can add statuses of its own, and give the stage's own status another
// name, icon or colour. Objects and Portfolios share one set (scope 'work');
// Elements have theirs (scope 'element'): the stages are the same, the
// statuses a Space adds under them are not.
//
// Pure: what the rows a Space saved mean, and what a stage looks like when
// it saved nothing.

export type StatusScope = 'work' | 'element';

/** How a stage's own status looks until the Space gives it another look.
 *  No stage has an icon of its own here (`icon` null, `color` null): each is
 *  drawn by its designed mark (ElementProgressMark), the same mark every
 *  list shows. */
interface StageLook { stage: string; label: string; icon: string | null; color: string | null }

/** The stages, in the order they are listed (STATUS_ORDER). */
const STAGES: readonly StageLook[] = [
  { stage: 'backlog', label: 'Backlog', icon: null, color: null },
  { stage: 'todo', label: 'To Do', icon: null, color: null },
  { stage: 'in_progress', label: 'In Progress', icon: null, color: null },
  { stage: 'review', label: 'In Review', icon: null, color: null },
  { stage: 'done', label: 'Done', icon: null, color: null },
  { stage: 'blocked', label: 'Blocked', icon: null, color: null },
  { stage: 'cancelled', label: 'Cancelled', icon: null, color: null },
];

/** Pure. The stage a saved stage name stands for: the earlier names of an
 *  Object's and a Portfolio's stages are read as the stage they became. */
export function stageOf(stage: string | null | undefined): string | null {
  if (!stage) return null;
  return ({ planned: 'todo', completed: 'done', canceled: 'cancelled' } as Record<string, string>)[stage] ?? stage;
}

/** A saved row of work_statuses, as far as its meaning goes. */
export interface StatusRow {
  id: string;
  scope: string;
  stage: string;
  builtin: boolean;
  name: string;
  icon: string | null;
  color: string | null;
  order_index: number;
}

/** A status as it is shown and picked. `id` is null for a stage's own
 *  status; `rowId` is the saved row behind it, if the Space saved one. */
export interface Status {
  id: string | null;
  rowId: string | null;
  stage: string;
  builtin: boolean;
  name: string;
  /** True when `name` is the stage's built-in English label, to be translated. */
  nameIsLabel: boolean;
  /** Null for an Element status the Space gave no icon: its stage's designed mark. */
  icon: string | null;
  color: string | null;
}

export interface StageStatuses { stage: string; label: string; statuses: Status[] }

/** Pure. Every stage of a scope with its statuses: its own first — as the
 *  Space re-dressed it, or as it comes — then the ones the Space added, in
 *  their order. Rows of another scope or of no known stage are left out. */
export function statusesByStage(scope: StatusScope, rows: readonly StatusRow[]): StageStatuses[] {
  return STAGES.map((look) => {
    const mine = rows.filter((r) => r.scope === scope && stageOf(r.stage) === look.stage);
    const own = mine.find((r) => r.builtin);
    const added = mine.filter((r) => !r.builtin).sort((a, b) => a.order_index - b.order_index || a.name.localeCompare(b.name));
    return {
      stage: look.stage,
      label: look.label,
      statuses: [
        {
          id: null, rowId: own?.id ?? null, stage: look.stage, builtin: true,
          name: own?.name ?? look.label, nameIsLabel: !own || own.name === look.label,
          icon: own?.icon ?? look.icon, color: own?.color ?? look.color,
        },
        ...added.map((r): Status => ({
          id: r.id, rowId: r.id, stage: r.stage, builtin: false, name: r.name, nameIsLabel: false,
          icon: r.icon ?? look.icon, color: r.color ?? look.color,
        })),
      ],
    };
  });
}

/** Pure. The status a row stands in: the one named by `statusId` when it is
 *  one of its stage's, else the stage's own. */
export function statusOf(scope: StatusScope, rows: readonly StatusRow[], stage: string | null | undefined, statusId: string | null | undefined): Status {
  const all = statusesByStage(scope, rows);
  const group = all.find((g) => g.stage === stageOf(stage)) ?? all[0];
  return group.statuses.find((s) => s.id !== null && s.id === statusId) ?? group.statuses[0];
}

/** Pure. Where a new status goes: after the last one the Space added to that stage. */
export function nextOrderIndex(rows: readonly StatusRow[], scope: StatusScope, stage: string): number {
  return rows.filter((r) => r.scope === scope && stageOf(r.stage) === stage && !r.builtin)
    .reduce((max, r) => Math.max(max, r.order_index), 0) + 1;
}

/** Pure. The status an Element stands in, from its stage (`status`) and the
 *  status within it (`status_id`). */
export function elementStatusOf(rows: readonly StatusRow[], element: { status?: string | null; status_id?: string | null }): Status {
  return statusOf('element', rows, element.status ?? 'todo', element.status_id);
}

/** Pure. What to write to move an Element to `status`: always its stage with
 *  it, so the database's rules on a stage change (history, notices, the
 *  reopened progress) run even when only the status within the stage moved. */
export function elementStatusWrite(status: Pick<Status, 'id' | 'stage'>): { status: string; status_id: string | null } {
  return { status: status.stage, status_id: status.id };
}
