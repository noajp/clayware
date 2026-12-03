// Pure, structural-sharing patches over the explorer tree and over plain
// Element lists (My Elements). Every helper returns the SAME reference when
// nothing matched, and preserves the identity of every untouched element,
// object and array on the way to the change — so setQueryData sees no change
// for a no-op, and React.memo'd rows re-render only when their own entity
// moved (Linear's "one delta, one cell"). No I/O here: the delta stream and
// the optimistic writers both compose these.

import type {
  ClaywareObjectWithChildren,
  Element,
  ElementAssigneeWithWorker,
  ElementWithDetails,
  Worker,
} from '@/types/database';

export interface ExplorerData {
  objects: ClaywareObjectWithChildren[];  // Every Object the viewer reads
  rootElements: ElementWithDetails[];  // Elements under no Object
}

export const EMPTY_EXPLORER_DATA: ExplorerData = { objects: [], rootElements: [] };

/** Normalize RPC Object rows to the flat client model without touching their
 * Elements or assignments. Unchanged rows keep their identity. */
export function normalizeExplorerData(data: ExplorerData | null | undefined): ExplorerData {
  if (!data) return EMPTY_EXPLORER_DATA;
  let changed = false;
  const objects = data.objects.map((object) => {
    if (!Object.prototype.hasOwnProperty.call(object, 'children')) return object;
    changed = true;
    const flat = { ...object };
    Reflect.deleteProperty(flat, 'children');
    return flat;
  });
  return changed ? { ...data, objects } : data;
}

// ---------- Element lists (the shape My Elements holds) ----------

/** Apply `fn` to the element with `id`; same list reference when absent or
 *  when `fn` returns the same element. */
function mapElementInList(
  list: ElementWithDetails[],
  id: string,
  fn: (el: ElementWithDetails) => ElementWithDetails,
): ElementWithDetails[] {
  let hit = false;
  const next = list.map((el) => {
    if (el.id !== id) return el;
    const out = fn(el);
    if (out !== el) hit = true;
    return out;
  });
  return hit ? next : list;
}

export function patchElementInList(
  list: ElementWithDetails[],
  id: string,
  patch: Partial<Element>,
): ElementWithDetails[] {
  return mapElementInList(list, id, (el) => ({ ...el, ...patch }));
}

export function removeElementFromList(list: ElementWithDetails[], id: string): ElementWithDetails[] {
  const next = list.filter((e) => e.id !== id);
  return next.length === list.length ? list : next;
}

/** Append when absent (de-duped by id). */
export function appendElementToList(list: ElementWithDetails[], el: ElementWithDetails): ElementWithDetails[] {
  return list.some((e) => e.id === el.id) ? list : [...list, el];
}

const byOrder = <T extends { order_index: number | null }>(a: T, b: T) =>
  (a.order_index ?? 0) - (b.order_index ?? 0);

/** Insert or replace an assignment (with its Worker) on its Element. */
export function upsertAssigneeInList(
  list: ElementWithDetails[],
  assignee: ElementAssigneeWithWorker,
): ElementWithDetails[] {
  return mapElementInList(list, assignee.element_id, (el) => {
    const current = el.assignees ?? [];
    // Same row by id, or the optimistic placeholder the writer appended
    // for this worker (a `temp-…` id) that the confirmed row replaces.
    const at = current.findIndex(
      (a) => a.id === assignee.id || (a.id.startsWith('temp-') && a.worker_id === assignee.worker_id),
    );
    const next = at === -1 ? [...current, assignee] : current.map((a, i) => (i === at ? assignee : a));
    return { ...el, assignees: next };
  });
}

export function removeAssigneeFromList(list: ElementWithDetails[], assigneeId: string): ElementWithDetails[] {
  let hit = false;
  const next = list.map((el) => {
    const current = el.assignees ?? [];
    if (!current.some((a) => a.id === assigneeId)) return el;
    hit = true;
    return { ...el, assignees: current.filter((a) => a.id !== assigneeId) };
  });
  return hit ? next : list;
}

/** Patch a Worker wherever it appears as an assignee's worker. */
export function patchWorkerInList(list: ElementWithDetails[], workerId: string, patch: Partial<Worker>): ElementWithDetails[] {
  let hit = false;
  const next = list.map((el) => {
    const current = el.assignees ?? [];
    if (!current.some((a) => a.worker_id === workerId)) return el;
    hit = true;
    return {
      ...el,
      assignees: current.map((a) =>
        a.worker_id === workerId && a.worker ? { ...a, worker: { ...a.worker, ...patch } } : a,
      ),
    };
  });
  return hit ? next : list;
}

