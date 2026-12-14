'use client';

import { translate } from '@/Function/i18n/I18nProvider';
import { appDialog } from '@/Function/shared/appDialogStore';
import { invalidateCustomColumnLists, invalidateElementDetail } from '@/Function/sync/explorerCache';
import { selectIn } from '@/hooks/chunkedIn';
import { supabase } from '@/lib/supabase';
import type {
  CustomColumn,
  CustomColumnInsert,
  CustomColumnPlacementInsert,
  CustomColumnUpdate,
  CustomColumnValue,
  CustomColumnWithValues,
  Json,
} from '@/types/database';

// ============================================
// Custom Columns CRUD
//
// The database decides who may read and write Properties: a value follows the
// visibility of its Element / Object and takes only a column that belongs
// there, a definition is visible inside its own scope, and a Person value
// names only a Worker inside the boundary (42501, hint
// alcon:person_outside_boundary). A refused UPDATE comes back as "no rows"
// (PGRST116 from .single()), a refused INSERT as 42501.
// ============================================

const PERSON_OUTSIDE_BOUNDARY = 'alcon:person_outside_boundary';

/** True when the database refused the write, so a retry cannot succeed. */
export function isPropertyWriteRefused(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code;
  return code === '42501' || code === 'PGRST116';
}

/** Tell the person a Property value did not save. The cell has already
 *  dropped its optimistic value and shows what the database holds. */
export function noticePropertyValueFailed(error: unknown): void {
  console.error('Property value was not saved:', error);
  const hint = (error as { hint?: string } | null)?.hint;
  void appDialog.alert(translate(hint === PERSON_OUTSIDE_BOUNDARY
    ? 'This Worker cannot be set here: they are outside this Space or cannot see it.'
    : isPropertyWriteRefused(error)
    ? 'You cannot change this value. It belongs to an Element, Object or field outside your access.'
    : 'The value could not be saved. Try again.'));
}

// Attach element-keyed values to a set of column definitions. Each column id
// only ever has values of a single scope (Element-scoped columns get
// element_id-keyed rows; Object-scoped get object_id-keyed), so we filter in
// JS rather than building a partial-index-aware query. Pass `elementId` to
// narrow the value fetch to one Element (the detail panel's case).
async function attachElementValues(
  columns: CustomColumn[],
  elementId?: string,
): Promise<CustomColumnWithValues[]> {
  if (columns.length === 0) return [];
  let query = supabase
    .from('custom_column_values')
    .select('*')
    .in('column_id', columns.map(c => c.id));
  if (elementId) query = query.eq('element_id', elementId);
  const { data: values, error } = await query;
  if (error) throw error;

  const valuesByColumn: Record<string, Record<string, CustomColumnValue>> = {};
  for (const val of (values || [])) {
    if (val.element_id == null) continue;
    if (!valuesByColumn[val.column_id]) valuesByColumn[val.column_id] = {};
    valuesByColumn[val.column_id][val.element_id] = val as CustomColumnValue;
  }
  return columns.map(col => ({
    ...col,
    values: valuesByColumn[col.id] || {},
  })) as CustomColumnWithValues[];
}

// Resolve the columns PLACED on Element lists (an Object's list, or a user's
// My Elements) via custom_column_placements — local and Space-library columns
// alike. Ordered by the column's own order_index so a library column keeps a
// stable position across lists.
async function fetchPlacedColumns(
  target: { objectId: string } | { objectIds: string[] } | { ownerUserId: string },
): Promise<CustomColumn[]> {
  let placements: { column_id: string }[];
  if ('objectIds' in target) {
    // My Elements spans every Object the reader can see, so this list grows
    // with the board.
    placements = await selectIn(target.objectIds, chunk =>
      supabase.from('custom_column_placements').select('column_id').in('object_id', chunk),
    );
  } else {
    const query = supabase.from('custom_column_placements').select('column_id');
    const { data, error: plError } = 'objectId' in target
      ? await query.eq('object_id', target.objectId)
      : await query.eq('owner_user_id', target.ownerUserId);
    if (plError) throw plError;
    placements = data ?? [];
  }

  const columnIds = Array.from(new Set(placements.map(p => p.column_id)));
  if (columnIds.length === 0) return [];

  const { data: columns, error: colError } = await supabase
    .from('custom_columns')
    .select('*')
    .in('id', columnIds)
    .eq('is_visible', true)
    .order('order_index');
  if (colError) throw colError;
  return (columns || []) as CustomColumn[];
}

