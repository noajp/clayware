import { describe, expect, it } from 'vitest';

// The connection-ask writer and fold (supabase/functions/_shared/
// connectionAsks.ts), loaded by URL the way the repo loads every
// _shared module into Vitest. These tests pin the find-or-create
// convergence and the derived resolution against a small in-memory
// Supabase stand-in: one open ask per (Space, folded name), refreshed
// — never stacked — by a repeat proposal, and "resolved" read off
// the live connections, never stored.
const core = await import(new URL('../../supabase/functions/_shared/connectionAsks.ts', import.meta.url).pathname) as unknown as {
  ensureConnectionAsk: (admin: unknown, args: Record<string, unknown>) => Promise<{ ask: Record<string, unknown>; created: boolean } | null>;
  recordConnectionAsk: (admin: unknown, args: Record<string, unknown>) => Promise<{ ask: Record<string, unknown>; created: boolean } | null>;
  connectionAskOpen: (ask: Record<string, unknown>, rows: Record<string, unknown>[], now?: Date) => boolean;
  liveConnectionAsks: (asks: Record<string, unknown>[], rows: Record<string, unknown>[], now?: Date) => { ask: Record<string, unknown>; kind: string }[];
};
const { ensureConnectionAsk, recordConnectionAsk, connectionAskOpen, liveConnectionAsks } = core;

const FUTURE = '2999-01-01T00:00:00.000Z';
const PAST = '2000-01-01T00:00:00.000Z';

type Row = Record<string, unknown>;

function makeAdmin(state: Record<string, Row[]>, hooks: { onInsert?: (table: string, payload: Row) => { code: string } | null } = {}) {
  function table(name: string) {
    const rows = () => (state[name] ??= []);
    let op: 'select' | 'update' | 'insert' = 'select';
    let payload: Row | null = null;
    let single = false;
    const filters: [string, unknown][] = [];
    const b: Record<string, unknown> = {
      select: () => b,
      eq: (c: string, v: unknown) => { filters.push([c, v]); return b; },
      in: () => b,
      order: () => b,
      limit: () => b,
      maybeSingle: () => { single = true; return b; },
      single: () => { single = true; return b; },
      update: (p: Row) => { op = 'update'; payload = p; return b; },
      insert: (p: Row) => { op = 'insert'; payload = p; return b; },
      then: (resolve: (v: unknown) => void) => {
        const match = (r: Row) => filters.every(([c, v]) => r[c] === v);
        if (op === 'update') {
          const found = rows().filter(match);
          for (const r of found) Object.assign(r, payload);
          resolve({ data: single ? (found[0] ?? null) : null, error: null });
        } else if (op === 'insert') {
          const failure = hooks.onInsert?.(name, payload ?? {});
          if (failure) { resolve({ data: null, error: failure }); return; }
          const defaults: Row = name === 'connection_asks' ? { status: 'pending' } : {};
          const row: Row = { id: `row-${rows().length + 1}`, created_at: new Date().toISOString(), ...defaults, ...(payload ?? {}) };
          rows().push(row);
          resolve({ data: row, error: null });
        } else {
          const found = rows().filter(match);
          resolve({ data: single ? (found[0] ?? null) : found, error: null });
        }
      },
    };
    return b;
  }
  return { from: (n: string) => table(n) };
}

const askArgs = (over: Row = {}): Row => ({
  spaceId: 'sp-1', name: 'Slack', presetKey: 'slack', integrationId: 'int-1',
  needKind: 'missing', waitingFor: '週次レポートを送る', entry: 'external', requestedBy: 'u-1', ...over,
});