// ---------- Explorer tree ----------

/** Apply a list transform to every Element list in the tree (each Object's
 *  elements + rootElements), preserving every untouched reference. */
function mapExplorerLists(
  data: ExplorerData,
  fn: (list: ElementWithDetails[]) => ElementWithDetails[],
): ExplorerData {
  let any = false;
  const objects = data.objects.map((obj) => {
    const els = obj.elements ?? [];
    const next = fn(els);
    if (next === els) return obj;
    any = true;
    return { ...obj, elements: next };
  });
  const rootElements = fn(data.rootElements);
  if (rootElements !== data.rootElements) any = true;
  return any ? { objects, rootElements } : data;
}

export function upsertAssigneeInExplorer(data: ExplorerData, a: ElementAssigneeWithWorker): ExplorerData {
  return mapExplorerLists(data, (l) => upsertAssigneeInList(l, a));
}
export function removeAssigneeFromExplorer(data: ExplorerData, assigneeId: string): ExplorerData {
  return mapExplorerLists(data, (l) => removeAssigneeFromList(l, assigneeId));
}
export function patchWorkerInExplorer(data: ExplorerData, workerId: string, patch: Partial<Worker>): ExplorerData {
  return mapExplorerLists(data, (l) => patchWorkerInList(l, workerId, patch));
}

/** Patch an Object's own columns (name, colour, dates, lead…); its element
 *  list keeps its identity. Same `data` when the id is absent. */
export function patchObjectInExplorer(
  data: ExplorerData,
  id: string,
  patch: Partial<ClaywareObjectWithChildren>,
): ExplorerData {
  let hit = false;
  const objects = data.objects.map((obj) => {
    if (obj.id !== id) return obj;
    hit = true;
    return { ...obj, ...patch, elements: obj.elements };
  });
  return hit ? { objects, rootElements: data.rootElements } : data;
}

// Structural-sharing patch: only the changed element (and the arrays / object
// on the path to it) get fresh references; every untouched element, object,
// and array keeps its identity. When the id isn't present at all, the SAME
// `data` reference is returned — so setQueryData sees no change and skips the
// notify, and React.memo'd rows skip re-render. This is what makes "1 delta =
// 1 row re-render" hold (Linear's "one delta, one cell").
export function patchElementInExplorer(
  data: ExplorerData,
  id: string,
  patch: Partial<Element>,
): ExplorerData {
  let any = false;
  const patchList = (list: ElementWithDetails[]): ElementWithDetails[] => {
    let hit = false;
    const next = list.map(el => {
      if (el.id !== id) return el;
      hit = true; any = true;
      return { ...el, ...patch };
    });
    return hit ? next : list; // unchanged list keeps its reference
  };
  const objects = data.objects.map(obj => {
    const els = obj.elements ?? [];
    const nextEls = patchList(els);
    return nextEls === els ? obj : { ...obj, elements: nextEls };
  });
  const rootElements = patchList(data.rootElements);
  if (!any) return data; // id not in this cache → no-op, preserve identity
  return { objects, rootElements };
}

// Apply a transform to the element with `id` wherever it appears (an Element
// can be multi-homed into several objects). Structural sharing: untouched
// elements/objects keep their refs; an absent id returns the same `data`.
export function mapElementInExplorer(
  data: ExplorerData,
  id: string,
  fn: (el: ElementWithDetails) => ElementWithDetails,
): ExplorerData {
  let any = false;
  const apply = (el: ElementWithDetails): ElementWithDetails => {
    if (el.id !== id) return el;
    any = true;
    return fn(el);
  };
  const objects = data.objects.map(obj => {
    const els = obj.elements ?? [];
    let hit = false;
    const nextEls = els.map(el => {
      const next = apply(el);
      if (next !== el) hit = true;
      return next;
    });
    return hit ? { ...obj, elements: nextEls } : obj;
  });
  const rootElements = data.rootElements.map(apply);
  if (!any) return data;
  return { objects, rootElements };
}

/** The Element's status as this cache holds it; undefined when the cache does
 *  not carry the Element at all (null is a real, unset status). */
export function elementStatusInExplorer(data: ExplorerData, id: string): string | null | undefined {
  for (const el of data.rootElements) if (el.id === id) return el.status ?? null;
  for (const obj of data.objects) {
    for (const el of obj.elements ?? []) if (el.id === id) return el.status ?? null;
  }
  return undefined;
}