// Fetch the custom columns shown on an Object's Elements list, with values
// keyed by element_id. Placement-driven: local columns AND any Space-library
// columns added to this Object.
export async function fetchCustomColumnsWithValues(objectId: string): Promise<CustomColumnWithValues[]> {
  const columns = await fetchPlacedColumns({ objectId });
  return attachElementValues(columns);
}

// Element-centric fetch for the detail panel: the union of columns placed on
// EVERY list the Element is homed in (primary object + element_objects
// junction homes), with only this Element's values attached. This is Asana's
// "the task detail shows the fields of every project it's multi-homed in" —
// which list the panel was opened from doesn't matter.
export async function fetchElementCustomColumnsWithValues(
  elementId: string,
  primaryObjectId: string | null,
): Promise<CustomColumnWithValues[]> {
  const { data: junction, error: jError } = await supabase
    .from('element_objects')
    .select('object_id')
    .eq('element_id', elementId);
  if (jError) throw jError;

  const homeIds = new Set<string>();
  if (primaryObjectId) homeIds.add(primaryObjectId);
  for (const row of junction || []) {
    if (row.object_id) homeIds.add(row.object_id);
  }
  const columns = await fetchPlacedColumns({ objectIds: Array.from(homeIds) });
  return attachElementValues(columns, elementId);
}

// Place a newly created column on its owning list.
async function placeColumn(
  columnId: string,
  target: { objectId: string } | { ownerUserId: string },
): Promise<void> {
  const row: CustomColumnPlacementInsert = 'objectId' in target
    ? { column_id: columnId, object_id: target.objectId }
    : { column_id: columnId, owner_user_id: target.ownerUserId };
  const { error } = await supabase.from('custom_column_placements').insert(row);
  if (error) throw error;
}

// Create a column definition and, for Element-list columns, its first
// placement. Local (object_id) and personal (owner_user_id) definitions place
// themselves; a library (activity_space_id) definition is placed where it was
// created via `placement`.
export async function createCustomColumn(
  column: CustomColumnInsert,
  placement?: { objectId: string } | { ownerUserId: string },
): Promise<CustomColumn> {
  const scopeQuery = supabase
    .from('custom_columns')
    .select('order_index')
    .order('order_index', { ascending: false })
    .limit(1);

  const { data: existing } = column.object_id
    ? await scopeQuery.eq('object_id', column.object_id)
    : column.activity_space_id
    ? await scopeQuery.eq('activity_space_id', column.activity_space_id)
    : await scopeQuery.eq('owner_user_id', column.owner_user_id ?? '');

  const maxIndex = existing?.[0]?.order_index ?? -1;

  const { data, error } = await supabase
    .from('custom_columns')
    .insert({
      ...column,
      order_index: maxIndex + 1,
    })
    .select()
    .single();

  if (error) throw error;
  const created = data as CustomColumn;

  const target = placement
    ?? (created.object_id ? { objectId: created.object_id }
      : created.owner_user_id ? { ownerUserId: created.owner_user_id }
      : undefined);
  if (target) {
    try {
      await placeColumn(created.id, target);
    } catch (e) {
      // Don't leave a placement-less Element column behind — it would exist
      // but show on no list, which reads as data loss.
      try { await deleteCustomColumn(created.id); } catch { /* best-effort */ }
      throw e;
    }
  }
  invalidateCustomColumnLists();
  return created;
}

// Update a custom column
export async function updateCustomColumn(id: string, updates: CustomColumnUpdate): Promise<CustomColumn> {
  const { data, error } = await supabase
    .from('custom_columns')
    .update(updates)
    .eq('id', id)
    .select()
    .single();

  if (error) throw error;
  return data as CustomColumn;
}

