import type { ClaywareObjectWithChildren, ElementWithDetails } from '@/hooks/useSupabase';

// Adapter: turn an Object into the Element-shaped row GanttView expects.
// `object_id: null` makes the Gantt skip its parent-Object grouping so the
// Objects render as a flat list (matching "one bar per Object"). Status is
// pinned to 'todo' for a neutral bar colour — Objects don't carry a status of
// their own, and showing them all the same colour is the honest read.
/** Pure. The share of an Object's Elements that are done, 0–100; null with none. */
function objectProgress(o: ClaywareObjectWithChildren): number | null {
  const open = (o.elements ?? []).filter((e) => e.status !== 'cancelled');
  if (open.length === 0) return null;
  return Math.round((open.filter((e) => e.status === 'done').length / open.length) * 100);
}

export function objectToGanttBar(o: ClaywareObjectWithChildren): ElementWithDetails {
  return {
    id: o.id,
    object_id: null,
    title: o.name,
    description: o.description,
    type: o.type ?? null,
    labels: [],
    owner_id: null,
    display_id: o.display_id ?? null,
    seq_number: null,
    status: 'todo',
    priority: null,
    start_date: o.start_date,
    start_time: null,
    due_date: o.due_date,
    due_time: null,
    color: o.color ?? null,
    icon: o.icon ?? null,
    estimated_hours: null,
    actual_hours: null,
    progress: objectProgress(o),
    direction: null,
    order_index: o.order_index ?? null,
    is_approval: false,
    approval_state: null,
    note_id: null,
    phase_id: o.phase_id ?? null,
    // An Object is not carried between Phases; the bar borrows the Element
    // shape and this field has no meaning here.
    carried_over_count: 0,
    claimed_by: null, claim_expires_at: null, branch: null,
    created_at: o.created_at ?? null,
    updated_at: o.updated_at ?? null,
  };
}
