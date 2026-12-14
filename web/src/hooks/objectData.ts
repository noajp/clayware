'use client';

import { suggestObjectPrefix } from '@/Function/shared/objectPrefix';
import { newHomes } from '@/Function/shared/objectDelete';
import { applyOptimisticExplorerPatch, hideObjectFromLists } from '@/Function/sync/explorerCache';
import { reorderObjectsInExplorer } from '@/Function/sync/explorerPatch';
import { translate } from '@/Function/i18n/I18nProvider';
import { throwOnFailedWrites } from './writeResults';
import { supabase } from '@/lib/supabase';
import { getActiveSpaceId } from '@/Function/space/activeSpaceStore';
import { getQueryClient } from '@/lib/queryClient';
import { appDialog } from '@/Function/shared/appDialogStore';
import type { ClaywareObject, ObjectTab, ObjectTabInsert } from '@/types/database';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';

const DELETE_REFUSED = 'Only an owner or admin can delete this Object.';
const CREATE_REFUSED = 'You can’t create an Object here.';

// ============================================
// Object CRUD
// ============================================

/**
 * ASCII prefix for a new Object, unique among the Space's.
 *
 * Returns null when the sibling prefixes can't be read, so the caller omits
 * prefix and the DB trigger keeps its say.
 */
async function suggestPrefix(name: string, spaceId: string): Promise<string | null> {
  const { data, error } = await supabase.from('objects').select('prefix').eq('activity_space_id', spaceId);
  if (error) return null;
  return suggestObjectPrefix(name, data.map((r) => r.prefix).filter((p): p is string => Boolean(p)));
}

/** Makes an Object in a Space: the open one unless another is named. */
export async function createObject(obj: {
  name: string;
  color?: string | null;
  description?: string | null;
  order_index?: number;
  activity_space_id?: string | null;
  type?: string | null;
  lead_id?: string | null;
  due_date?: string | null;
}): Promise<ClaywareObject> {
  const spaceId = obj.activity_space_id ?? getActiveSpaceId();
  if (!spaceId) throw new Error(translate(CREATE_REFUSED));

  // The DB trigger that backfills prefix mangles CJK names ("TF-MED — 医療"
  // → "T—医" → el_T—医-001), so compute an ASCII prefix client-side — the
  // trigger keeps an explicitly provided one. If the sibling prefixes can't
  // be read the suggestion would be unvalidated, which is worse than a
  // mangled one, so leave prefix off and let the trigger decide.
  const [{ data: existing }, prefix] = await Promise.all([
    supabase
      .from('objects')
      .select('order_index')
      .eq('activity_space_id', spaceId)
      .order('order_index', { ascending: false, nullsFirst: false })
      .limit(1),
    suggestPrefix(obj.name, spaceId),
  ]);
  // Last in the Space.
  const maxOrder = existing?.[0]?.order_index ?? -1;

  // Insert without RETURNING, then read the row back by an id chosen here:
  // the AFTER INSERT trigger that enrols the creator as owner runs after the
  // RETURNING check. The creator (objects.user_id) and the owner row are
  // written by the database (objects_stamp_creator / objects_enrol_creator).
  const id = crypto.randomUUID();
  const { error: insertError } = await supabase
    .from('objects')
    .insert({
      id,
      name: obj.name,
      color: obj.color || null,
      description: obj.description || null,
      order_index: obj.order_index ?? maxOrder + 1,
      activity_space_id: spaceId,
      ...(obj.type !== undefined ? { type: obj.type } : {}),
      ...(obj.lead_id !== undefined ? { lead_id: obj.lead_id } : {}),
      ...(obj.due_date !== undefined ? { due_date: obj.due_date } : {}),
      ...(prefix ? { prefix } : {}),
    });
  // Objects are created only in a Space the caller is a member of.
  if (insertError?.code === '42501') throw new Error(translate(CREATE_REFUSED));
  if (insertError) throw insertError;

  const { data, error } = await supabase.from('objects').select().eq('id', id).single();
  if (error) throw error;
  return data;
}

