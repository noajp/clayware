import { describe, expect, it } from 'vitest';
import { applyObjectFilter, applyPortfolioFilter, bandObjects, orderRows, stageStatus } from '@/Function/shared/listControls/objectFilter';
import { DEFAULT_FILTER, type ListDisplay } from '@/Function/shared/listControls/types';
import { STATUS_ORDER } from '@/shared/designTokens';
import type { ClaywareObjectWithChildren } from '@/hooks/useSupabase';

const obj = (o: Partial<ClaywareObjectWithChildren>): ClaywareObjectWithChildren =>
  ({ id: o.name ?? 'x', name: 'x', type: null, due_date: null, lead_id: null, order_index: 0, created_at: null, updated_at: null, elements: [], ...o }) as ClaywareObjectWithChildren;

const display = (d: Partial<ListDisplay>): ListDisplay => ({ groupBy: 'none', orderBy: 'manual', orderDir: 'asc', ...d });

describe('stageStatus', () => {
  it('reads the earlier stage names as the stage they became', () => {
    expect(stageStatus('planned')).toBe('todo');
    expect(stageStatus('completed')).toBe('done');
    expect(stageStatus(undefined)).toBe('backlog');
  });
});

describe('applyObjectFilter', () => {
  const a = obj({ name: 'Alpha', work_stage: 'in_progress', type: 'Bug', lead_id: 'w1', due_date: '2026-12-10' });
  const b = obj({ name: 'Beta', work_stage: 'completed', due_date: null });
  it('keeps what matches the stage, type, Lead and name', () => {
    expect(applyObjectFilter([a, b], { ...DEFAULT_FILTER, status: ['done'] })).toEqual([b]);
    expect(applyObjectFilter([a, b], { ...DEFAULT_FILTER, types: ['Bug'] })).toEqual([a]);
    expect(applyObjectFilter([a, b], { ...DEFAULT_FILTER, assigneeWorkerIds: ['w1'] })).toEqual([a]);
    expect(applyObjectFilter([a, b], { ...DEFAULT_FILTER, query: 'bet' })).toEqual([b]);
  });
  it('drops undated Objects once a due range is set', () => {
    expect(applyObjectFilter([a, b], { ...DEFAULT_FILTER, dueFrom: '2026-12-01', dueTo: '2026-12-31' })).toEqual([a]);
    expect(applyObjectFilter([a, b], { ...DEFAULT_FILTER, dueTo: '2026-12-01' })).toEqual([]);
  });
});

describe('orderRows', () => {
  const rows = [obj({ name: 'b', due_date: null }), obj({ name: 'c', due_date: '2026-01-02' }), obj({ name: 'a', due_date: '2026-01-01' })];
  it('orders by name either way', () => {
    expect(orderRows(rows, display({ orderBy: 'title' })).map((r) => r.name)).toEqual(['a', 'b', 'c']);
    expect(orderRows(rows, display({ orderBy: 'title', orderDir: 'desc' })).map((r) => r.name)).toEqual(['c', 'b', 'a']);
  });
  it('puts undated rows last by due date, whichever way', () => {
    expect(orderRows(rows, display({ orderBy: 'due' })).map((r) => r.name)).toEqual(['a', 'c', 'b']);
    expect(orderRows(rows, display({ orderBy: 'due', orderDir: 'desc' })).map((r) => r.name)).toEqual(['c', 'a', 'b']);
  });
});

describe('bandObjects', () => {
  it('bands by stage in the stages’ order', () => {
    const rows = [obj({ name: 'd', work_stage: 'completed' }), obj({ name: 'p', work_stage: 'in_progress' })];
    expect(bandObjects(rows, 'status', STATUS_ORDER).map((b) => b.key)).toEqual(['in_progress', 'done']);
  });
  it('puts Objects with no type last', () => {
    const rows = [obj({ name: 'n', type: null }), obj({ name: 'z', type: 'Zeta' }), obj({ name: 'a', type: 'Alpha' })];
    expect(bandObjects(rows, 'type', STATUS_ORDER).map((b) => b.key)).toEqual(['Alpha', 'Zeta', '']);
  });
});

describe('applyPortfolioFilter', () => {
  const p1 = { name: 'Phase1', work_stage: 'backlog', created_by: 'u1' };
  const p2 = { name: 'Launch', work_stage: 'done', created_by: 'u2' };
  it('reads the Lead filter’s Workers as the users who made the Portfolios', () => {
    expect(applyPortfolioFilter([p1, p2], { ...DEFAULT_FILTER, assigneeWorkerIds: ['w2'] }, new Map([['w2', 'u2']]))).toEqual([p2]);
    expect(applyPortfolioFilter([p1, p2], { ...DEFAULT_FILTER, status: ['backlog'] }, new Map())).toEqual([p1]);
  });
});
