import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Worker } from '@/types/database';

const fixture = vi.hoisted(() => ({
  rows: {} as Record<string, Record<string, unknown>[]>,
  failures: new Set<string>(),
  missing: new Set<string>(),
  calls: [] as { resource: string; count?: string; start: number; signal?: AbortSignal; args?: Record<string, unknown> }[],
  onRpc: null as (() => void) | null,
}));

vi.mock('@/lib/supabase', () => {
  const read = (resource: string, args?: Record<string, unknown>, options?: { count?: string }) => {
    const filters: ((row: Record<string, unknown>) => boolean)[] = [];
    const order: string[] = [];
    const call = { resource, args, count: options?.count, start: 0, signal: undefined as AbortSignal | undefined };
    let end = 499;
    const query = {
      select(_columns: string, selectOptions?: { count?: string }) { call.count = selectOptions?.count; return query; },
      eq(column: string, value: unknown) { filters.push((row) => row[column] === value); return query; },
      in(column: string, values: unknown[]) { filters.push((row) => values.includes(row[column])); return query; },
      is(column: string, value: unknown) { filters.push((row) => (row[column] ?? null) === value); return query; },
      order(column: string) { order.push(column); return query; },
      range(from: number, to: number) { call.start = from; end = to; return query; },
      abortSignal(signal: AbortSignal) { call.signal = signal; return query; },
      then(resolve: (value: unknown) => unknown) {
        fixture.calls.push(call);
        if (args) fixture.onRpc?.();
        if (fixture.missing.has(resource)) return Promise.resolve(resolve({ data: null, count: null, error: { code: 'PGRST202', message: 'no such function' } }));
        if (call.signal?.aborted || fixture.failures.has(resource)) return Promise.resolve(resolve({
          data: null, count: null, error: { message: call.signal?.aborted ? 'request aborted' : 'read failed' },
        }));
        const rows = (fixture.rows[resource] ?? [])
          .filter((row) => filters.every((filter) => filter(row)))
          .sort((a, b) => order.reduce((comparison, column) => comparison || String(a[column]).localeCompare(String(b[column])), 0));
        // Exercise exact counts when the server cap is lower than the page request.
        return Promise.resolve(resolve({
          data: rows.slice(call.start, Math.min(end + 1, call.start + 1)),
          count: call.count === 'exact' ? rows.length : null, error: null,
        }));
      },
    };
    return query;
  };
  return { supabase: { from: read, rpc: read } };
});

import { fetchTeamRoster } from '@/hooks/useTeamRoster';
import { buildTeamRoster } from '@/Function/team/teamRoster';

const OBJECT_RPC = 'get_space_guest_object_members';
const DOMAIN_RPC = 'get_space_guest_domain_members';
const worker = (id: string, userId: string) => ({
  id, name: id, user_id: userId, object_id: null, activity_space_id: null, type: 'human', display_id: null,
  seq_number: null, role: null, email: null, avatar_url: null, ai_model: null,
  ai_config: null, status: 'active', capacity_hours_per_day: null, created_at: null, updated_at: null,
} satisfies Worker);
const objectGuest = (userId: string, objectId = 'object', role = 'member') => ({ user_id: userId, object_id: objectId, object_name: 'Work', object_role: role });
const domainGuest = (userId: string, domainId = 'domain', role = 'member') => ({ user_id: userId, domain_id: domainId, domain_name: 'Operations', domain_role: role });

describe('Team reads', () => {
  beforeEach(() => {
    fixture.calls = [];
    fixture.failures.clear();
    fixture.missing.clear();
    fixture.onRpc = null;
    fixture.rows = {
      activity_space_members: [{ user_id: 'viewer', role: 'member', activity_space_id: 'space' }, { user_id: 'elsewhere', role: 'owner', activity_space_id: 'outside' }],
      objects: [{ id: 'in-domain', name: 'A', activity_space_id: 'space', domain_id: 'domain' }, { id: 'free', name: 'B', activity_space_id: 'space', domain_id: null },
        { id: 'outside', name: 'C', activity_space_id: 'outside' }, { id: 'archived', name: 'D', activity_space_id: 'space', archived_at: 'then' }],
      [OBJECT_RPC]: [objectGuest('guest')],
      [DOMAIN_RPC]: [],
      workers: [worker('idle-guest', 'guest'), worker('outside-worker', 'elsewhere')],
    };
  });

  it('reads the Space’s Objects, in a Domain or not', async () => {
    const source = await fetchTeamRoster('space', new AbortController().signal);
    expect(source.objects.map((row) => row.id)).toEqual(['free', 'in-domain']);
  });

  it('hydrates an idle guest of an Object', async () => {
    const signal = new AbortController().signal;
    const source = await fetchTeamRoster('space', signal);
    expect(buildTeamRoster(source, 'viewer')).toMatchObject([{
      worker: { id: 'idle-guest' }, isMember: true, membership: 'Guest access', activeElements: [], canManage: false,
    }]);
    expect(source.workers.map((row) => row.id)).toEqual(['idle-guest']);
    expect(fixture.calls.find((call) => call.resource === OBJECT_RPC)).toMatchObject({
      args: { p_space_id: 'space' }, signal, count: 'exact',
    });
  });

  it('adds those let in through a Domain, each person once, whatever their role there', async () => {
    fixture.rows[DOMAIN_RPC] = [domainGuest('guest', 'domain', 'admin'), domainGuest('second', 'domain', 'viewer')];
    fixture.rows.workers.push(worker('second-worker', 'second'));
    const source = await fetchTeamRoster('space', new AbortController().signal);
    expect(buildTeamRoster(source, 'viewer').map((entry) => entry.worker.id)).toEqual(['idle-guest', 'second-worker']);
    source.spaceMembers[0].role = 'owner';
    expect(buildTeamRoster(source, 'viewer').every((entry) => entry.canManage)).toBe(true);
    expect(fixture.calls.filter((call) => call.resource === DOMAIN_RPC).map((call) => call.start)).toEqual([0, 1]);
  });

  it('has no guests of Objects to show where the database does not know them yet', async () => {
    fixture.missing.add(OBJECT_RPC);
    fixture.rows[DOMAIN_RPC] = [domainGuest('guest')];
    const source = await fetchTeamRoster('space', new AbortController().signal);
    expect(source.guests).toEqual([{ user_id: 'guest', viewer: false }]);
  });

  it('fails rather than return an incomplete roster when a guest read fails', async () => {
    fixture.failures.add(OBJECT_RPC);
    await expect(fetchTeamRoster('space', new AbortController().signal)).rejects.toThrow('Unable to read Object guests: read failed');
    fixture.failures.clear();
    fixture.failures.add(DOMAIN_RPC);
    await expect(fetchTeamRoster('space', new AbortController().signal)).rejects.toThrow('Unable to read Domain guests: read failed');
  });

  it('passes cancellation to the guest reads', async () => {
    const controller = new AbortController();
    fixture.onRpc = () => controller.abort();
    await expect(fetchTeamRoster('space', controller.signal)).rejects.toThrow('request aborted');
    expect(fixture.calls.find((call) => call.resource === DOMAIN_RPC)?.signal).toBe(controller.signal);
  });
});
