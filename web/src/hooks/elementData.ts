'use client';

import type { DependencyBlocker } from '@/Function/shared/element/dependencyReadiness';
import { getQueryClient } from '@/lib/queryClient';
import { computeBlockers, upstreamIdsOf } from '@/Function/shared/element/dependencyReadiness';
import { applyOptimisticExplorerPatch, cachedElementStatus, invalidateElementDetail } from '@/Function/sync/explorerCache';
import { progressForStatus } from '@/Function/shared/statusProgress';
import {
  insertElementIntoExplorer,
  mapElementInExplorer,
  patchElementInExplorer,
  removeElementFromExplorer,
  reorderElementsInExplorer,
} from '@/Function/sync/explorerPatch';
import { selectIn } from '@/hooks/chunkedIn';
import { onlyActiveObjects } from '@/Function/shared/objectArchive';
import { throwOnFailedWrites } from './writeResults';
import { deleteElementAssignees, insertElementAssignee } from './elementAssigneeWrites';
import { noteElementClosed, refreshClosedTimes } from './elementActivity';
import { isClosingMove } from '@/Function/shared/completion';
import { matchListedTitle, titleCandidates } from '@/Function/shared/listedElements';
import { supabase } from '@/lib/supabase';
import { translate } from '@/Function/i18n/I18nProvider';
import { appDialog } from '@/Function/shared/appDialogStore';
import type {
  ApprovalState,
  Element,
  ElementApproval,
  ElementApprovalInsert,
  ElementAssignee,
  ElementAssigneeWithWorker,
  ElementEdgeWithElement,
  ElementWithDetails,
  Worker,
} from '@/types/database';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';

// ============================================
// Element CRUD
// ============================================

