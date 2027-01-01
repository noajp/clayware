'use client';

import type { QueryClient } from '@tanstack/react-query';
import { archiveStateChanged } from '@/Function/shared/objectArchive';
import { isMoveIntoClosed, isMoveIntoDone } from '@/Function/shared/completion';
import {
  type ExplorerData,
  patchElementInExplorer,
  patchElementInList,
  insertElementIntoExplorer,
  removeElementFromExplorer,
  removeElementFromList,
  appendElementToList,
  upsertAssigneeInExplorer,
  upsertAssigneeInList,
  removeAssigneeFromExplorer,
  removeAssigneeFromList,
  patchWorkerInExplorer,
  patchWorkerInList,
  patchObjectInExplorer,
  linkAlreadyShown,
  elementStatusInExplorer,
} from '@/Function/sync/explorerPatch';
import type {
  Element,
  ElementAssignee,
  ElementAssigneeWithWorker,
  ElementComment,
  ElementReaction,
  ElementWithDetails,
  PortfolioComment,
  Worker,
} from '@/types/database';

// One ingress for every change the server confirms.
//
// Every row that changes in a workspace-shaped table arrives here once, on
// one websocket channel, and is applied to the normalised caches as a delta:
// an Element UPDATE patches that Element wherever it is cached, an assignment
// INSERT lands on its Element, a comment INSERT lands on its thread and bumps
// the rollup. Whoever wrote the row (this tab, another tab, a teammate, an
// agent, CI) takes the same path, so a surface is correct as long as it reads
// the cache — no per-surface subscription, no writer-side invalidation to
// forget. Where a delta changes membership rather than a row (multi-homing,
// edges, Property definitions) the affected keys are invalidated instead,
// still from this one place.
//
// Realtime delivers only rows the caller may see (RLS), and a DELETE carries
// only the primary key (REPLICA IDENTITY DEFAULT) — so removals search the
// caches for the id instead of trusting `old`.
//
// The changes arrive as pings on the user's own channel (userStream.ts),
// which reads the named rows and applies them here; tables no ping covers
// (Properties, reactions, edges, members, boards, Tables, Portfolio
// structure, intents, files) are read again when the page comes back to the
// front after a while, when the connection comes back, and after the Agent or an
// agent finishes work (resync.ts). applyWorkspaceDelta still knows every table.

// Every workspace table whose changes applyWorkspaceDelta knows how to apply.
export type WorkspaceTable =
  | 'elements' | 'element_assignees' | 'element_objects' | 'custom_column_values'
  | 'custom_columns' | 'custom_column_placements' | 'element_comments'
  | 'element_reactions' | 'element_edges' | 'element_activity' | 'objects' | 'workers'
  | 'worker_availability' | 'object_members' | 'activity_space_members'
  | 'portfolio_members' | 'membership_invitations' | 'boards' | 'board_placements'
  | 'widgets' | 'widget_documents' | 'tables' | 'table_columns' | 'table_rows'
  | 'table_cells' | 'portfolios' | 'portfolio_objects' | 'portfolio_children'
  | 'portfolio_comments' | 'phases' | 'intents' | 'intent_bindings' | 'intent_lineage'
  | 'intent_next_actions' | 'intent_escalations' | 'intent_alignments' | 'intent_audits'
  | 'intent_predictions' | 'intent_resources' | 'attachments' | 'folders' | 'org_units'
  | 'org_unit_members';

export type DeltaType = 'INSERT' | 'UPDATE' | 'DELETE';
export interface Delta {
  table: WorkspaceTable;
  type: DeltaType;
  new: Record<string, unknown>;
  old: Record<string, unknown>;
}
export interface DeltaContext {
  userId: string | null;
  /** Resolve a Worker not present in any cache (one request). */
  loadWorker?: (id: string) => Promise<Worker | null>;
}

interface MyElementsData { elements: ElementWithDetails[]; workers: Worker[] }

