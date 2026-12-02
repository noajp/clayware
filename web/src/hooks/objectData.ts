'use client';

import { suggestObjectPrefix } from '@/Function/shared/objectPrefix';
import { applyOptimisticExplorerPatch } from '@/Function/sync/explorerCache';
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

  // Last in the Space.
  const { data: existing } = await supabase
    .from('objects')
    .select('order_index')
    .eq('activity_space_id', spaceId)
    .order('order_index', { ascending: false, nullsFirst: false })
    .limit(1);
  const maxOrder = existing?.[0]?.order_index ?? -1;

  // The DB trigger that backfills prefix mangles CJK names ("TF-MED — 医療"
  // → "T—医" → el_T—医-001), so compute an ASCII prefix client-side — the
  // trigger keeps an explicitly provided one. If the sibling prefixes can't
  // be read the suggestion would be unvalidated, which is worse than a
  // mangled one, so leave prefix off and let the trigger decide.
  const prefix = await suggestPrefix(obj.name, spaceId);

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

export async function deleteObject(id: string): Promise<void> {
  // Detach Elements that this Object owns. Multi-homed Elements (registered
  // in another Object via element_objects) just lose this link — moving to
  // another home first when this is their primary one, since the primary row
  // cannot be deleted on its own; sole-parent Elements get hard-deleted along
  // with the Object.
  const { data: elementRelations, error: relationsError } = await supabase
    .from('element_objects')
    .select('element_id, is_primary')
    .eq('object_id', id);
  if (relationsError) throw relationsError;

  if (elementRelations && elementRelations.length > 0) {
    for (const rel of elementRelations) {
      const { data: otherObjects } = await supabase
        .from('element_objects')
        .select('object_id')
        .eq('element_id', rel.element_id)
        .neq('object_id', id);

      // A refused or failed step stops the delete: going on would cascade
      // the Object away with Elements that were meant to stay elsewhere.
      if (otherObjects && otherObjects.length > 0) {
        const { data: detached, error: detachError } = rel.is_primary
          ? await supabase.from('elements').update({ object_id: otherObjects[0].object_id }).eq('id', rel.element_id).select('id')
          : await supabase.from('element_objects').delete().eq('element_id', rel.element_id).eq('object_id', id).select('id');
        if (detachError) throw detachError;
        if (!detached?.length) throw new Error(translate(DELETE_REFUSED));
      } else {
        const { error: deleteError } = await supabase.from('elements').delete().eq('id', rel.element_id);
        if (deleteError) throw deleteError;
      }
    }
  }

  // Delete the object itself. A delete RLS refuses matches no rows rather
  // than erroring; ask for the row so a refusal is visible.
  const { data: gone, error } = await supabase
    .from('objects')
    .delete()
    .eq('id', id)
    .select('id');

  if (error) throw error;
  if (!gone?.length) throw new Error(translate(DELETE_REFUSED));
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
// Reorder Functions (for drag and drop)
// ============================================

// Move an object to a new position. Object nesting is gone — there's no
// "new parent" anymore. The 2nd argument is kept (always null) for callers
// that haven't been updated yet; it's ignored.
export async function moveObject(
  objectId: string,
  _newParentId: string | null,
  newIndex: number
): Promise<void> {
  void _newParentId;
  // Siblings are the Objects of the same Space — numbering every Object the
  // viewer can see would rewrite other Spaces' order too.
  const self = await fetchObjectSpace(objectId);
  if (!self?.activity_space_id) return;
  const { data: siblings, error } = await supabase
    .from('objects')
    .select('id, order_index')
    .eq('activity_space_id', self.activity_space_id)
    .order('order_index');
  if (error) throw error;

  const ordered = (siblings || []).filter(s => s.id !== objectId);
  ordered.splice(newIndex, 0, { id: objectId, order_index: newIndex });

  // Write only the rows whose number changes.
  const changed = ordered
    .map((s, i) => ({ id: s.id, order_index: i, before: s.order_index }))
    .filter(s => s.id === objectId || s.before !== s.order_index);
  throwOnFailedWrites(await Promise.all(changed.map(s =>
    supabase.from('objects').update({ order_index: s.order_index }).eq('id', s.id).select('id')
  )), 'moveObject');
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