export async function createElement(element: {
  title: string;
  object_id?: string | null;  // null = personal: owner_id is then required
  owner_id?: string | null;   // set = personal Element (My Elements scope)
  /** Set = a Sub-element of that Element (pass the parent's object_id too). */
  parent_id?: string | null;
  description?: string | null;
  type?: string | null;        // One of the Space's Element types (TASK / Feature / Fix / …)
  labels?: string[];           // 自由文字列ラベル。省略時は空配列
  // status: omit for the column default, pass null to leave the Element
  // explicitly unset (an add row under "No status").
  status?: 'backlog' | 'todo' | 'in_progress' | 'review' | 'done' | 'blocked' | 'cancelled' | null;
  start_date?: string | null;
  start_time?: string | null;
  due_date?: string | null;
  due_time?: string | null;
  estimated_hours?: number | null;
  order_index?: number;
  /** What it asks someone to do (Function/shared/elementActionKinds). */
  action?: string | null;
}): Promise<Element> {
  // Get max order_index in the matching scope (same object_id, or null scope)
  let query = supabase
    .from('elements')
    .select('order_index')
    .order('order_index', { ascending: false })
    .limit(1);
  query = element.object_id
    ? query.eq('object_id', element.object_id)
    : query.is('object_id', null);
  const { data: existing } = await query;
  const maxOrder = existing?.[0]?.order_index ?? -1;

  const orderIndex = element.order_index ?? maxOrder + 1;
  const insertRow = {
    title: element.title,
    object_id: element.object_id ?? null,
    owner_id: element.owner_id ?? null,
    parent_id: element.parent_id ?? null,
    description: element.description || null,
    type: element.type ?? null,
    labels: element.labels ?? [],
    status: element.status ?? 'todo',
    start_date: element.start_date || null,
    start_time: element.start_time || null,
    due_date: element.due_date || null,
    due_time: element.due_time || null,
    estimated_hours: element.estimated_hours || null,
    order_index: orderIndex,
    action: element.action ?? null,
  };

  // Optimistic insert with a temp id — the new row shows up immediately
  // (Enter → it's in the list) instead of after the network round-trip.
  // Personal Elements (owner_id set) live in the "My Elements" hook, not the
  // explorer cache, so we only optimistically insert Object Elements.
  const isExplorerScoped = !element.owner_id;
  const tempId = `temp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  let rollback: (() => void) | null = null;
  if (isExplorerScoped) {
    const nowIso = new Date().toISOString();
    const tempEl = {
      ...insertRow,
      id: tempId,
      display_id: null, seq_number: null,
      color: null, actual_hours: null, progress: null, direction: null,
      is_approval: false, approval_state: null, note_id: null, phase_id: null,
      carried_over_count: 0,
      claimed_by: null, claim_expires_at: null, branch: null,
      created_at: nowIso, updated_at: nowIso,
      assignees: [],
      objectIds: element.object_id ? [element.object_id] : [],
      isMultiHomed: false,
    } as ElementWithDetails;
    rollback = applyOptimisticExplorerPatch(data => insertElementIntoExplorer(data, tempEl));
  }

  try {
    const { data, error } = await supabase
      .from('elements')
      .insert(insertRow)
      .select()
      .single();
    if (error) throw error;

    // The junction row for the primary Object. The database's
    // trg_element_primary_object already created it the moment the Element
    // landed (so a row written by SQL or an agent is never invisible); this
    // upsert is what carries the app's order_index onto it — a plain insert
    // would collide with the trigger's row and lose the position. Personal
    // Elements have no Object and skip it.
    if (element.object_id) {
      const { error: junctionErr } = await supabase.from('element_objects').upsert({
        element_id: data.id,
        object_id: element.object_id,
        order_index: orderIndex,
        is_primary: true,
      }, { onConflict: 'element_id,object_id' });
      if (junctionErr) console.error('Failed to place the Element in its Object:', junctionErr);
    }

    // Swap the temp row for the real one (real id + server-assigned fields).
    // The delta stream lands the same row by id, so whichever arrives first
    // wins and the other is a no-op; swapping now avoids any flash of the
    // temp id.
    if (isExplorerScoped) {
      const realEl = {
        ...data,
        assignees: [],
        objectIds: element.object_id ? [element.object_id] : [],
        isMultiHomed: false,
      } as ElementWithDetails;
      applyOptimisticExplorerPatch(d => insertElementIntoExplorer(removeElementFromExplorer(d, tempId), realEl));
    }

    return data;
  } catch (err) {
    rollback?.();
    throw err;
  }
}

export async function updateElement(
  id: string,
  updates: Partial<Omit<Element, 'id' | 'created_at'>>
): Promise<Element> {
  // Centralised status → progress normalisation. ElementProgressMark renders
  // anything with progress >= 100 as Done regardless of status, so a drag
  // from Done → Todo on the Board (which only sets `status`) used to leave
  // progress at 100 and keep showing the green check in the List. Mirror
  // StatusPicker.applyStatus so every surface — board drop, list inline
  // edit, status picker — behaves identically.
  //
  // Skipped when the caller passes an explicit `progress` (they're driving
  // both fields together — don't second-guess).
  const normalized: Partial<Omit<Element, 'id' | 'created_at'>> = { ...updates };
  if ('status' in updates && !('progress' in updates)) {
    // Done → 100, To Do / Backlog → not started, out of Done → 75; the rest
    // keep their value (the database applies the same rule).
    const progress = progressForStatus(cachedElementStatus(id), updates.status);
    if (progress !== undefined) normalized.progress = progress;
  }

  // Optimistic — patch the explorer cache before awaiting the network so the
  // UI reflects the change instantly (board drag-drop, inline rename, status
  // change, etc.). Rollback to the pre-patch snapshot on error.
  const optimisticPatch = { ...normalized, updated_at: new Date().toISOString() };
  // Every status edit — picker, board drop, bulk bar — lands here, so this
  // is where a close reaches the lists' "Completed Elements" window: stamped
  // with the optimistic patch (read the old status before it), read back
  // once written.
  const statusBefore = cachedElementStatus(id);
  const closing = 'status' in updates && isClosingMove(statusBefore, updates.status);
  const intoDone = 'status' in updates && updates.status === 'done' && statusBefore !== 'done';
  if (closing) noteElementClosed(id, optimisticPatch.updated_at);
  const rollback = applyOptimisticExplorerPatch(data =>
    patchElementInExplorer(data, id, optimisticPatch)
  );
  try {
    const { data, error } = await supabase
      .from('elements')
      .update({ ...normalized, updated_at: new Date().toISOString() })
      .eq('id', id)
      .select()
      .single();
    if (error) throw error;
    if (closing) refreshClosedTimes();
    // The echo of this write finds the cache already done (the optimistic
    // patch), so the "done lately" count is read again here.
    if (intoDone) void getQueryClient().invalidateQueries({ queryKey: ['elementDoneTimes'] });
    return data;
  } catch (err) {
    rollback();
    throw err;
  }
}

/** Many Elements given the same change in one write per hundred — a bulk
 *  edit from the selection bar — instead of one round trip each. The same
 *  status → progress rule as updateElement; the cache shows the change at
 *  once and is put back if a write fails. */
export async function updateElements(
  ids: readonly string[],
  updates: Partial<Omit<Element, 'id' | 'created_at'>>,
): Promise<void> {
  if (!ids.length) return;
  const normalized: Partial<Omit<Element, 'id' | 'created_at'>> = { ...updates };
  // One patch for all: those leaving Done are moved to 75 by the database
  // and show it when read back.
  if ('status' in updates && !('progress' in updates)) {
    const progress = progressForStatus(null, updates.status);
    if (progress !== undefined) normalized.progress = progress;
  }
  const patch = { ...normalized, updated_at: new Date().toISOString() };
  // Read before the optimistic patch: whether this closes something, which the
  // echo can no longer tell.
  const before = ids.map((id) => cachedElementStatus(id));
  const closesAny = 'status' in updates && before.some((s) => isClosingMove(s, updates.status));
  const doneAny = 'status' in updates && updates.status === 'done' && before.some((s) => s !== 'done');
  const rollback = applyOptimisticExplorerPatch(data => ids.reduce((d, id) => patchElementInExplorer(d, id, patch), data));
  try {
    const chunks: string[][] = [];
    for (let i = 0; i < ids.length; i += 100) chunks.push(ids.slice(i, i + 100));
    throwOnFailedWrites(await Promise.all(chunks.map(chunk =>
      supabase.from('elements').update(patch).in('id', chunk).select('id')
    )), 'updateElements');
    if (closesAny) void getQueryClient().invalidateQueries({ queryKey: ['elementClosedTimes'] });
    if (doneAny) void getQueryClient().invalidateQueries({ queryKey: ['elementDoneTimes'] });
  } catch (err) {
    rollback();
    throw err;
  }
}

/** Puts one field of many Elements back to what each had (a bulk edit's
 *  undo): one batched write per distinct earlier value. */
export async function restoreElementsField(
  field: 'status' | 'due_date',
  previous: ReadonlyMap<string, unknown>,
): Promise<void> {
  const byValue = new Map<string, { value: unknown; ids: string[] }>();
  for (const [id, value] of previous) {
    const key = JSON.stringify(value ?? null);
    const group = byValue.get(key) ?? { value: value ?? null, ids: [] };
    group.ids.push(id);
    byValue.set(key, group);
  }
  await Promise.all([...byValue.values()].map(({ value, ids }) =>
    updateElements(ids, { [field]: value } as Partial<Omit<Element, 'id' | 'created_at'>>)));
}

/**
 * Tell the person an edit to an Element did not land. updateElement has
 * already put the old value back, so without this the field would quietly
 * revert. A write the database refuses (RLS: 42501, or no row returned to
 * .single(): PGRST116) says so; anything else (offline, timeout) asks to try
 * again.
 */
export function isElementSaveRefused(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code;
  return code === '42501' || code === 'PGRST116';
}

export function noticeElementSaveFailed(error: unknown): void {
  console.error('Element change was not saved:', error);
  void appDialog.alert(translate(isElementSaveRefused(error)
    ? 'You cannot change this Element. It is outside your access.'
    : 'The change could not be saved. Try again.'));
}

export async function reorderElements(updates: { id: string; order_index: number }[]) {
  // Optimistic — apply the new order_index to every cached explorer query and
  // re-sort each object's elements (+ rootElements) so the drag lands
  // instantly instead of snapping back until the next refetch. The RPC sorts
  // by elements.order_index, so persisting these values keeps the order.
  const rollback = applyOptimisticExplorerPatch(data => reorderElementsInExplorer(data, updates));
  try {
    throwOnFailedWrites(await Promise.all(updates.map(u =>
      supabase.from('elements').update({ order_index: u.order_index }).eq('id', u.id).select('id')
    )), 'reorderElements');
  } catch (err) {
    rollback();
    throw err;
  }
}

export async function deleteElement(id: string): Promise<void> {
  // Optimistic — the row vanishes the instant you hit delete. Restore on error.
  const rollback = applyOptimisticExplorerPatch(data => removeElementFromExplorer(data, id));
  try {
    // One delete: the database keeps a snapshot of the Element and everything
    // under it (element_deletions) before it goes, so it can be restored.
    const { error } = await supabase
      .from('elements')
      .delete()
      .eq('id', id);
    if (error) throw error;
  } catch (err) {
    rollback();
    throw err;
  }
}

/** Deletes many Elements at once: the rows vanish together and the database
 *  gets one request per hundred instead of one per Element. */
export async function deleteElements(ids: readonly string[]): Promise<void> {
  if (!ids.length) return;
  const rollback = applyOptimisticExplorerPatch(data => ids.reduce((d, id) => removeElementFromExplorer(d, id), data));
  try {
    const chunks: string[][] = [];
    for (let i = 0; i < ids.length; i += 100) chunks.push(ids.slice(i, i + 100));
    const results = await Promise.all(chunks.map(chunk =>
      supabase.from('elements').delete().in('id', chunk)
    ));
    const failed = results.find(r => r.error);
    if (failed?.error) throw failed.error;
  } catch (err) {
    rollback();
    throw err;
  }
}

/**
 * One Element, hydrated the way the lists hydrate theirs, so it can be handed
 * straight to ElementDetailView.
 *
 * Every surface that opens a detail view so far reached it from a list that
 * had already loaded the row. The Inbox has only an id: a notification names
 * an Element that may sit in an Object the reader never opened. Returns null
 * when the row is gone or RLS hides it — a notification can outlive its
 * subject, and the caller has to say so rather than render an empty shell.
 */
// One read for an Element with who is on it and the Objects it lives in:
// the assignees with their Workers, the multi-home junction and the primary
// Object (named by its foreign key: elements reach objects both ways).
const ELEMENT_DETAILS_SELECT = '*, assignees:element_assignees(*, worker:workers(*)), '
  + 'homes:element_objects(object_id, object:objects(id, name)), '
  + 'primary_object:objects!elements_object_id_fkey(id, name)';

type ElementDetailsRow = Element & {
  assignees: (ElementAssignee & { worker: Worker | null })[] | null;
  homes: { object_id: string; object: { id: string; name: string } | null }[] | null;
  primary_object: { id: string; name: string } | null;
};

function toElementWithDetails(row: ElementDetailsRow): ElementWithDetails {
  const { assignees, homes, primary_object, ...element } = row;
  // Home Objects: the multi-home junction ∪ the primary FK. One RLS hides
  // keeps its id but has no name to show.
  const objectIds = Array.from(new Set([
    ...(element.object_id ? [element.object_id] : []),
    ...(homes ?? []).map(h => h.object_id),
  ]));
  const named = new Map<string, { id: string; name: string }>();
  if (primary_object) named.set(primary_object.id, primary_object);
  for (const h of homes ?? []) if (h.object) named.set(h.object.id, h.object);
  return {
    ...element,
    assignees: (assignees ?? []).map(a => ({ ...a, worker: a.worker ?? undefined })),
    objectIds,
    isMultiHomed: objectIds.length > 1,
    objects: objectIds.flatMap(id => named.get(id) ?? []),
  } as ElementWithDetails;
}

export async function fetchElementWithDetails(elementId: string): Promise<ElementWithDetails | null> {
  const { data, error } = await supabase.from('elements').select(ELEMENT_DETAILS_SELECT).eq('id', elementId).maybeSingle();
  if (error) throw error;
  return data ? toElementWithDetails(data as unknown as ElementDetailsRow) : null;
}

/** Several Elements with their details in one read (ones RLS hides or that
 *  are gone are simply missing). */
export async function fetchElementsWithDetails(elementIds: readonly string[]): Promise<ElementWithDetails[]> {
  const ids = [...new Set(elementIds)];
  if (ids.length === 0) return [];
  const { data, error } = await supabase.from('elements').select(ELEMENT_DETAILS_SELECT).in('id', ids);
  if (error) throw error;
  return ((data ?? []) as unknown as ElementDetailsRow[]).map(toElementWithDetails);
}

// ============================================
// Sub-elements — Elements with a parent
// ============================================

/** A new Sub-element of `parent`: an Element in the parent's Object (or the
 *  parent owner's own Elements when it has none). */
export async function createSubElement(parent: Pick<Element, 'id' | 'object_id' | 'owner_id'>, title: string): Promise<Element> {
  return createElement({ title, parent_id: parent.id, object_id: parent.object_id, owner_id: parent.object_id ? null : parent.owner_id });
}

/** A Sub-element as its row shows it: the Element and who is on it. */
export type SubElement = Element & { assignees: Pick<ElementAssignee, 'id' | 'worker_id' | 'role'>[] };

/** The Sub-elements of an Element, in their order. */
export function useSubElements(parentId: string | null) {
  return useQuery({
    queryKey: ['element-children', parentId],
    enabled: !!parentId,
    queryFn: async (): Promise<SubElement[]> => {
      const { data, error } = await supabase.from('elements').select('*, assignees:element_assignees(id, worker_id, role)').eq('parent_id', parentId!)
        .order('order_index', { ascending: true, nullsFirst: false }).order('seq_number', { ascending: true });
      if (error) throw error;
      return (data ?? []) as SubElement[];
    },
  });
}

/**
 * One Element by id, as the summary a reference to it needs: title,
 * status, display_id, its Object and its progress — the chat's created
 * cards read their row this way (a rename or a status change since
 * creation is what shows; the snapshot is only the fallback). `settled`
 * says the read has answered, so a caller can tell "still loading"
 * from "the row is gone" (null once settled: deleted, or RLS hides it).
 */
export function useElementById(elementId: string | null | undefined) {
  const query = useQuery({
    queryKey: ['element-by-id', elementId],
    enabled: !!elementId,
    queryFn: async (): Promise<Pick<Element, 'id' | 'title' | 'status' | 'display_id' | 'object_id' | 'progress'> | null> => {
      const { data, error } = await supabase.from('elements').select('id, title, status, display_id, object_id, progress').eq('id', elementId!).maybeSingle();
      if (error) throw error;
      return data as Pick<Element, 'id' | 'title' | 'status' | 'display_id' | 'object_id' | 'progress'> | null;
    },
  });
  return {
    element: query.data ?? null,
    settled: !elementId || query.isFetched,
  };
}

/**
 * The Elements an answer of the Agent's lists, read whole so the chat can change
 * their Status, due day and assignees in place. A row the answer names by id
 * is read by it; an older answer names only the title, and the row is the one
 * Element with that title (or "NUMBER title"), never a guess among several.
 * A row not found, or one RLS hides, is null and stays read-only.
 */
export function useListedElements(items: readonly { id?: string; title: string }[]) {
  const key = items.map((i) => i.id ?? `title:${i.title}`);
  const query = useQuery({
    queryKey: ['listed-elements', key],
    queryFn: () => loadListedElements(items),
    staleTime: 30_000,
  });
  return { rows: query.data ?? null, refresh: () => { void query.refetch(); } };
}

async function loadListedElements(items: readonly { id?: string; title: string }[]): Promise<(ElementWithDetails | null)[]> {
  const ids: (string | null)[] = items.map((i) => i.id ?? null);
  const unnamed = items.flatMap((i, k) => (i.id ? [] : [k]));
  if (unnamed.length > 0) {
    const titles = [...new Set(unnamed.flatMap((k) => titleCandidates(items[k].title)))];
    const { data, error } = await supabase.from('elements').select('id, title, display_id').in('title', titles).limit(500);
    if (error) throw error;
    const rows = (data ?? []) as { id: string; title: string; display_id: string | null }[];
    for (const k of unnamed) ids[k] = matchListedTitle(items[k].title, rows);
  }
  const unique = [...new Set(ids.filter((id): id is string => !!id))];
  const details = await Promise.all(unique.map((id) => fetchElementWithDetails(id).catch(() => null)));
  const byId = new Map(unique.map((id, k) => [id, details[k]]));
  return ids.map((id) => (id ? byId.get(id) ?? null : null));
}

/** Reads again an Element that useElementById holds (it was changed here). */
export function refreshElementById(elementId: string): void {
  void getQueryClient().invalidateQueries({ queryKey: ['element-by-id', elementId] });
}

// ============================================
// Element Assignee CRUD
// ============================================

export async function addElementAssignee(assignee: {
  element_id: string;
  worker_id: string;
  role?: 'assignee' | 'reviewer' | 'collaborator';
  /** Pass the picked Worker so the avatar chip can render instantly; without
   *  it the optimistic chip shows initials until the next refetch. */
  worker?: Worker;
}): Promise<ElementAssignee> {
  const tempId = `temp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const tempAssignee: ElementAssigneeWithWorker = {
    id: tempId,
    element_id: assignee.element_id,
    worker_id: assignee.worker_id,
    role: assignee.role || 'assignee',
    assigned_at: new Date().toISOString(),
    worker: assignee.worker,
  };
  // Optimistic — the assignee chip appears immediately on the element.
  const rollback = applyOptimisticExplorerPatch(data =>
    mapElementInExplorer(data, assignee.element_id, el => ({
      ...el,
      assignees: [...(el.assignees ?? []), tempAssignee],
    })),
  );
  try {
    const data = await insertElementAssignee(assignee);
    // Swap temp id → real id (keep the worker we already have).
    applyOptimisticExplorerPatch(d =>
      mapElementInExplorer(d, assignee.element_id, el => ({
        ...el,
        assignees: (el.assignees ?? []).map(a =>
          a.id === tempId ? { ...a, ...data } : a,
        ),
      })),
    );
    return data;
  } catch (err) {
    rollback();
    throw err;
  }
}