describe('ensureConnectionAsk', () => {
  it('creates one pending ask, keyed by the folded name, with a 30-day life', async () => {
    const state: Record<string, Row[]> = { connection_asks: [] };
    const got = await ensureConnectionAsk(makeAdmin(state), askArgs({ name: 'Google Drive' }));
    expect(got?.created).toBe(true);
    expect(state.connection_asks).toHaveLength(1);
    const ask = state.connection_asks[0];
    expect(ask.name_key).toBe('googledrive');
    expect(ask.status).toBe('pending');
    expect(ask.waiting_for).toBe('週次レポートを送る');
    const ttlMs = new Date(ask.expires_at as string).getTime() - Date.now();
    expect(ttlMs).toBeGreaterThan(29 * 24 * 3600 * 1000);
    expect(ttlMs).toBeLessThan(31 * 24 * 3600 * 1000);
  });

  it('a repeat proposal refreshes the standing ask instead of stacking a second', async () => {
    const state: Record<string, Row[]> = { connection_asks: [] };
    const admin = makeAdmin(state);
    await ensureConnectionAsk(admin, askArgs());
    const got = await ensureConnectionAsk(admin, askArgs({ waitingFor: '別の仕事が待っている', entry: 'panel', requestedBy: 'u-2' }));
    expect(got?.created).toBe(false);
    expect(state.connection_asks).toHaveLength(1);
    const ask = state.connection_asks[0];
    expect(ask.waiting_for).toBe('別の仕事が待っている');
    expect(ask.entry).toBe('panel');
    expect(ask.requested_by).toBe('u-2');
  });

  it('a lapsed ask revived by a fresh proposal counts as created', async () => {
    const state: Record<string, Row[]> = {
      connection_asks: [{ id: 'ask-old', activity_space_id: 'sp-1', name: 'Slack', name_key: 'slack', preset_key: 'slack', integration_id: null, need_kind: 'missing', waiting_for: '古い仕事', entry: 'external', requested_by: 'u-1', status: 'pending', expires_at: PAST, created_at: PAST, updated_at: PAST }],
    };
    const got = await ensureConnectionAsk(makeAdmin(state), askArgs());
    expect(got?.created).toBe(true);
    expect(got?.ask.id).toBe('ask-old');
    expect(state.connection_asks).toHaveLength(1);
    expect(new Date(state.connection_asks[0].expires_at as string).getTime()).toBeGreaterThan(Date.now());
  });

  it('a lost insert race converges on the winner’s row', async () => {
    const state: Record<string, Row[]> = { connection_asks: [] };
    let raced = false;
    const admin = makeAdmin(state, {
      onInsert: () => {
        if (raced) return null;
        raced = true;
        // The concurrent proposal's row lands as ours is refused.
        state.connection_asks.push({ id: 'ask-winner', activity_space_id: 'sp-1', name: 'Slack', name_key: 'slack', preset_key: 'slack', integration_id: null, need_kind: 'missing', waiting_for: '勝者の仕事', entry: 'panel', requested_by: 'u-9', status: 'pending', expires_at: FUTURE, created_at: PAST, updated_at: PAST });
        return { code: '23505' };
      },
    });
    const got = await ensureConnectionAsk(admin, askArgs());
    expect(got?.created).toBe(false);
    expect(got?.ask.id).toBe('ask-winner');
    expect(state.connection_asks).toHaveLength(1);
    expect(state.connection_asks[0].waiting_for).toBe('週次レポートを送る');
  });
});

describe('recordConnectionAsk — the owners hear about a new ask once', () => {
  it('notifies every owner on creation, and stays silent on a refresh', async () => {
    const state: Record<string, Row[]> = {
      connection_asks: [],
      activity_space_members: [
        { activity_space_id: 'sp-1', user_id: 'owner-1', role: 'owner' },
        { activity_space_id: 'sp-1', user_id: 'owner-2', role: 'owner' },
        { activity_space_id: 'sp-1', user_id: 'member-1', role: 'member' },
      ],
      notifications: [],
    };
    const admin = makeAdmin(state);
    await recordConnectionAsk(admin, askArgs());
    expect(state.notifications).toHaveLength(2);
    expect(state.notifications.map((n) => n.recipient_id).sort()).toEqual(['owner-1', 'owner-2']);
    expect(state.notifications[0].title).toBe('Slack');
    expect(state.notifications[0].body).toContain('週次レポートを送る');
    await recordConnectionAsk(admin, askArgs({ waitingFor: '別の仕事' }));
    expect(state.notifications).toHaveLength(2);
  });
});

describe('the live fold — resolution is derived, never stored', () => {
  const ask = (over: Row = {}): Row => ({
    name: 'Slack', status: 'pending', expires_at: FUTURE, ...over,
  });
  const row = (over: Row = {}): Row => ({
    name: 'Slack', preset: 'slack', enabled: true, last_test: { ok: true, code: 'connected' }, ...over,
  });

  it('stands while the name is missing, and clears when the connection lands', () => {
    expect(connectionAskOpen(ask(), [])).toBe(true);
    expect(connectionAskOpen(ask(), [row()])).toBe(false);
  });

  it('a row whose latest test failed keeps the ask standing, as a reauth', () => {
    const failed = row({ last_test: { ok: false, code: 'oauth_expired' } });
    expect(connectionAskOpen(ask(), [failed])).toBe(true);
    expect(liveConnectionAsks([ask()], [failed]).map((l) => l.kind)).toEqual(['reauth']);
    expect(liveConnectionAsks([ask()], []).map((l) => l.kind)).toEqual(['missing']);
  });

  it('a dismissed or lapsed ask never stands', () => {
    expect(connectionAskOpen(ask({ status: 'dismissed' }), [])).toBe(false);
    expect(connectionAskOpen(ask({ expires_at: PAST }), [])).toBe(false);
    expect(liveConnectionAsks([ask({ status: 'dismissed' }), ask({ name: 'Linear' })], []).map((l) => l.ask.name)).toEqual(['Linear']);
  });
});
