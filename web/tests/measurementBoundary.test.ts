import { describe, expect, it } from 'vitest';

// P-22 §2: the measurement boundary. Ordinary MCP use creates no run
// and writes no events; a measurement exists only because someone
// opened one for a case, and calls join it only by presenting its
// token. These tests pin the boundary at its pieces: the meta
// extraction (protocol), the token lifecycle (runMeasurement), and
// the case aggregation a verdict is judged from (runEvidence).

const protocol = await import(new URL('../../supabase/functions/clayware-mcp/protocol.ts', import.meta.url).pathname) as unknown as {
  measurementOf: (params: Record<string, unknown>) => { measurement?: { run_id: string; token: string }; args: Record<string, unknown> };
};
const measure = await import(new URL('../../supabase/functions/_shared/activity/runMeasurement.ts', import.meta.url).pathname) as unknown as {
  beginMeasuredRun: (userDb: unknown, admin: unknown, actor: { userId: string }, args: Record<string, unknown>) => Promise<{ ok: boolean; error?: string; data?: { run_id: string; token: string; reused?: boolean } }>;
  endMeasuredRun: (userDb: unknown, admin: unknown, actor: { userId: string }, args: Record<string, unknown>) => Promise<{ ok: boolean; error?: string; data?: Record<string, unknown> }>;
  verifyMeasurementToken: (admin: unknown, runId: string, token: string) => Promise<boolean>;
  recordMeasurementBadToken: (admin: unknown, runId: string) => Promise<void>;
};
const evidence = await import(new URL('../../supabase/functions/_shared/activity/runEvidence.ts', import.meta.url).pathname) as unknown as {
  runRunEvidenceTool: (db: unknown, name: string, args: Record<string, unknown>, actor: { userId: string }) => Promise<{ ok: boolean; error?: string; data?: Record<string, unknown> }>;
};
const eventsMod = await import(new URL('../../supabase/functions/_shared/activity/runEvents.ts', import.meta.url).pathname) as unknown as {
  resetRunEventSeqCache: () => void;
};

// ── A minimal in-memory PostgREST fake (the runEvents suite's shape) ──
type Row = Record<string, unknown>;