export async function removeElementAssignee(id: string): Promise<void> {
  // Optimistic — drop the chip wherever this assignee row appears. We only
  // have the assignee id, so scan every element's assignees for a match.
  const rollback = applyOptimisticExplorerPatch(data => {
    let any = false;
    const dropFrom = (el: ElementWithDetails): ElementWithDetails => {
      const list = el.assignees ?? [];
      const next = list.filter(a => a.id !== id);
      if (next.length === list.length) return el;
      any = true;
      return { ...el, assignees: next };
    };
    const objects = data.objects.map(obj => {
      const els = obj.elements ?? [];
      let hit = false;
      const nextEls = els.map(el => { const n = dropFrom(el); if (n !== el) hit = true; return n; });
      return hit ? { ...obj, elements: nextEls } : obj;
    });
    const rootElements = data.rootElements.map(dropFrom);
    return any ? { objects, rootElements } : data;
  });
  try {
    // RLS turns a refused delete into "no rows" (the Element is no longer
    // visible); say so rather than leave the chip gone until the next read.
    if (!(await deleteElementAssignees([id]))) throw new Error(translate('This assignee could not be removed.'));
  } catch (err) {
    rollback();
    throw err;
  }
}

// ============================================
// Element Edges (Dependencies)
// ============================================

export async function getElementEdges(elementId: string): Promise<{
  incoming: ElementEdgeWithElement[];
  outgoing: ElementEdgeWithElement[];
}> {
  // Outgoing (from this element) and incoming (to it) are independent
  // lookups — run them in parallel, then resolve the related rows once.
  const [
    { data: outgoingEdges, error: outError },
    { data: incomingEdges, error: inError },
  ] = await Promise.all([
    supabase.from('element_edges').select('*').eq('from_element', elementId),
    supabase.from('element_edges').select('*').eq('to_element', elementId),
  ]);
  if (outError) throw outError;
  if (inError) throw inError;

  // Get related element IDs
  const outgoingElementIds = (outgoingEdges || []).map(e => e.to_element);
  const incomingElementIds = (incomingEdges || []).map(e => e.from_element);
  const allRelatedIds = [...new Set([...outgoingElementIds, ...incomingElementIds])];

  // Fetch related elements
  const relatedElements = await selectIn(allRelatedIds, chunk =>
    supabase.from('elements').select('*').in('id', chunk),
  ) as Element[];

  // Build edges with element info
  const outgoing: ElementEdgeWithElement[] = (outgoingEdges || []).map(edge => ({
    ...edge,
    related_element: relatedElements.find(e => e.id === edge.to_element),
  }));

  const incoming: ElementEdgeWithElement[] = (incomingEdges || []).map(edge => ({
    ...edge,
    related_element: relatedElements.find(e => e.id === edge.from_element),
  }));

  return { incoming, outgoing };
}