export async function updateObject(
  id: string,
  updates: Partial<Omit<ClaywareObject, 'id' | 'created_at'>>
): Promise<ClaywareObject> {
  const { data, error } = await supabase
    .from('objects')
    .update({ ...updates, updated_at: new Date().toISOString() })
    .eq('id', id)
    .select()
    .single();

  if (error) throw error;
  return data;
}

/** Sets an Object's Lead or due date from its board card, then has every
 *  list that shows the Object read it again. */
export async function setObjectFromCard(id: string, updates: { lead_id?: string | null; due_date?: string | null }): Promise<void> {
  await updateObject(id, updates);
  void getQueryClient().invalidateQueries({ queryKey: ['explorer'] });
}

export function noticeObjectSaveFailed(error: unknown): void {
  console.error('Object change was not saved:', error);
  void appDialog.alert(translate('The change could not be saved. Try again.'));
}

// Manual prefix rename (RenamePrefixDialog.tsx) — routed through a
// SECURITY DEFINER RPC, not a plain updateObject(), because the check and
// the write have to happen inside one transaction under the same
// pg_advisory_xact_lock the auto-generate trigger already uses
// (20260903000000_object_prefix_advisory_lock.sql): a client-side
// SELECT-then-UPDATE can't close the race between two people renaming
// different Objects to the same prefix, or see a collision with an Object
// the caller cannot see. See the RPC's own migration
// (20260905010000_object_prefix_rename_rpc.sql) for the full rationale.
export async function renameObjectPrefix(objectId: string, newPrefix: string): Promise<ClaywareObject> {
  const { data, error } = await supabase.rpc('rename_object_prefix', {
    p_object_id: objectId,
    p_new_prefix: newPrefix,
  });
  if (error) throw error;
  return data as ClaywareObject;
}

/** The Space of an Object the viewer can see; null when there is none. */
export async function fetchObjectSpace(objectId: string): Promise<{ activity_space_id: string | null } | null> {
  const { data, error } = await supabase.from('objects').select('activity_space_id').eq('id', objectId).maybeSingle();
  if (error) throw error;
  return data;
}

// Ids per request: a uuid list travels in the URL.
const ID_CHUNK = 100;

/** Writes an Object's delete. The database does the rest in the same
 *  statement: Elements homed here go with it (each kept as a deleted Element,
 *  which can be restored), and Elements only linked here lose the link. */
export async function writeObjectDelete(id: string): Promise<void> {
  // An Element homed here that another Object also lists moves there first:
  // the delete would take it along.
  const { data: homed, error: homedError } = await supabase
    .from('element_objects')
    .select('element_id')
    .eq('object_id', id)
    .eq('is_primary', true);
  if (homedError) throw homedError;

  const elementIds = (homed ?? []).map((r) => r.element_id);
  const reads = await Promise.all(chunksOf(elementIds).map((part) => supabase
    .from('element_objects')
    .select('element_id, object_id')
    .in('element_id', part)
    .neq('object_id', id)));
  const otherLinks = reads.flatMap(({ data, error }) => {
    if (error) throw error;
    return data ?? [];
  });
  // A refused or failed move stops the delete.
  for (const [target, ids] of newHomes(otherLinks)) {
    for (const part of chunksOf(ids)) {
      const { data: moved, error } = await supabase.from('elements').update({ object_id: target }).in('id', part).select('id');
      if (error) throw error;
      if (moved.length !== part.length) throw new Error(translate(DELETE_REFUSED));
    }
  }

  // A delete RLS refuses matches no rows rather than erroring; ask for the
  // row so a refusal is visible.
  const { data: gone, error } = await supabase
    .from('objects')
    .delete()
    .eq('id', id)
    .select('id');

  if (error) throw error;
  if (!gone?.length) throw new Error(translate(DELETE_REFUSED));
}

function chunksOf(ids: readonly string[]): string[][] {
  const out: string[][] = [];
  for (let i = 0; i < ids.length; i += ID_CHUNK) out.push(ids.slice(i, i + ID_CHUNK));
  return out;
}

/** Every read that shows an Object or its Elements, once it is gone. */
export function refreshAfterObjectLeft(): void {
  const qc = getQueryClient();
  for (const key of ['explorer', 'archived-objects', 'my-elements', 'nowWork', 'action-targets', 'strategies']) {
    void qc.invalidateQueries({ queryKey: [key] });
  }
}