function fakeDb(seed: Record<string, Row[]>) {
  const store: Record<string, Row[]> = {};
  for (const [k, v] of Object.entries(seed)) store[k] = v.map((r) => ({ ...r }));
  let counter = 0;
  class QB {
    table: string;
    mode = 'select';
    filters: { k: string; op: string; v: unknown }[] = [];
    row: Row | null = null;
    patch: Row | null = null;
    ord: { k: string; asc: boolean } | null = null;
    lim: number | null = null;
    countHead = false;
    constructor(table: string) { this.table = table; }
    rows() { return (store[this.table] ??= []); }
    select(_cols?: string, opts?: { count?: string; head?: boolean }) {
      if (this.mode === 'select' && opts?.head) this.countHead = true;
      return this;
    }
    insert(row: Row) { this.mode = 'insert'; this.row = row; return this; }
    upsert(row: Row) { this.mode = 'upsert'; this.row = row; return this; }
    update(patch: Row) { this.mode = 'update'; this.patch = patch; return this; }
    delete() { this.mode = 'delete'; return this; }
    eq(k: string, v: unknown) { this.filters.push({ k, op: 'eq', v }); return this; }
    lt(k: string, v: unknown) { this.filters.push({ k, op: 'lt', v }); return this; }
    lte(k: string, v: unknown) { this.filters.push({ k, op: 'lte', v }); return this; }
    gte(k: string, v: unknown) { this.filters.push({ k, op: 'gte', v }); return this; }
    in(k: string, v: unknown) { this.filters.push({ k, op: 'in', v }); return this; }
    is(k: string, v: unknown) { this.filters.push({ k, op: 'is', v }); return this; }
    not(k: string, _op: string, v: unknown) { this.filters.push({ k, op: 'not-is', v }); return this; }
    order(k: string, o?: { ascending?: boolean }) { this.ord = { k, asc: o?.ascending !== false }; return this; }
    limit(n: number) { this.lim = n; return this; }
    match(r: Row): boolean {
      return this.filters.every((f) => {
        const val = r[f.k];
        if (f.op === 'eq') return val === f.v;
        if (f.op === 'lt') return String(val) < String(f.v);
        if (f.op === 'lte') return String(val) <= String(f.v);
        if (f.op === 'gte') return String(val) >= String(f.v);
        if (f.op === 'in') return (f.v as unknown[]).includes(val);
        if (f.op === 'is') return val === f.v || (f.v === null && val == null);
        if (f.op === 'not-is') return !(val === f.v || (f.v === null && val == null));
        return true;
      });
    }
    exec(): { data: unknown; error: null; count?: number } {
      if (this.mode === 'insert' || this.mode === 'upsert') {
        const row = { id: `row-${++counter}`, ...(this.row as Row) };
        if (this.mode === 'upsert') {
          const pk = (this.row as Row).run_id ?? (this.row as Row).id;
          const at = this.rows().findIndex((r) => (r.run_id ?? r.id) === pk);
          if (at >= 0) { this.rows()[at] = { ...this.rows()[at], ...(this.row as Row) }; return { data: null, error: null }; }
        }
        this.rows().push(row);
        return { data: null, error: null };
      }
      if (this.mode === 'update') {
        for (const r of this.rows()) if (this.match(r)) Object.assign(r, this.patch);
        return { data: null, error: null };
      }
      if (this.mode === 'delete') {
        store[this.table] = this.rows().filter((r) => !this.match(r));
        return { data: null, error: null };
      }
      let out = this.rows().filter((r) => this.match(r));
      if (this.countHead) return { data: null, error: null, count: out.length };
      if (this.ord) {
        const { k, asc } = this.ord;
        const cmp = (a: Row, b: Row) => {
          const x = a[k]; const y = b[k];
          if (typeof x === 'number' && typeof y === 'number') return x - y;
          return String(x) < String(y) ? -1 : String(x) > String(y) ? 1 : 0;
        };
        out = [...out].sort((a, b) => cmp(a, b) * (asc ? 1 : -1));
      }
      if (this.lim !== null) out = out.slice(0, this.lim);
      return { data: out, error: null };
    }
    then(res: (v: { data: unknown; error: null; count?: number }) => unknown) {
      return Promise.resolve(this.exec()).then(res);
    }
    async maybeSingle() {
      const { data } = this.exec();
      const rows = (data as Row[] | null) ?? [];
      return { data: this.mode === 'select' ? (rows[0] ?? null) : null, error: null };
    }
    async single() {
      if (this.mode === 'insert' || this.mode === 'upsert') {
        const row = { id: `row-${++counter}`, ...(this.row as Row) };
        this.rows().push(row);
        return { data: row, error: null };
      }
      const { data } = this.exec();
      const rows = (data as Row[] | null) ?? [];
      return { data: rows[0] ?? null, error: null };
    }
  }
  return { from: (t: string) => new QB(t), store };
}

const OWNER = { userId: 'owner-1' };
const MEMBER = { userId: 'member-1' };

function seedWorld() {
  const userDb = fakeDb({
    objects: [{ id: 'obj-tc', prefix: 'TC', activity_space_id: 'space-1' }],
    elements: [{ id: 'el-tc1', object_id: 'obj-tc', display_id: 'ELE_TC-001' }],
    activity_space_members: [
      { activity_space_id: 'space-1', user_id: 'owner-1', role: 'owner' },
      { activity_space_id: 'space-1', user_id: 'member-1', role: 'member' },
    ],
  });
  const admin = fakeDb({
    agent_runs: [], run_events: [], run_measurement_tokens: [],
    elements: [{ id: 'el-tc1', object_id: 'obj-tc', display_id: 'ELE_TC-001' }],
    objects: [{ id: 'obj-tc', prefix: 'TC' }],
    activity_spaces: [{ id: 'space-1', log_verbosity: 'standard', log_retention_days: 90, log_summary_notify: true }],
  });
  return { userDb, admin };
}

