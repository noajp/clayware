import { supabase } from '@/lib/supabase';
import type { ClaywareObject, Element, ElementAssigneeWithWorker } from '@/types/database';

// The rows a ping names (Function/sync/userStream.ts), read through
// row-level security: a ping carries ids only, never values.

// What the screens read of an assignee's Worker — the same columns the tree
// (get_explorer_data) carries.
const WORKER_COLUMNS = 'id, name, avatar_url, type, user_id, role, status, ai_model, ai_config, capacity_hours_per_day';

export interface PingedElement extends Element {
  assignees: ElementAssigneeWithWorker[];
  /** Readable homes, in the order the tree lists them. */
  homeIds: string[];
}

/** The Elements among `ids` this viewer may read, with their assignees and homes. */
export async function fetchPingedElements(ids: readonly string[]): Promise<PingedElement[]> {
  if (!ids.length) return [];
  const { data, error } = await supabase
    .from('elements')
    .select(`*, assignees:element_assignees(*, worker:workers(${WORKER_COLUMNS})), homes:element_objects(object_id, order_index)`)
    .in('id', ids as string[]);
  if (error) throw error;
  return ((data ?? []) as Array<Element & {
    assignees: ElementAssigneeWithWorker[] | null;
    homes: { object_id: string; order_index: number | null }[] | null;
  }>).map(({ homes, assignees, ...row }) => ({
    ...row,
    assignees: [...(assignees ?? [])].sort((a, b) => String(a.assigned_at).localeCompare(String(b.assigned_at)) || a.id.localeCompare(b.id)),
    homeIds: [...(homes ?? [])]
      .sort((a, b) => (a.order_index ?? 0) - (b.order_index ?? 0) || a.object_id.localeCompare(b.object_id))
      .map((h) => h.object_id),
  } as PingedElement));
}

/** The Objects among `ids` this viewer may read. */
export async function fetchPingedObjects(ids: readonly string[]): Promise<ClaywareObject[]> {
  if (!ids.length) return [];
  const { data, error } = await supabase.from('objects').select('*').in('id', ids as string[]);
  if (error) throw error;
  return (data ?? []) as ClaywareObject[];
}