/** Deletes an Object. It leaves the lists at once and comes back if the
 *  delete is refused or fails. */
export async function deleteObject(id: string): Promise<void> {
  const putBack = await hideObjectFromLists(id);
  try {
    await writeObjectDelete(id);
  } catch (e) {
    putBack();
    throw e;
  } finally {
    refreshAfterObjectLeft();
  }
}

// Mirror reorderElements: bulk-update objects.order_index with an
// optimistic explorer-cache patch so a drag lands instantly instead of
// snapping back until the next refetch.
export async function reorderObjects(updates: { id: string; order_index: number }[]) {
  const rollback = applyOptimisticExplorerPatch(data => reorderObjectsInExplorer(data, updates));
  try {
    throwOnFailedWrites(await Promise.all(updates.map(u =>
      supabase.from('objects').update({ order_index: u.order_index }).eq('id', u.id).select('id')
    )), 'reorderObjects');
  } catch (err) {
    rollback();
    throw err;
  }
}

// ============================================
// Object Tabs - Chrome-like tabs for Objects
// ============================================

// Fetch all tabs for an object
async function fetchObjectTabs(objectId: string): Promise<ObjectTab[]> {
  const { data, error } = await supabase
    .from('object_tabs')
    .select('*')
    .eq('object_id', objectId)
    .order('order_index', { ascending: true });

  if (error) throw error;
  return data || [];
}

// Create a new tab
export async function createObjectTab(tab: ObjectTabInsert): Promise<ObjectTab> {
  // Get the max order_index for this object
  const { data: existing } = await supabase
    .from('object_tabs')
    .select('order_index')
    .eq('object_id', tab.object_id)
    .order('order_index', { ascending: false })
    .limit(1);

  const maxOrder = existing?.[0]?.order_index ?? -1;

  const { data, error } = await supabase
    .from('object_tabs')
    .insert({
      ...tab,
      order_index: tab.order_index ?? maxOrder + 1,
    })
    .select()
    .single();

  if (error) throw error;
  return data;
}

// Delete a tab
export async function deleteObjectTab(tabId: string): Promise<void> {
  const { error } = await supabase
    .from('object_tabs')
    .delete()
    .eq('id', tabId);

  if (error) throw error;
}

// Reorder tabs
export async function reorderObjectTabs(objectId: string, tabIds: string[]): Promise<void> {
  for (let i = 0; i < tabIds.length; i++) {
    const { error } = await supabase
      .from('object_tabs')
      .update({ order_index: i })
      .eq('id', tabIds[i])
      .eq('object_id', objectId);
    if (error) throw error;
  }
}

// Hook: Fetch tabs for an object
const EMPTY_TABS: ObjectTab[] = [];

export function useObjectTabs(objectId: string | null) {
  const qc = useQueryClient();
  const key = useMemo(() => ['object', objectId ?? '', 'tabs'] as const, [objectId]);
  const query = useQuery({
    queryKey: key,
    queryFn: () => fetchObjectTabs(objectId!),
    enabled: !!objectId,
  });
  const refetch = useCallback(async () => { await qc.invalidateQueries({ queryKey: key }); }, [qc, key]);
  return {
    tabs: query.data ?? EMPTY_TABS,
    loading: !!objectId && query.isPending,
    error: (query.error as Error | null) ?? null,
    refetch,
  };
}

// All distinct Labels used by Elements in an Object — the Object-scoped label
// pool. Labels are shared within their Object: a label created on one Element
// shows up as a pickable suggestion for the others.
export async function fetchObjectLabels(objectId: string): Promise<string[]> {
  const { data, error } = await supabase
    .from('elements')
    .select('labels')
    .eq('object_id', objectId);
  if (error) throw error;
  const set = new Set<string>();
  for (const row of data ?? []) {
    for (const l of (row.labels ?? [])) {
      const t = (l ?? '').trim();
      if (t) set.add(t);
    }
  }
  return [...set].sort((a, b) => a.localeCompare(b));
}
