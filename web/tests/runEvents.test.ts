import { describe, expect, it } from 'vitest';

// P-22: the mechanical action log's writer and summariser
// (supabase/functions/_shared/activity/runEvents.ts). The log's worth is
// exactly what it refuses to hold — a raw value, a secret's length,
// a model's words — so most of these tests are about absence: the
// canary is placed, and the record is searched for it.

const mod = await import(new URL('../../supabase/functions/_shared/activity/runEvents.ts', import.meta.url).pathname) as unknown as {
  summarizeArgs: (input: Record<string, unknown>, schema?: unknown, depth?: number) => Promise<Record<string, unknown>>;
  renderArgsSummary: (input: Record<string, unknown>, schema?: unknown, depth?: number) => string;
  errorClassOf: (text: string | null | undefined) => string;
  scrubbedExcerpt: (text: string | null | undefined, maxLen?: number) => string | null;
  recordRunEvent: (admin: unknown, input: Record<string, unknown>) => Promise<void>;
  recordRunStarted: (admin: unknown, run: Record<string, unknown>, entry: string) => Promise<void>;
  makeRunEventSink: (admin: unknown, run: Record<string, unknown>, schemaOf?: (name: string) => unknown) => {
    toolCall: (call: { id: string; name: string; input: Record<string, unknown> }) => Promise<void>;
    toolResult: (call: { id: string; name: string; input: Record<string, unknown> }, outcome: { isError: boolean; content?: string }) => Promise<void>;
  };
  renderRunSummary: (r: Record<string, unknown>) => string;
  resetRunEventSeqCache: () => void;
  SCHEMA_VIOLATION_PREFIX: string;
};

// ── A minimal in-memory PostgREST fake ────────────────────────────────
type Row = Record<string, unknown>;