describe('measurementOf (the protocol boundary)', () => {
  it('no meta: the call is ordinary — no measurement, arguments untouched', () => {
    const r = protocol.measurementOf({ name: 'getElement', arguments: { id: 'x' } });
    expect(r.measurement).toBeUndefined();
    expect(r.args).toEqual({ id: 'x' });
  });

  it('_meta.measurement is honoured', () => {
    const r = protocol.measurementOf({ arguments: { id: 'x' }, _meta: { measurement: { run_id: 'r1', token: 't1' } } });
    expect(r.measurement).toEqual({ run_id: 'r1', token: 't1' });
    expect(r.args).toEqual({ id: 'x' });
  });

  it('an _measurement argument is honoured and stripped before the tool sees it', () => {
    const r = protocol.measurementOf({ arguments: { id: 'x', _measurement: { run_id: 'r1', token: 't1' } } });
    expect(r.measurement).toEqual({ run_id: 'r1', token: 't1' });
    expect(r.args).toEqual({ id: 'x' });
  });

  it('a malformed meta is no meta', () => {
    const r = protocol.measurementOf({ arguments: {}, _meta: { measurement: { run_id: 5 } } });
    expect(r.measurement).toBeUndefined();
  });
});

describe('beginMeasuredRun / endMeasuredRun', () => {
  it('opens a run for a real case, keeps only the token’s hash, and files the open', async () => {
    eventsMod.resetRunEventSeqCache();
    const { userDb, admin } = seedWorld();
    const r = await measure.beginMeasuredRun(userDb, admin, OWNER, { case_id: 'TC-001' });
    expect(r.ok).toBe(true);
    const runId = r.data!.run_id;
    const token = r.data!.token;
    const run = admin.store.agent_runs.find((x) => x.id === runId);
    expect(run).toMatchObject({ mode: 'measure', status: 'running', element_id: 'el-tc1', activity_space_id: 'space-1' });
    const stored = admin.store.run_measurement_tokens.find((x) => x.run_id === runId);
    expect(stored).toBeDefined();
    expect(stored!.token_hash).not.toBe(token);
    expect(String(stored!.token_hash)).toHaveLength(64);
    expect(JSON.stringify(admin.store)).not.toContain(token);
    const kinds = admin.store.run_events.map((e) => e.kind);
    expect(kinds).toContain('run_started');
    expect(kinds).toContain('measurement_opened');
    expect(await measure.verifyMeasurementToken(admin, runId, token)).toBe(true);
    expect(await measure.verifyMeasurementToken(admin, runId, 'wrong-token')).toBe(false);
  });

  it('a non-owner cannot open one; an unknown case cannot be measured', async () => {
    const { userDb, admin } = seedWorld();
    expect((await measure.beginMeasuredRun(userDb, admin, MEMBER, { case_id: 'TC-001' })).ok).toBe(false);
    expect((await measure.beginMeasuredRun(userDb, admin, OWNER, { case_id: 'TC-999' })).ok).toBe(false);
    expect(admin.store.agent_runs).toHaveLength(0);
  });

  it('a second begin reuses the open run and rotates the token', async () => {
    eventsMod.resetRunEventSeqCache();
    const { userDb, admin } = seedWorld();
    const first = await measure.beginMeasuredRun(userDb, admin, OWNER, { case_id: 'TC-001' });
    const second = await measure.beginMeasuredRun(userDb, admin, OWNER, { case_id: 'TC-001' });
    expect(second.data!.run_id).toBe(first.data!.run_id);
    expect(second.data!.reused).toBe(true);
    expect(await measure.verifyMeasurementToken(admin, first.data!.run_id, first.data!.token)).toBe(false);
    expect(await measure.verifyMeasurementToken(admin, first.data!.run_id, second.data!.token)).toBe(true);
    expect(admin.store.agent_runs.filter((x) => x.mode === 'measure')).toHaveLength(1);
  });

  it('end closes the run, kills the token, and files the close with its reason', async () => {
    eventsMod.resetRunEventSeqCache();
    const { userDb, admin } = seedWorld();
    const begun = await measure.beginMeasuredRun(userDb, admin, OWNER, { case_id: 'TC-001' });
    const runId = begun.data!.run_id;
    const ended = await measure.endMeasuredRun(userDb, admin, OWNER, { run_id: runId });
    expect(ended.ok).toBe(true);
    expect(admin.store.agent_runs.find((x) => x.id === runId)!.status).toBe('completed');
    expect(admin.store.run_measurement_tokens.find((x) => x.run_id === runId)).toBeUndefined();
    const closed = admin.store.run_events.find((e) => e.kind === 'measurement_closed');
    expect(closed!.payload).toMatchObject({ close_reason: 'explicit', case_id: 'TC-001' });
    expect(admin.store.run_events.some((e) => e.kind === 'run_finished')).toBe(true);
  });

  it('a bad-token call leaves its failure on the measurement run', async () => {
    eventsMod.resetRunEventSeqCache();
    const { userDb, admin } = seedWorld();
    const begun = await measure.beginMeasuredRun(userDb, admin, OWNER, { case_id: 'TC-001' });
    await measure.recordMeasurementBadToken(admin, begun.data!.run_id);
    const failure = admin.store.run_events.find((e) => e.kind === 'failure');
    expect(failure).toBeDefined();
    expect(failure!.error_class).toBe('key');
    expect(failure!.payload).toMatchObject({ reason: 'bad_measurement_token' });
  });
});

