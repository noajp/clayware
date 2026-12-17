import type { ClayRequest } from './clayRequestModel';

// The work a person asked for, as the Chat sidebar shows it: the
// Elements their requests ran on or made, each with what hangs under
// it, and a request still working or waiting that has made nothing
// yet standing as its own row. Nothing is invented — a request that
// only answered is not work, and a status is the Element's own.

export interface WorkElement {
  id: string;
  title: string;
  status: string | null;
  status_id: string | null;
  parent_id: string | null;
  progress: number | null;
  object_id: string | null;
}

export interface WorkNode { element: WorkElement; children: WorkNode[] }

/** Pure. The Element ids a set of requests touches: the one a run
 *  carried out, and the ones its writes made, in request order. */
export function workElementIds(requests: readonly ClayRequest[]): string[] {
  const out: string[] = [];
  for (const r of requests) {
    const ids = [r.elementId, ...r.lines.flatMap((l) => l.kind === 'wrote' ? l.created.filter((c) => c.kind === 'element').map((c) => c.id) : [])];
    for (const id of ids) if (id && !out.includes(id)) out.push(id);
  }
  return out;
}

/** Pure. Requests still in motion with no Element yet, so asking for
 *  work shows in the sidebar before anything is filed. */
export function unfiledRequests(requests: readonly ClayRequest[]): ClayRequest[] {
  return requests.filter((r) => (r.state === 'working' || r.state === 'waiting') && workElementIds([r]).length === 0);
}

/** Pure. Roots in the given order, children under their parent. An
 *  Element whose parent is also here hangs under it rather than
 *  standing twice; a cycle is cut where it repeats. */
export function workTree(rootIds: readonly string[], elements: readonly WorkElement[]): WorkNode[] {
  const byId = new Map(elements.map((e) => [e.id, e]));
  const children = new Map<string, WorkElement[]>();
  for (const e of elements) {
    if (e.parent_id && byId.has(e.parent_id)) children.set(e.parent_id, [...(children.get(e.parent_id) ?? []), e]);
  }
  const node = (e: WorkElement, seen: ReadonlySet<string>): WorkNode => ({
    element: e,
    children: (children.get(e.id) ?? []).filter((c) => !seen.has(c.id)).map((c) => node(c, new Set([...seen, c.id]))),
  });
  return rootIds.flatMap((id) => {
    const e = byId.get(id);
    return e && !(e.parent_id && byId.has(e.parent_id)) ? [node(e, new Set([e.id]))] : [];
  });
}

/** An Element row as the realtime ping already read it (userStream.ts):
 *  more columns than the sidebar keeps, some of them optional. */
export interface WorkElementRow {
  id: string;
  title: string;
  status: string | null;
  status_id?: string | null;
  parent_id?: string | null;
  progress: number | null;
  object_id: string | null;
}

/** Pure. The sidebar's Elements with a ping's rows applied: a row
 *  already here stands as it now is, a new child of one here joins
 *  under it, and a row nobody asked about is left out — a new root
 *  arrives with the requests, whose read names it. This is what lets
 *  the sidebar follow the work without re-reading the tree: the ping
 *  had to read these rows anyway. */
export function patchWorkElements(
  elements: readonly WorkElement[],
  changed: readonly WorkElementRow[],
  removedIds: readonly string[] = [],
): WorkElement[] {
  const removed = new Set(removedIds);
  const out = elements.filter((e) => !removed.has(e.id));
  for (const row of changed) {
    if (removed.has(row.id)) continue;
    const next: WorkElement = {
      id: row.id, title: row.title, status: row.status,
      status_id: row.status_id ?? null, parent_id: row.parent_id ?? null,
      progress: row.progress, object_id: row.object_id,
    };
    const at = out.findIndex((e) => e.id === row.id);
    if (at >= 0) out[at] = next;
    else if (next.parent_id && out.some((e) => e.id === next.parent_id)) out.push(next);
  }
  return out;
}