// ---------- debounced invalidation (leading edge: always fires within `ms`) ----------
const pendingInvalidations = new WeakMap<QueryClient, Map<string, ReturnType<typeof setTimeout>>>();
function invalidateSoon(qc: QueryClient, queryKey: readonly unknown[], ms = 150): void {
  const pending = pendingInvalidations.get(qc) ?? new Map<string, ReturnType<typeof setTimeout>>();
  pendingInvalidations.set(qc, pending);
  const k = JSON.stringify(queryKey);
  if (pending.has(k)) return;
  pending.set(k, setTimeout(() => {
    pending.delete(k);
    void qc.invalidateQueries({ queryKey: queryKey as unknown[] });
  }, ms));
}

// ---------- cache accessors ----------
function forEachExplorer(qc: QueryClient, fn: (data: ExplorerData) => ExplorerData): void {
  for (const [key, data] of qc.getQueriesData<ExplorerData>({ queryKey: ['explorer'] })) {
    if (!data) continue;
    const next = fn(data);
    if (next !== data) qc.setQueryData(key, next);
  }
}
function forEachMyElements(qc: QueryClient, fn: (list: ElementWithDetails[]) => ElementWithDetails[]): void {
  for (const [key, data] of qc.getQueriesData<MyElementsData>({ queryKey: ['my-elements'] })) {
    if (!data) continue;
    const next = fn(data.elements);
    if (next !== data.elements) qc.setQueryData(key, { ...data, elements: next });
  }
}
function forEachList<T>(
  qc: QueryClient,
  match: { queryKey: readonly unknown[]; predicate?: (key: readonly unknown[]) => boolean },
  fn: (list: T[]) => T[],
): void {
  for (const [key, data] of qc.getQueriesData<T[]>({
    queryKey: match.queryKey as unknown[],
    predicate: match.predicate ? (q) => match.predicate!(q.queryKey) : undefined,
  })) {
    if (!data) continue;
    const next = fn(data);
    if (next !== data) qc.setQueryData(key, next);
  }
}
function findWorkerInCaches(qc: QueryClient, workerId: string): Worker | null {
  for (const [, data] of qc.getQueriesData<Worker[]>({ queryKey: ['workers'] })) {
    const w = data?.find((x) => x.id === workerId);
    if (w) return w;
  }
  for (const [, data] of qc.getQueriesData<MyElementsData>({ queryKey: ['my-elements'] })) {
    const w = data?.workers.find((x) => x.id === workerId);
    if (w) return w;
  }
  for (const [, data] of qc.getQueriesData<ExplorerData>({ queryKey: ['explorer'] })) {
    if (!data) continue;
    for (const list of [data.rootElements, ...data.objects.map((o) => o.elements ?? [])]) {
      for (const el of list) {
        const a = el.assignees?.find((x) => x.worker_id === workerId && x.worker);
        if (a?.worker) return a.worker;
      }
    }
  }
  return null;
}
function myWorkerIds(qc: QueryClient): Set<string> {
  const ids = new Set<string>();
  for (const [, data] of qc.getQueriesData<MyElementsData>({ queryKey: ['my-elements'] })) {
    for (const w of data?.workers ?? []) ids.add(w.id);
  }
  return ids;
}
/** The Element's status as a cached tree holds it, before a delta patches it. */
function cachedStatus(qc: QueryClient, id: string): string | null | undefined {
  for (const [, data] of qc.getQueriesData<ExplorerData>({ queryKey: ['explorer'] })) {
    if (!data) continue;
    const status = elementStatusInExplorer(data, id);
    if (status !== undefined) return status;
  }
  return undefined;
}
const facetIs = (facet: string) => (key: readonly unknown[]) => key[0] === 'element' && key[2] === facet;

function enrich(row: Element): ElementWithDetails {
  return {
    ...row,
    assignees: [],
    objectIds: row.object_id ? [row.object_id] : [],
    isMultiHomed: false,
  } as ElementWithDetails;
}