// Delete a custom column. RLS turns a refused DELETE into "no rows", so say
// so instead of reporting success.
export async function deleteCustomColumn(id: string): Promise<void> {
  const { data, error } = await supabase
    .from('custom_columns')
    .delete()
    .eq('id', id)
    .select('id');

  if (error) throw error;
  if (!data?.length) throw Object.assign(new Error('The field was not deleted.'), { code: '42501' });
}

// Set a custom column value for an element. Uses partial-unique-index
// upsert via manual select/insert/update because Supabase's onConflict
// requires a real unique constraint.
export async function setCustomColumnValue(
  columnId: string,
  elementId: string,
  value: Json
): Promise<CustomColumnValue> {
  const { data: existing } = await supabase
    .from('custom_column_values')
    .select('id')
    .eq('column_id', columnId)
    .eq('element_id', elementId)
    .maybeSingle();

  if (existing) {
    const { data, error } = await supabase
      .from('custom_column_values')
      .update({ value })
      .eq('id', existing.id)
      .select()
      .single();
    if (error) throw error;
    invalidateElementDetail(elementId);
  invalidateCustomColumnLists();
  return data as CustomColumnValue;
  }

  const { data, error } = await supabase
    .from('custom_column_values')
    .insert({ column_id: columnId, element_id: elementId, value })
    .select()
    .single();
  if (error) throw error;
  invalidateElementDetail(elementId);
  invalidateCustomColumnLists();
  return data as CustomColumnValue;
}

// ============================================
// Fields on Objects and Portfolios
//
// A Space's Object fields show on every Object in it, its Portfolio fields on
// every Portfolio: no placement. An Object's value keys by object_id, a
// Portfolio's by portfolio_id.
// ============================================

/** What a record field is filled in on. */
export type RecordKind = 'object' | 'portfolio';

function recordKey(kind: RecordKind): 'object_id' | 'portfolio_id' {
  return kind === 'object' ? 'object_id' : 'portfolio_id';
}

/** The Space's fields for Objects or Portfolios, with every value the reader
 *  may see keyed by the Object's or Portfolio's id. */
export async function fetchRecordFields(spaceId: string, kind: RecordKind): Promise<CustomColumnWithValues[]> {
  const { data: columns, error } = await supabase
    .from('custom_columns')
    .select('*')
    .eq('activity_space_id', spaceId)
    .eq('applies_to', kind)
    .eq('is_visible', true)
    .order('order_index');
  if (error) throw error;
  const defs = (columns ?? []) as CustomColumn[];
  if (defs.length === 0) return [];
  const key = recordKey(kind);
  const values = await selectIn(defs.map((c) => c.id), (chunk) =>
    supabase.from('custom_column_values').select('*').in('column_id', chunk).not(key, 'is', null),
  );
  const byColumn: Record<string, Record<string, CustomColumnValue>> = {};
  for (const v of values as CustomColumnValue[]) {
    const recordId = v[key];
    if (!recordId) continue;
    (byColumn[v.column_id] ??= {})[recordId] = v;
  }
  return defs.map((c) => ({ ...c, values: byColumn[c.id] ?? {} }));
}

/** Set an Object's or a Portfolio's value for a field. */
export async function setRecordFieldValue(
  columnId: string,
  kind: RecordKind,
  recordId: string,
  value: Json,
): Promise<CustomColumnValue> {
  const key = recordKey(kind);
  const { data: existing, error: readError } = await supabase
    .from('custom_column_values')
    .select('id')
    .eq('column_id', columnId)
    .eq(key, recordId)
    .maybeSingle();
  if (readError) throw readError;
  const { data, error } = existing
    ? await supabase.from('custom_column_values').update({ value }).eq('id', existing.id).select().single()
    : await supabase.from('custom_column_values').insert(kind === 'object' ? { column_id: columnId, object_id: recordId, value } : { column_id: columnId, portfolio_id: recordId, value }).select().single();
  if (error) throw error;
  invalidateCustomColumnLists();
  return data as CustomColumnValue;
}