/**
 * Unresolved `depends_on` upstreams for a whole set of Elements, in two
 * chunked passes regardless of set size: the incoming edges, then the
 * upstreams those edges point at. Elements that are ready get no entry.
 *
 * The judgment itself is `computeBlockers` — a pure rule shared with the row
 * marker and the Ready filter, so this function only fetches.
 *
 * Not exported — its only caller, useElementBlockers, lives in this file.
 */
async function fetchElementBlockers(
  elementIds: string[],
): Promise<Record<string, DependencyBlocker[]>> {
  if (elementIds.length === 0) return {};

  const edges = await selectIn(elementIds, chunk =>
    supabase
      .from('element_edges')
      .select('from_element, to_element, edge_type')
      .eq('edge_type', 'depends_on')
      .in('to_element', chunk),
  );

  const upstreamIds = upstreamIdsOf(elementIds, edges);
  if (upstreamIds.length === 0) return {};

  const upstreams = await selectIn(upstreamIds, chunk =>
    supabase.from('elements').select('id, title, display_id, status').in('id', chunk),
  );

  return shareBlockerEntries(computeBlockers(elementIds, edges, upstreams));
}

// Last known blocker list per Element, shared across every id-set key (same
// reason as lastActivityById): an unchanged blocker set keeps its array
// identity so a memoised row re-renders only when its own upstreams moved.
const lastBlockersById = new Map<string, DependencyBlocker[]>();
function shareBlockerEntries(
  next: Record<string, DependencyBlocker[]>,
): Record<string, DependencyBlocker[]> {
  const shared: Record<string, DependencyBlocker[]> = {};
  for (const [id, blockers] of Object.entries(next)) {
    const p = lastBlockersById.get(id);
    const same =
      p &&
      p.length === blockers.length &&
      p.every((b, i) => b.id === blockers[i].id && b.status === blockers[i].status);
    const entry = same ? p : blockers;
    lastBlockersById.set(id, entry);
    shared[id] = entry;
  }
  return shared;
}