function fakeAdmin(seed: Record<string, Row[]>) {
  const store: Record<string, Row[]> = {};
  for (const [k, v] of Object.entries(seed)) store[k] = v.map((r) => ({ ...r }));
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
        const row = { id: `row-${this.rows().length + 1}`, ...(this.row as Row) };
        if (this.mode === 'upsert') {
          const pk = (this.row as Row).run_id ?? (this.row as Row).id;
          const at = this.rows().findIndex((r) => (r.run_id ?? r.id) === pk);
          if (at >= 0) { this.rows()[at] = { ...this.rows()[at], ...row }; return { data: null, error: null }; }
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
        const row = { id: `row-${this.rows().length + 1}`, ...(this.row as Row) };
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

const CANARY = 'CANARY-SECRET-VALUE-9f8e7d6c5b4a';

describe('summarizeArgs', () => {
  it('records shapes, lengths and hashes — never values', async () => {
    const s = await mod.summarizeArgs({ title: 'hello world, this is long', n: 3, ok: true, nothing: null });
    expect(s.title).toMatchObject({ t: 'string', len: 25 });
    expect(typeof (s.title as { hash?: string }).hash).toBe('string');
    expect((s.title as { hash?: string }).hash).toHaveLength(16);
    expect(s.n).toEqual({ t: 'number' });
    expect(s.ok).toEqual({ t: 'boolean' });
    expect(s.nothing).toEqual({ t: 'null' });
    expect(JSON.stringify(s)).not.toContain('hello world');
  });

  it('a short string gets no hash (a short value’s hash is a dictionary)', async () => {
    const s = await mod.summarizeArgs({ code: 'abc123' });
    expect(s.code).toEqual({ t: 'string', len: 6 });
  });

  it('a secret-shaped key is redacted whole: no length, no hash, no value', async () => {
    const s = await mod.summarizeArgs({ apiKey: CANARY, name: 'x' });
    expect(s.apiKey).toEqual({ t: 'redacted' });
    expect(JSON.stringify(s)).not.toContain(CANARY);
    expect(JSON.stringify(s)).not.toContain(String(CANARY.length));
  });

  it('token / password / authorization / credential keys redact too', async () => {
    const s = await mod.summarizeArgs({ access_token: CANARY, password: CANARY, authorization: CANARY, client_secret: CANARY });
    for (const k of ['access_token', 'password', 'authorization', 'client_secret']) expect(s[k]).toEqual({ t: 'redacted' });
    expect(JSON.stringify(s)).not.toContain(CANARY);
  });

  it('a schema property marked format:password redacts under an innocent name', async () => {
    const schema = { type: 'object', properties: { vault: { type: 'string', format: 'password' } } };
    const s = await mod.summarizeArgs({ vault: CANARY }, schema);
    expect(s.vault).toEqual({ t: 'redacted' });
  });

  it('depth 1 collapses a nested object; depth 2 expands one level', async () => {
    const input = { outer: { inner: 'a value long enough to hash', n: 1 } };
    const d1 = await mod.summarizeArgs(input, undefined, 1);
    expect(d1.outer).toEqual({ t: 'object', keys: {} });
    const d2 = await mod.summarizeArgs(input, undefined, 2);
    expect(d2.outer).toMatchObject({ t: 'object', keys: { inner: { t: 'string' }, n: { t: 'number' } } });
    expect(JSON.stringify(d2)).not.toContain('a value long enough');
  });

  it('arrays carry their length and, at depth 2, the first item’s shape', async () => {
    const input = { ids: ['aaaaaaaaaaaaaaaaaaaa', 'bb'] };
    expect((await mod.summarizeArgs(input, undefined, 1)).ids).toEqual({ t: 'array', len: 2 });
    expect((await mod.summarizeArgs(input, undefined, 2)).ids).toMatchObject({ t: 'array', len: 2, items: { t: 'string', len: 20 } });
  });

  it('renderArgsSummary (the step detail’s rendering) never carries a raw value', () => {
    const out = mod.renderArgsSummary({ apiKey: CANARY, note: 'an ordinary long note value' });
    expect(out).not.toContain(CANARY);
    expect(out).not.toContain('an ordinary long note value');
    expect(JSON.parse(out)).toMatchObject({ args: { apiKey: { t: 'redacted' }, note: { t: 'string' } } });
  });
});

describe('errorClassOf', () => {
  it('files the fixed vocabulary', () => {
    expect(mod.errorClassOf('429 Too Many Requests')).toBe('rate_limit');
    expect(mod.errorClassOf('401 Unauthorized: invalid api key')).toBe('key');
    expect(mod.errorClassOf('Your credit balance is too low')).toBe('balance');
    expect(mod.errorClassOf('529 overloaded')).toBe('overloaded');
    expect(mod.errorClassOf('request timed out')).toBe('timeout');
    expect(mod.errorClassOf(`${mod.SCHEMA_VIOLATION_PREFIX}（x）: y`)).toBe('schema_violation');
    expect(mod.errorClassOf('something entirely new')).toBe('unknown');
    expect(mod.errorClassOf(null)).toBe('unknown');
  });
});

describe('scrubbedExcerpt', () => {
  it('passes clean text, drops secret-shaped text whole', () => {
    expect(mod.scrubbedExcerpt('普通のステップ詳細です')).toBe('普通のステップ詳細です');
    expect(mod.scrubbedExcerpt(`api_key = ${CANARY}`)).toBeNull();
    expect(mod.scrubbedExcerpt(`Authorization: Bearer ${CANARY}`)).toBeNull();
    expect(mod.scrubbedExcerpt(null)).toBeNull();
  });
});

describe('the writer', () => {
  it('assigns a per-run monotonic seq, independently per run', async () => {
    mod.resetRunEventSeqCache();
    const fake = fakeAdmin({ run_events: [], agent_runs: [], activity_spaces: [] });
    for (let i = 0; i < 3; i++) {
      await mod.recordRunEvent(fake, { runId: 'run-1', spaceId: 'space-1', kind: 'tool_call', toolName: 'x' });
    }
    await mod.recordRunEvent(fake, { runId: 'run-2', spaceId: 'space-1', kind: 'tool_call', toolName: 'x' });
    const seqs = fake.store.run_events.filter((r) => r.run_id === 'run-1').map((r) => r.seq);
    expect(seqs).toEqual([0, 1, 2]);
    expect(fake.store.run_events.filter((r) => r.run_id === 'run-2').map((r) => r.seq)).toEqual([0]);
  });

  it('recordRunStarted lands once, however many slices claim the run', async () => {
    mod.resetRunEventSeqCache();
    const fake = fakeAdmin({
      run_events: [], agent_runs: [],
      elements: [{ id: 'el-1', display_id: 'ELE_TC-001', object_id: 'obj-tc' }],
      objects: [{ id: 'obj-tc', prefix: 'TC' }],
      activity_spaces: [],
    });
    const run = { id: 'run-9', activity_space_id: 'space-1', element_id: 'el-1', mode: 'execute' };
    await mod.recordRunStarted(fake, run, 'element');
    await mod.recordRunStarted(fake, run, 'continue');
    const started = fake.store.run_events.filter((r) => r.kind === 'run_started');
    expect(started).toHaveLength(1);
    expect(started[0].payload).toMatchObject({ entry: 'element', case_id: 'TC-001' });
  });

  it('a run outside any Space is skipped, not crashed on', async () => {
    mod.resetRunEventSeqCache();
    const fake = fakeAdmin({ run_events: [], agent_runs: [{ id: 'run-x', activity_space_id: null }] });
    await mod.recordRunEvent(fake, { runId: 'run-x', kind: 'tool_call', toolName: 'x' });
    expect(fake.store.run_events).toHaveLength(0);
  });
});

describe('the loop sink', () => {
  it('files a tool_call/tool_result pair, classifying a schema violation by its prefix', async () => {
    mod.resetRunEventSeqCache();
    const fake = fakeAdmin({
      run_events: [], agent_runs: [],
      activity_spaces: [{ id: 'space-1', log_verbosity: 'standard', log_retention_days: 90, log_summary_notify: true }],
    });
    const sink = mod.makeRunEventSink(fake, { id: 'run-1', activity_space_id: 'space-1' });
    const call = { id: 'c1', name: 'updateElement', input: { title: 'x' } };
    await sink.toolCall(call);
    await sink.toolResult(call, { isError: false });
    const bad = { id: 'c2', name: 'updateElement', input: {} };
    await sink.toolCall(bad);
    await sink.toolResult(bad, { isError: true, content: `${mod.SCHEMA_VIOLATION_PREFIX}（updateElement）: title: 必須です` });
    const kinds = fake.store.run_events.map((r) => `${r.kind}:${r.outcome ?? ''}`);
    expect(kinds).toEqual(['tool_call:', 'tool_result:ok', 'tool_call:', 'tool_result:schema_violation']);
    expect(fake.store.run_events[3].error_class).toBe('schema_violation');
    expect(typeof fake.store.run_events[1].duration_ms).toBe('number');
  });
});

describe('renderRunSummary', () => {
  it('is built from the tallies alone', () => {
    const text = mod.renderRunSummary({
      status: 'completed', durationMs: 125_000,
      tallies: { steps: 4, toolCalls: 7, failures: 1 },
      costUsd: 0.1234, verdictResult: 'pass', caseId: 'TC-001',
    });
    expect(text).toContain('ツール 7 回');
    expect(text).toContain('失敗 1 件');
    expect(text).toContain('$0.123');
    expect(text).toContain('検証: pass');
    expect(text).toContain('ケース: TC-001');
  });
});