// Remove an element by id from every object list + rootElements. Same `data`
// ref when nothing matched.
export function removeElementFromExplorer(data: ExplorerData, id: string): ExplorerData {
  let any = false;
  const drop = (els: ElementWithDetails[]): ElementWithDetails[] => {
    const next = els.filter(e => e.id !== id);
    if (next.length !== els.length) { any = true; return next; }
    return els;
  };
  const objects = data.objects.map(obj => {
    const els = obj.elements ?? [];
    const nextEls = drop(els);
    return nextEls === els ? obj : { ...obj, elements: nextEls };
  });
  const rootElements = drop(data.rootElements);
  if (!any) return data;
  return { objects, rootElements };
}

// Insert a (temp or real) element into its scope: appended to its parent
// object's list when it has one, otherwise to rootElements. Inserts into
// every cache that contains the parent object (or always, for root). De-dups
// by id so a double-apply can't create a duplicate row.
export function insertElementIntoExplorer(data: ExplorerData, el: ElementWithDetails): ExplorerData {
  const parentId = el.objectIds?.[0] ?? el.object_id ?? null;
  const exists = (els: ElementWithDetails[]) => els.some(e => e.id === el.id);

  if (parentId) {
    let changed = false;
    const objects = data.objects.map(obj => {
      if (obj.id !== parentId) return obj;
      const els = obj.elements ?? [];
      if (exists(els)) return obj; // already there — same tree back
      changed = true;
      return { ...obj, elements: [...els, el] };
    });
    if (!changed) return data; // parent absent here, or the row already present
    return { objects, rootElements: data.rootElements };
  }

  if (exists(data.rootElements)) return data;
  return { objects: data.objects, rootElements: [...data.rootElements, el] };
}

/** Whether a new Element↔Object link changes nothing the cached lists show:
 *  every cached list that holds the Object already lists the Element under
 *  it (the elements INSERT that made the link was patched in first), or no
 *  cached list holds the Object at all. Then the whole tree need not be
 *  fetched again for it. */
export function linkAlreadyShown(caches: readonly ExplorerData[], elementId: string, objectId: string): boolean {
  return caches.every((data) => {
    const obj = data.objects.find((o) => o.id === objectId);
    return !obj || (obj.elements ?? []).some((e) => e.id === elementId);
  });
}

// ---------- Reorder (drag-to-reorder lands before the write returns) ----------

export interface OrderUpdate { id: string; order_index: number }

/** Give the listed Elements their new order_index in every Object list and in
 *  rootElements, re-sorting only the lists that actually changed. Rows that
 *  are not listed, or whose order_index is already the asked one, are left
 *  alone — an untouched list keeps its reference (and its current order). */
export function reorderElementsInExplorer(data: ExplorerData, updates: OrderUpdate[]): ExplorerData {
  const orderById = new Map(updates.map(u => [u.id, u.order_index]));
  const bump = (els: ElementWithDetails[]): ElementWithDetails[] => {
    let touched = false;
    const next = els.map(e => {
      const oi = orderById.get(e.id);
      if (oi === undefined || oi === e.order_index) return e;
      touched = true;
      return { ...e, order_index: oi };
    });
    if (!touched) return els;
    return [...next].sort(byOrder);
  };
  return {
    objects: data.objects.map(obj => {
      const els = obj.elements ?? [];
      const nextEls = bump(els);
      return nextEls === els ? obj : { ...obj, elements: nextEls };
    }),
    rootElements: bump(data.rootElements),
  };
}

/** Give the listed Objects their new order_index and re-sort them. Same
 *  `data` when no Object's order_index changes. */
export function reorderObjectsInExplorer(data: ExplorerData, updates: OrderUpdate[]): ExplorerData {
  const orderById = new Map(updates.map(u => [u.id, u.order_index]));
  let touched = false;
  const next = data.objects.map(obj => {
    const oi = orderById.get(obj.id);
    if (oi === undefined || oi === obj.order_index) return obj;
    touched = true;
    return { ...obj, order_index: oi };
  });
  if (!touched) return data;
  return { ...data, objects: [...next].sort(byOrder) };
}

/** Drop an Object, with its list of Elements. An Element that also lives in
 *  another Object stays in that one's list. Same `data` when it is not here. */
export function removeObjectFromExplorer(data: ExplorerData, id: string): ExplorerData {
  if (!data.objects.some((o) => o.id === id)) return data;
  return { ...data, objects: data.objects.filter((o) => o.id !== id) };
}