/**
 * Dependency blockers for a whole visible list in ONE pair of queries.
 * Entries whose blocker set didn't change keep their previous array
 * reference (shareBlockerEntries), so a memoised row re-renders only when
 * its own upstreams moved.
 */
const ELEMENT_BLOCKERS_QUERY_PREFIX = ['element-blockers'] as const;
const EMPTY_BLOCKERS: Record<string, DependencyBlocker[]> = {};

/**
 * Unresolved `depends_on` upstreams for every visible Element, keyed by
 * Element id; ready Elements have no entry. Read through the query cache;
 * an entry keeps its array identity across id-set keys when its blocker set
 * didn't change (shareBlockerEntries), so a memoised row re-renders only
 * when its own upstreams moved. Kept current by Function/sync/deltaStream
 * (edges drawn or cut, any Element update).
 */
export function useElementBlockers(elementIds: string[]) {
  // Callers rebuild the ids array every render (flatMap over sections) —
  // depend on the sorted membership, not the array identity.
  const idsKey = useMemo(() => [...elementIds].sort().join('\n'), [elementIds]);
  const query = useQuery({
    queryKey: [...ELEMENT_BLOCKERS_QUERY_PREFIX, idsKey],
    queryFn: () => fetchElementBlockers(idsKey.split('\n')),
    enabled: !!idsKey,
    placeholderData: keepPreviousData,
    // One entry per visible id set — don't let abandoned sets linger.
    gcTime: 5 * 60_000,
  });
  return query.data ?? EMPTY_BLOCKERS;
}