// ---------- appliers ----------
export function applyWorkspaceDelta(qc: QueryClient, ctx: DeltaContext, d: Delta): void {
  const row = d.new as Record<string, unknown>;
  const id = (d.type === 'DELETE' ? d.old.id : row.id) as string | undefined;

  if (['elements', 'element_assignees', 'element_objects', 'objects',
    'workers', 'object_members', 'activity_space_members'].includes(d.table)) {
    invalidateSoon(qc, ['team-roster']);
  }
  // What the viewer may do where, and who is on an Object or a Portfolio. A
  // Portfolio's members are on its Objects and nested Portfolios, so moving
  // either in or out of it changes that too.
  if (['object_members', 'activity_space_members'].includes(d.table)) {
    for (const key of ['my-object-roles', 'my-space-roles', 'object-people']) invalidateSoon(qc, [key]);
  }
  if (['portfolio_members', 'portfolio_objects', 'portfolio_children'].includes(d.table)) {
    for (const key of ['my-object-roles', 'my-strategy-roles', 'portfolio-people']) invalidateSoon(qc, [key]);
    // A guest reads the Portfolios they are on.
    if (d.table === 'portfolio_members') invalidateSoon(qc, ['portfolios']);
  }
  // Someone's upload, new version or trash: every list of files and every
  // pinned file reads again (a version is a new row, so no row to patch).
  // A folder made, renamed or removed by anyone in the Space.
  if (d.table === 'folders') invalidateSoon(qc, ['folders']);
  if (d.table === 'org_units' || d.table === 'org_unit_members') invalidateSoon(qc, ['org-units']);
  if (d.table === 'attachments') {
    invalidateSoon(qc, ['attachments']);
    invalidateSoon(qc, ['attachments-of']);
    invalidateSoon(qc, ['attachment']);
  }
  // Who can be assigned follows memberships (list_assignable_workers).
  if (['object_members', 'activity_space_members', 'portfolio_members'].includes(d.table)) {
    invalidateSoon(qc, ['workers']);
  }
  if (['elements', 'element_assignees', 'element_objects'].includes(d.table)) {
    invalidateSoon(qc, ['worker-commitments']);
    invalidateSoon(qc, ['element-detail']);
    // The Elements the Agent's answers list: their Status, day and faces follow
    // a change made on any screen or by anyone.
    invalidateSoon(qc, ['listed-elements']);
  }

  if (['elements', 'element_assignees', 'element_objects', 'element_edges', 'objects',
    'workers', 'worker_availability', 'portfolios', 'portfolio_objects',
    'portfolio_children'].includes(d.table)) {
    invalidateSoon(qc, ['decisionLab']);
  }

  if (['elements', 'element_assignees', 'element_objects', 'element_comments',
    'objects', 'workers', 'worker_availability', 'portfolio_objects'].includes(d.table)) {
    invalidateSoon(qc, ['portfolioRisk']);
  }

  if (['elements', 'element_assignees', 'element_objects', 'element_edges', 'objects',
    'workers', 'activity_space_members', 'object_members'].includes(d.table)) {
    invalidateSoon(qc, ['nowWork']);
    invalidateSoon(qc, ['coordination-element']);
  }

  switch (d.table) {
    case 'elements': {
      if (!id) return;
      // A Sub-element is an Element: its parent's list of them reads anew.
      invalidateSoon(qc, ['element-children']);
      if (d.type === 'UPDATE') {
        const patch = row as unknown as Partial<Element>;
        const statusBefore = cachedStatus(qc, id);
        forEachExplorer(qc, (data) => patchElementInExplorer(data, id, patch));
        forEachMyElements(qc, (list) => patchElementInList(list, id, patch));
        // An upstream flipping to done is what unblocks a row, and the
        // upstream is often outside the visible set — the blocker maps
        // can't tell from their own rows. (A DELETE-less UPDATE payload
        // carries every column, so which one moved isn't knowable here.)
        invalidateSoon(qc, ['element-blockers'], 300);
        // element_activity is not followed live: the change it records is
        // this one, so the open rail and the done / closed windows look again.
        // An agent writes its audit row in a request of its own after the
        // update, so the rail looks once more a moment later.
        invalidateSoon(qc, ['elementActivity', id]);
        setTimeout(() => { void qc.invalidateQueries({ queryKey: ['elementActivity', id] }); }, 2_000);
        const status = (row as { status?: string }).status;
        const closed = (s: string | null | undefined) => s === 'done' || s === 'cancelled';
        if (status === 'done' && statusBefore !== 'done') invalidateSoon(qc, ['elementDoneTimes']);
        if (closed(status) && !closed(statusBefore)) invalidateSoon(qc, ['elementClosedTimes']);
        return;
      }
      if (d.type === 'INSERT') {
        // owner_id and object_id are independent: a personal Element may
        // also be homed in an Object, so both lists can want it.
        const el = enrich(row as unknown as Element);
        if (el.owner_id === ctx.userId) forEachMyElements(qc, (list) => appendElementToList(list, el));
        if (el.object_id) forEachExplorer(qc, (data) => insertElementIntoExplorer(data, el));
        else if (!el.owner_id) invalidateSoon(qc, ['explorer']); // under no Object: which cache it belongs to is the server's call
        return;
      }
      forEachExplorer(qc, (data) => removeElementFromExplorer(data, id));
      forEachMyElements(qc, (list) => removeElementFromList(list, id));
      qc.removeQueries({ queryKey: ['element', id] });
      return;
    }

    case 'element_activity': {
      // Append-only; a DELETE carries only its id. A new row — a status the
      // trigger recorded for an agent, a note another client left — asks the
      // one Element's rail to look again. The key is elementActivity.ts's.
      // A move into done also moves the KPI's "done in the last 14 days"
      // (elementActivity.ts's useDoneTimesSince); no other row does.
      const a = row as { element_id?: string; kind?: string; detail?: string };
      if (d.type === 'INSERT' && a.element_id) invalidateSoon(qc, ['elementActivity', a.element_id]);
      if (d.type === 'INSERT' && isMoveIntoDone(a)) invalidateSoon(qc, ['elementDoneTimes']);
      // A move into done or cancelled moves the lists' "Completed Elements"
      // window (useClosedTimesSince).
      if (d.type === 'INSERT' && isMoveIntoClosed(a)) invalidateSoon(qc, ['elementClosedTimes']);
      return;
    }

    case 'element_assignees': {
      if (!id) return;
      if (d.type === 'DELETE') {
        forEachExplorer(qc, (data) => removeAssigneeFromExplorer(data, id));
        forEachMyElements(qc, (list) => removeAssigneeFromList(list, id));
        // Losing my own assignment may drop the Element from My Elements.
        invalidateSoon(qc, ['my-elements']);
        return;
      }
      const a = row as unknown as ElementAssignee;
      const apply = (worker: Worker | null) => {
        const full: ElementAssigneeWithWorker = { ...a, worker: worker ?? undefined };
        forEachExplorer(qc, (data) => upsertAssigneeInExplorer(data, full));
        forEachMyElements(qc, (list) => upsertAssigneeInList(list, full));
      };
      const cached = findWorkerInCaches(qc, a.worker_id);
      if (cached || !ctx.loadWorker) apply(cached);
      else void ctx.loadWorker(a.worker_id).then(apply, () => apply(null));
      // Being assigned may add an Element to My Elements that isn't there yet.
      if (myWorkerIds(qc).has(a.worker_id)) invalidateSoon(qc, ['my-elements']);
      // The assignment is a line in the Element's history (element_activity
      // is not followed live).
      invalidateSoon(qc, ['elementActivity', a.element_id]);
      return;
    }

    case 'element_objects': {
      // Membership: which lists an Element appears in. Structural, so refetch
      // the tree; the Element's own facets that read homes go too. The link
      // the database makes for every new Element in an Object arrives right
      // after that Element, already patched in — that one needs no refetch.
      const linkElement = row.element_id as string | undefined;
      const linkObject = row.object_id as string | undefined;
      const explorerCaches = qc.getQueriesData<ExplorerData>({ queryKey: ['explorer'] }).flatMap(([, data]) => data ? [data] : []);
      if (!(d.type === 'INSERT' && linkElement && linkObject && linkAlreadyShown(explorerCaches, linkElement, linkObject))) {
        invalidateSoon(qc, ['explorer']);
      }
      const elementId = (row.element_id ?? d.old.element_id) as string | undefined;
      if (elementId) invalidateSoon(qc, ['element', elementId]);
      else invalidateSoon(qc, ['element']);
      return;
    }

    case 'custom_column_values': {
      invalidateSoon(qc, ['custom-columns']);
      const elementId = (row.element_id ?? d.old.element_id) as string | undefined;
      if (elementId) invalidateSoon(qc, ['element', elementId, 'custom-columns']);
      else void qc.invalidateQueries({ predicate: (q) => facetIs('custom-columns')(q.queryKey) });
      return;
    }
    case 'custom_columns':
    case 'custom_column_placements': {
      invalidateSoon(qc, ['custom-columns']);
      void qc.invalidateQueries({ predicate: (q) => facetIs('custom-columns')(q.queryKey) });
      return;
    }

    case 'element_comments': {
      if (!id) return;
      if (d.type === 'DELETE') {
        forEachList<ElementComment>(qc, { queryKey: ['element'], predicate: facetIs('comments') }, (list) =>
          list.some((c) => c.id === id) ? list.filter((c) => c.id !== id) : list,
        );
        // The row is gone with only its id; the rollup can't be decremented
        // without knowing whose it was.
        invalidateSoon(qc, ['element-activity']);
        return;
      }
      const c = row as unknown as ElementComment;
      forEachList<ElementComment>(qc, { queryKey: ['element', c.element_id, 'comments'] }, (list) => {
        const at = list.findIndex((x) => x.id === c.id);
        if (at === -1) return d.type === 'INSERT' ? [...list, c] : list;
        return list.map((x, i) => (i === at ? { ...x, ...c } : x));
      });
      if (d.type === 'INSERT') {
        // Rollup: one more comment, newest timestamp — a new entry object so
        // the memoised row for this Element (and only it) re-renders.
        for (const [key, data] of qc.getQueriesData<Record<string, { commentCount: number; lastCommentAt: string }>>({ queryKey: ['element-activity'] })) {
          if (!data) continue;
          const ids = String(key[1] ?? '').split('\n');
          if (!ids.includes(c.element_id)) continue;
          const prev = data[c.element_id];
          qc.setQueryData(key, {
            ...data,
            [c.element_id]: {
              commentCount: (prev?.commentCount ?? 0) + 1,
              lastCommentAt: prev && prev.lastCommentAt > c.created_at ? prev.lastCommentAt : c.created_at,
            },
          });
        }
      }
      return;
    }

    case 'element_reactions': {
      if (!id) return;
      if (d.type === 'DELETE') {
        forEachList<ElementReaction>(qc, { queryKey: ['element'], predicate: facetIs('reactions') }, (list) =>
          list.some((r) => r.id === id) ? list.filter((r) => r.id !== id) : list,
        );
        return;
      }
      const r = row as unknown as ElementReaction;
      if (!r.element_id) return; // comment reactions are read per thread, not cached here
      forEachList<ElementReaction>(qc, { queryKey: ['element', r.element_id, 'reactions'] }, (list) =>
        list.some((x) => x.id === r.id) ? list.map((x) => (x.id === r.id ? r : x)) : [...list, r],
      );
      return;
    }

    case 'element_edges': {
      const from = (row.from_element ?? d.old.from_element) as string | undefined;
      const to = (row.to_element ?? d.old.to_element) as string | undefined;
      if (from) invalidateSoon(qc, ['element', from, 'edges']); 
      if (to) invalidateSoon(qc, ['element', to, 'edges']);
      if (!from && !to) void qc.invalidateQueries({ predicate: (q) => facetIs('edges')(q.queryKey) });
      invalidateSoon(qc, ['element-blockers'], 300);
      invalidateSoon(qc, ['element-dependencies'], 300);
      return;
    }

    case 'objects': {
      invalidateSoon(qc, ['archived-objects']);
      if (d.type === 'UPDATE' && id) {
        // Archiving or restoring moves the Object out of (or back into) the
        // lists and its Elements out of the active reads: refetch, not patch.
        // The Archived list counts as a copy, so a restore by
        // someone else is seen although no explorer list holds the Object.
        const caches = [
          ...qc.getQueriesData<ExplorerData>({ queryKey: ['explorer'] }).flatMap(([, data]) => data ? [data] : []),
          ...qc.getQueriesData<{ id: string; archived_at?: string | null }[]>({ queryKey: ['archived-objects'] })
            .flatMap(([, list]) => list ? [{ objects: list }] : []),
        ];
        if (archiveStateChanged(caches, id, (row as { archived_at?: string | null }).archived_at)) {
          invalidateSoon(qc, ['explorer']);
          invalidateSoon(qc, ['action-targets']);
          invalidateSoon(qc, ['my-elements']);
          invalidateSoon(qc, ['nowWork']);
          return;
        }
        forEachExplorer(qc, (data) => patchObjectInExplorer(data, id, row as Record<string, unknown>));
        return;
      }
      // A DELETE reaches every subscriber with only its id, row-level
      // security or not; one that no cached list holds is someone else's.
      if (d.type === 'DELETE' && id && !qc.getQueriesData<ExplorerData>({ queryKey: ['explorer'] })
        .some(([, data]) => data?.objects.some((o) => o.id === id))) return;
      invalidateSoon(qc, ['explorer']);
      invalidateSoon(qc, ['action-targets']);
      return;
    }

    case 'workers': {
      if (d.type === 'UPDATE' && id) {
        const patch = row as unknown as Partial<Worker>;
        forEachExplorer(qc, (data) => patchWorkerInExplorer(data, id, patch));
        forEachMyElements(qc, (list) => patchWorkerInList(list, id, patch));
      }
      invalidateSoon(qc, ['workers']);
      return;
    }

    case 'worker_availability':
      invalidateSoon(qc, ['worker-availability']);
      return;

    case 'object_members':
    case 'activity_space_members':
    case 'portfolio_members':
      invalidateSoon(qc, ['my-space-ids']);
      invalidateSoon(qc, ['explorer']);
      return;

    // An invitation grants nothing until accepted, so only the invitation
    // lists move; accepting arrives as a membership row of its own.
    case 'membership_invitations':
      invalidateSoon(qc, ['membership-invitations']);
      return;

    case 'portfolios':
    case 'portfolio_objects':
    case 'portfolio_children':
      invalidateSoon(qc, ['portfolios']);
      return;

    case 'portfolio_comments': {
      if (!id) return;
      const portfolioId = row.portfolio_id as string | undefined;
      if (d.type === 'DELETE') {
        forEachList<PortfolioComment>(qc, { queryKey: ['strategy-comments'] }, (list) =>
          list.some((c) => c.id === id) ? list.filter((c) => c.id !== id) : list,
        );
        return;
      }
      if (!portfolioId) return;
      const c = row as unknown as PortfolioComment;
      forEachList<PortfolioComment>(qc, { queryKey: ['strategy-comments', portfolioId] }, (list) => {
        const at = list.findIndex((x) => x.id === c.id);
        if (at === -1) return d.type === 'INSERT' ? [...list, c] : list;
        return list.map((x, i) => (i === at ? { ...x, ...c } : x));
      });
      return;
    }

    case 'boards':
    case 'board_placements':
    case 'widgets':
      invalidateSoon(qc, ['widget-board']);
      return;

    case 'widget_documents':
      invalidateSoon(qc, ['widget-document']);
      return;

    case 'tables':
    case 'table_columns':
    case 'table_rows':
    case 'table_cells':
      invalidateSoon(qc, ['widget-table-data']);
      // The Table list shows each Table (name, folder, updated) and its row
      // count: Table changes and added / removed rows move it, a cell edit or
      // a column change does not.
      if (d.table === 'tables' || (d.table === 'table_rows' && d.type !== 'UPDATE')) invalidateSoon(qc, ['data-tables']);
      return;

    case 'phases':
      invalidateSoon(qc, ['phases']);
      return;

    case 'intents':
    case 'intent_bindings':
    case 'intent_lineage':
    case 'intent_next_actions':
    case 'intent_escalations':
    case 'intent_alignments':
    case 'intent_audits':
    case 'intent_predictions':
    case 'intent_resources':
      invalidateSoon(qc, ['strategy-intent-bundle']);
      invalidateSoon(qc, ['initiative-measures']);
      invalidateSoon(qc, ['intent-bindings']);
      return;
  }
}