describe('getCaseEvidence (the aggregation a verdict is judged from)', () => {
  it('sums Clay-side cost and lists verdicts, asserting no pass/fail itself', async () => {
    const db = fakeDb({
      objects: [{ id: 'obj-tc', prefix: 'TC' }],
      elements: [{ id: 'el-tc1', object_id: 'obj-tc', display_id: 'ELE_TC-001' }],
      agent_runs: [
        { id: 'run-a', element_id: 'el-tc1', mode: 'measure', status: 'completed', cost_usd: 0.5, verdict: { result: 'pass' }, created_at: '2026-11-30T00:00:00Z' },
        { id: 'run-b', element_id: 'el-tc1', mode: 'execute', status: 'completed', cost_usd: 0.25, verdict: { result: 'fail' }, created_at: '2026-11-30T01:00:00Z' },
        { id: 'run-c', element_id: 'other', mode: 'execute', status: 'completed', cost_usd: 9, verdict: null, created_at: '2026-11-30T02:00:00Z' },
      ],
    });
    const r = await evidence.runRunEvidenceTool(db, 'getCaseEvidence', { case_id: 'TC-001' }, OWNER);
    expect(r.ok).toBe(true);
    const data = r.data as { totals: { runs: number; cost_usd: number; cost_scope: string }; verdicts: { run_id: string; result: string | null }[] };
    expect(data.totals).toMatchObject({ runs: 2, cost_usd: 0.75, cost_scope: 'clay-side' });
    expect(data.verdicts).toEqual([
      { run_id: 'run-a', result: 'pass' },
      { run_id: 'run-b', result: 'fail' },
    ]);
  });

  it('an unknown case aggregates to nothing, not to an error', async () => {
    const db = fakeDb({ objects: [{ id: 'obj-tc', prefix: 'TC' }], elements: [], agent_runs: [] });
    const r = await evidence.runRunEvidenceTool(db, 'getCaseEvidence', { case_id: 'TC-999' }, OWNER);
    expect(r.ok).toBe(true);
    expect((r.data as { totals: { runs: number } }).totals.runs).toBe(0);
  });
});