// ============================================
// Multi-homing: Element Objects CRUD
// ============================================

export async function addElementToObject(elementId: string, objectId: string, isPrimary = false) {
  // A primary row moves elements.object_id with it (DB trigger
  // element_objects_follow_primary); the old primary stays a secondary home.
  const { data, error } = await supabase
    .from('element_objects')
    .insert({ element_id: elementId, object_id: objectId, is_primary: isPrimary })
    .select()
    .single();
  if (error) throw error;
  invalidateElementDetail(elementId);
  return data;
}

/** Takes an Element out of one Object. Its primary home cannot just be
 *  deleted — the Element would point at an Object that no longer holds it,
 *  or, as its only home, be left with none — so the Element first moves to
 *  another home (the elements trigger then drops the old primary row), and
 *  an Element's only home is refused (as the database does). */
export async function removeElementFromObject(elementId: string, objectId: string) {
  const [{ data: element, error: elementError }, { data: links, error: linksError }] = await Promise.all([
    supabase.from('elements').select('object_id, owner_id').eq('id', elementId).maybeSingle(),
    supabase.from('element_objects').select('object_id, created_at').eq('element_id', elementId).order('created_at', { ascending: true }),
  ]);
  if (elementError) throw elementError;
  if (linksError) throw linksError;
  if (element?.object_id === objectId) {
    const next = (links ?? []).find((l) => l.object_id !== objectId)?.object_id;
    if (!next) throw new Error(translate('An Element needs at least one Object. Move it before taking it out of this one.'));
    const { data: moved, error } = await supabase.from('elements').update({ object_id: next }).eq('id', elementId).select('id');
    if (error) throw error;
    if (!moved?.length) throw new Error(translate('You cannot change where this Element lives.'));
  } else {
    if (element && !element.object_id && !element.owner_id && !(links ?? []).some((l) => l.object_id !== objectId)) {
      throw new Error(translate('An Element needs at least one Object. Move it before taking it out of this one.'));
    }
    const { data: gone, error } = await supabase.from('element_objects').delete()
      .eq('element_id', elementId).eq('object_id', objectId).select('id');
    if (error) throw error;
    if (!gone?.length) throw new Error(translate('You cannot change where this Element lives.'));
  }
  invalidateElementDetail(elementId);
}

