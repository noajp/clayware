// Object- and Portfolio-side counterpart to filter.ts + group.ts: what the
// same Filter / Display controls mean for a list of Objects or Portfolios.
//
// Both stand in the seven stages an Element does (their `work_stage`, read
// through stageOf), have a Lead (an Object's `lead_id`, a Portfolio's maker)
// and are named. An Object also has a type and a due date.

import type { ClaywareObjectWithChildren } from '@/hooks/useSupabase';
import { stageOf } from '@/Function/shared/workStatus';
import type { ElementStatus } from '@/types/database';
import type { ListDisplay, ListFilter, ListOrderBy } from './types';

/** The stage an Object or Portfolio stands in, as an Element's status. */
export function stageStatus(stage: string | null | undefined): ElementStatus {
  return (stageOf(stage) ?? 'backlog') as ElementStatus;
}

function inDueRange(due: string | null, filter: ListFilter): boolean {
  if (!filter.dueFrom && !filter.dueTo) return true;
  if (!due) return false;
  if (filter.dueFrom && due < filter.dueFrom) return false;
  if (filter.dueTo && due > filter.dueTo) return false;
  return true;
}

export function applyObjectFilter(
  objects: ClaywareObjectWithChildren[],
  filter: ListFilter,
): ClaywareObjectWithChildren[] {
  const q = filter.query?.trim().toLowerCase() ?? '';
  return objects.filter((o) => {
    if (filter.status?.length && !filter.status.includes(stageStatus(o.work_stage))) return false;
    if (filter.types?.length && (!o.type || !filter.types.includes(o.type))) return false;
    if (filter.assigneeWorkerIds?.length && (!o.lead_id || !filter.assigneeWorkerIds.includes(o.lead_id))) return false;
    if (!inDueRange(o.due_date, filter)) return false;
    if (q && !o.name.toLowerCase().includes(q)) return false;
    return true;
  });
}

/** What an ordering compares on a row: its manual place, name, due date and times. */
interface Orderable { order_index?: number | null; name: string; due_date?: string | null; created_at?: string | null; updated_at?: string | null }

const SUPPORTED_ORDERS: ListOrderBy[] = ['manual', 'title', 'due', 'created', 'updated'];

/** Pure. Rows in the Display's ordering; undated rows go last when ordered by due date. */
export function orderRows<T extends Orderable>(rows: readonly T[], display: ListDisplay): T[] {
  const dir = display.orderDir === 'desc' ? -1 : 1;
  const ordering: ListOrderBy = SUPPORTED_ORDERS.includes(display.orderBy) ? display.orderBy : 'manual';
  return [...rows].sort((a, b) => {
    switch (ordering) {
      case 'manual':
        return dir * ((a.order_index ?? 0) - (b.order_index ?? 0));
      case 'title':
        return dir * a.name.localeCompare(b.name);
      case 'due':
        if (!a.due_date || !b.due_date) return a.due_date ? -1 : b.due_date ? 1 : 0;
        return dir * a.due_date.localeCompare(b.due_date);
      case 'created':
        return dir * (a.created_at ?? '').localeCompare(b.created_at ?? '');
      case 'updated':
        return dir * (a.updated_at ?? '').localeCompare(b.updated_at ?? '');
      default:
        return 0;
    }
  });
}

/** A band of an Object list: its key, and the Objects in it. */
export interface ObjectBand { key: string; objects: ClaywareObjectWithChildren[] }

/** Pure. Objects in bands by the Display's grouping — by stage (in the
 *  stages' order), Lead or type; 'none' (and 'portfolio', which the caller
 *  bands itself) is one band. Rows with no Lead or type fall in the '' band, last. */
export function bandObjects(objects: readonly ClaywareObjectWithChildren[], groupBy: ListDisplay['groupBy'], stageOrder: readonly string[]): ObjectBand[] {
  const keyOf = (o: ClaywareObjectWithChildren): string =>
    groupBy === 'status' ? stageStatus(o.work_stage)
      : groupBy === 'assignee' ? o.lead_id ?? ''
        : groupBy === 'type' ? o.type ?? ''
          : 'all';
  const bands = new Map<string, ClaywareObjectWithChildren[]>();
  for (const o of objects) {
    const key = keyOf(o);
    bands.set(key, [...(bands.get(key) ?? []), o]);
  }
  const rank = (key: string) => (groupBy === 'status' ? stageOrder.indexOf(key) : key === '' ? Number.MAX_SAFE_INTEGER : 0);
  return [...bands.entries()]
    .sort(([a], [b]) => rank(a) - rank(b) || (groupBy === 'status' ? 0 : a === '' ? 1 : b === '' ? -1 : a.localeCompare(b)))
    .map(([key, list]) => ({ key, objects: list }));
}

/** What the Filter reads of a Portfolio: its stage, maker and name. */
interface Filterable { name: string; work_stage?: string; created_by: string | null }

/** Pure. Portfolios the Filter lets through. `workerUserIds` turns the Lead
 *  filter's Workers into the users who made the Portfolios. */
export function applyPortfolioFilter<T extends Filterable>(portfolios: readonly T[], filter: ListFilter, workerUserIds: ReadonlyMap<string, string>): T[] {
  const q = filter.query?.trim().toLowerCase() ?? '';
  const leads = filter.assigneeWorkerIds?.length
    ? new Set(filter.assigneeWorkerIds.map((id) => workerUserIds.get(id)).filter((u): u is string => !!u))
    : null;
  return portfolios.filter((p) => {
    if (filter.status?.length && !filter.status.includes(stageStatus(p.work_stage))) return false;
    if (leads && (!p.created_by || !leads.has(p.created_by))) return false;
    if (q && !p.name.toLowerCase().includes(q)) return false;
    return true;
  });
}