// ============================================
// Approvals
// ============================================
export async function fetchElementApprovals(elementId: string): Promise<ElementApproval[]> {
  const { data, error } = await supabase
    .from('element_approvals')
    .select('*')
    .eq('element_id', elementId)
    .order('decided_at', { ascending: false });
  if (error) throw error;
  return (data || []) as ElementApproval[];
}

export async function decideApproval(input: ElementApprovalInsert): Promise<ElementApproval> {
  const { data, error } = await supabase
    .from('element_approvals')
    .insert(input)
    .select('*')
    .single();
  if (error) throw error;
  return data as ElementApproval;
}

export async function setElementIsApproval(elementId: string, isApproval: boolean): Promise<void> {
  const updates: Partial<{ is_approval: boolean; approval_state: ApprovalState | null }> = {
    is_approval: isApproval,
  };
  if (isApproval) updates.approval_state = 'pending';
  else updates.approval_state = null;
  const { error } = await supabase.from('elements').update(updates).eq('id', elementId);
  if (error) throw error;
}

// ============================================
// Deleted Elements
// ============================================
export interface ElementDeletion { id: string; element_id: string; object_id: string | null; title: string; display_id: string | null; deleted_by_name: string | null; deleted_at: string }

/** Elements deleted from an Object, or — with `mine` — everything the caller deleted or owned, newest first. */
export async function fetchElementDeletions(scope: { objectId: string } | { mine: string }, limit = 100): Promise<ElementDeletion[]> {
  let query = supabase.from('element_deletions').select('id, element_id, object_id, title, display_id, deleted_by_name, deleted_at').order('deleted_at', { ascending: false }).limit(limit);
  query = 'objectId' in scope ? query.eq('object_id', scope.objectId) : query.or(`deleted_by.eq.${scope.mine},owner_id.eq.${scope.mine}`);
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as ElementDeletion[];
}

/** Put a deleted Element back where it was, with its history. */
export async function restoreElement(deletionId: string): Promise<string> {
  const { data, error } = await supabase.rpc('restore_element', { p_deletion: deletionId });
  if (error) throw new Error(error.message);
  return data as string;
}

/** Check which element_deletions ids still exist (live read for the Undo card, G2). */
export async function fetchExistingDeletionIds(deletionIds: readonly string[]): Promise<Set<string>> {
  const unique = [...new Set(deletionIds.filter(Boolean))];
  if (!unique.length) return new Set();
  const { data, error } = await supabase
    .from('element_deletions')
    .select('id')
    .in('id', unique);
  if (error) throw error;
  return new Set(((data ?? []) as { id: string }[]).map((r) => r.id));
}

// Where an Element can move / multi-home to: the Objects of its Object's
// Space, or — for a personal Element — those of the active Space. Keyed by
// the primary Object (not the Element) so every Element in an Object shares
// one list, and kept short-lived — a whole Objects list per visited Element
// is not worth persisting.
export async function fetchElementMoveTargets(primaryId: string | null, spaceId: string | null = null): Promise<{ id: string; name: string }[]> {
  let of = spaceId;
  if (primaryId) {
    const { data: primaryObj } = await supabase.from('objects').select('activity_space_id').eq('id', primaryId).maybeSingle();
    of = primaryObj?.activity_space_id ?? spaceId;
  }
  if (!of) return [];
  // Archived Objects are not move / multi-home targets.
  const { data: objs } = await onlyActiveObjects(supabase.from('objects').select('id, name'))
    .eq('activity_space_id', of)
    .order('order_index');
  return (objs ?? []).map((o) => ({ id: o.id, name: o.name }));
}

// Current memberships (primary + multi-homed) from the junction, falling
// back to the primary FK if the junction has no rows yet.
export async function fetchElementObjectIds(elementId: string, primaryId: string | null): Promise<string[]> {
  const { data: mem } = await supabase
    .from('element_objects')
    .select('object_id')
    .eq('element_id', elementId);
  const ids = (mem ?? []).map((m) => m.object_id as string);
  return ids.length > 0 ? ids : primaryId ? [primaryId] : [];
}

/** What the viewer may do with an approval Element: decide it, and manage its reviewers. */
export async function fetchApprovalRights(elementId: string): Promise<{ decide: boolean; manage: boolean }> {
  const [decide, manage] = await Promise.all([
    supabase.rpc('user_can_decide_approval', { p_element: elementId }),
    supabase.rpc('user_can_manage_approval', { p_element: elementId }),
  ]);
  return { decide: decide.data === true, manage: manage.data === true };
}
