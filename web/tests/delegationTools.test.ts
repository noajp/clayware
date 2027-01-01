import { describe, expect, it } from 'vitest';

// The Agent handing work to Element runs (supabase/functions/_shared/delegationTools.ts)
// and reading the report back (runEvidence.ts runReportOf). In production the
// engine ran one Element in total while AI-assigned Elements waited for a person
// to press Start; these tests pin that the Agent starts a run the way a person's
// click does, never a second one beside an open run, and closes a run the
// engine did not take.

const del = await import(new URL('../../supabase/functions/_shared/delegationTools.ts', import.meta.url).pathname) as unknown as {
  START_RUNS_TOOL: { name: string; input_schema: { properties: { runs: { maxItems: number } } } };
  MAX_RUNS_PER_CALL: number;
  OPEN_RUN_STATUSES: readonly string[];
  parseStartRequests: (input: Record<string, unknown>) => { requests: { elementId: string; mode?: string; instruction?: string; weight?: string }[] } | { error: string };
  startElementRuns: (deps: unknown, requests: unknown[]) => Promise<{
    started: { elementId: string; runId: string; title: string; mode: string }[];
    busy: { elementId: string; runId: string; status: string }[];
    refused: { elementId: string; reason: string }[];
  }>;
  startOutcomeText: (o: unknown) => string;
};
const evidence = await import(new URL('../../supabase/functions/_shared/runEvidence.ts', import.meta.url).pathname) as unknown as {
  runReportOf: (input: unknown) => Record<string, unknown>;
  RUN_REPORT_LIMITS: { result: number; artifacts: number; artifactChars: number };
  RUN_EVIDENCE_TOOL_NAMES: Set<string>;
};
const catalog = await import(new URL('../../supabase/functions/_shared/catalog.ts', import.meta.url).pathname);

// ── A tiny in-memory stand-in for the person's Supabase client ─────────

type Row = Record<string, unknown>;
function fakeDb(tables: Record<string, Row[]>, opts: { insertError?: { code?: string; message: string } } = {}) {
  let seq = 0;
  const from = (table: string) => {
    const rows = (tables[table] ??= []);
    let filters: ((r: Row) => boolean)[] = [];
    let mode: 'select' | 'insert' | 'update' = 'select';
    let payload: Row | null = null;
    let limit = Infinity;
    const run = () => {
      if (mode === 'insert') {
        if (opts.insertError) return { data: null, error: opts.insertError };
        const row = { id: `run-${++seq}`, ...payload };
        rows.push(row);
        return { data: row, error: null };
      }
      const hit = rows.filter((r) => filters.every((f) => f(r)));
      if (mode === 'update') { hit.forEach((r) => Object.assign(r, payload)); return { data: hit, error: null }; }
      return { data: hit.slice(0, limit), error: null };
    };
    const q: Record<string, unknown> = {
      select: () => q,
      eq: (k: string, v: unknown) => { filters.push((r) => r[k] === v); return q; },
      in: (k: string, vs: unknown[]) => { filters.push((r) => vs.includes(r[k])); return q; },
      order: () => q,
      limit: (n: number) => { limit = n; return q; },
      insert: (p: Row) => { mode = 'insert'; payload = p; return q; },
      update: (p: Row) => { mode = 'update'; payload = p; return q; },
      maybeSingle: async () => { const r = run(); return { data: Array.isArray(r.data) ? r.data[0] ?? null : r.data, error: r.error }; },
      single: async () => run(),
      then: (resolve: (v: unknown) => void) => resolve(run()),
    };
    void filters;
    return q;
  };
  return { from };
}

const EL = '11111111-1111-4111-8111-111111111111';
const EL2 = '22222222-2222-4222-8222-222222222222';

describe('parseStartRequests', () => {
  it('keeps the requests, defaulting the mode and dropping duplicates', () => {
    const r = del.parseStartRequests({ runs: [{ elementId: EL }, { elementId: EL }, { elementId: EL2, mode: 'reply', instruction: '状況は？', weight: 'heavy' }] });
    expect('requests' in r && r.requests).toEqual([
      { elementId: EL, mode: 'execute' },
      { elementId: EL2, mode: 'reply', instruction: '状況は？', weight: 'heavy' },
    ]);
  });

  it('refuses an empty call, too many runs, and a reply with nothing to answer', () => {
    expect('error' in del.parseStartRequests({ runs: [] })).toBe(true);
    expect('error' in del.parseStartRequests({ runs: Array.from({ length: del.MAX_RUNS_PER_CALL + 1 }, (_, i) => ({ elementId: `e${i}` })) })).toBe(true);
    expect('error' in del.parseStartRequests({ runs: [{ elementId: EL, mode: 'reply' }] })).toBe(true);
    expect(del.START_RUNS_TOOL.input_schema.properties.runs.maxItems).toBe(del.MAX_RUNS_PER_CALL);
  });
});

describe('startElementRuns', () => {
  const posted: string[] = [];
  const deps = (db: unknown, take = true) => ({ db, userId: 'u1', startEngine: async (id: string) => { posted.push(id); return take; } });

  it('starts a run the way a click does: queued, as the person, handed to the engine', async () => {
    const tables = { elements: [{ id: EL, title: '市場調査', display_id: 'ELE-1', status: 'todo' }], agent_runs: [] as Row[] };
    const out = await del.startElementRuns(deps(fakeDb(tables)), [{ elementId: EL, mode: 'execute', instruction: '3 社比べる', weight: 'heavy' }]);
    expect(out.started).toHaveLength(1);
    expect(out.started[0]).toMatchObject({ elementId: EL, displayId: 'ELE-1', title: '市場調査', runId: 'run-1', mode: 'execute', costCapUsd: 5 });
    expect(tables.agent_runs[0]).toMatchObject({ element_id: EL, triggered_from: 'clay', triggered_by: 'u1', status: 'queued', mode: 'execute', prompt: '3 社比べる' });
    expect(tables.elements[0]).toMatchObject({ ai_weight: 'heavy' });
    expect(posted).toContain('run-1');
  });

  it('never starts a second run beside an open one, a resting one included', async () => {
    for (const status of del.OPEN_RUN_STATUSES) {
      const tables = { elements: [{ id: EL, title: 'x', display_id: null, status: 'in_progress' }], agent_runs: [{ id: 'open-1', element_id: EL, status }] as Row[] };
      const out = await del.startElementRuns(deps(fakeDb(tables)), [{ elementId: EL, mode: 'execute' }]);
      expect(out.busy, status).toHaveLength(1);
      expect(out.busy[0], status).toMatchObject({ elementId: EL, title: 'x', runId: 'open-1', status });
      expect(tables.agent_runs).toHaveLength(1);
    }
    expect(del.OPEN_RUN_STATUSES).toContain('awaiting_input');
  });

  it('refuses a finished Element for execute but lets a reply through', async () => {
    const tables = { elements: [{ id: EL, title: '済み', display_id: null, status: 'done' }], agent_runs: [] as Row[] };
    const refused = await del.startElementRuns(deps(fakeDb(tables)), [{ elementId: EL, mode: 'execute' }]);
    expect(refused.refused[0].reason).toContain('done');
    const replied = await del.startElementRuns(deps(fakeDb(tables)), [{ elementId: EL, mode: 'reply', instruction: '要点は？' }]);
    expect(replied.started).toHaveLength(1);
  });

  it('keeps transient 5xx starts queued for tick retry and cancels rejected 4xx starts', async () => {
    const tables = { elements: [{ id: EL, title: 'x', display_id: null, status: 'todo' }], agent_runs: [] as Row[] };
    const retryOut = await del.startElementRuns(deps(fakeDb(tables), false), [{ elementId: EL, mode: 'execute' }]);
    expect(retryOut.started).toHaveLength(1);
    expect(retryOut.started[0]).toMatchObject({ queuedPendingRetry: true });
    expect(tables.agent_runs[0]).toMatchObject({ status: 'queued' });

    const tables4xx = { elements: [{ id: EL, title: 'x', display_id: null, status: 'todo' }], agent_runs: [] as Row[] };
    const rejectOut = await del.startElementRuns(
      { db: fakeDb(tables4xx), userId: 'u1', startEngine: async () => ({ ok: false, status: 403 }) },
      [{ elementId: EL, mode: 'execute' }],
    );
    expect(rejectOut.started).toEqual([]);
    expect(rejectOut.refused).toHaveLength(1);
    expect(tables4xx.agent_runs[0]).toMatchObject({ status: 'cancelled' });
  });

  it('answers an Element it cannot see as refused, and a lost race as busy', async () => {
    const none = await del.startElementRuns(deps(fakeDb({ elements: [], agent_runs: [] })), [{ elementId: EL, mode: 'execute' }]);
    expect(none.refused[0].reason).toContain('見つかりません');
    const tables = { elements: [{ id: EL, title: 'x', display_id: null, status: 'todo' }], agent_runs: [] as Row[] };
    const race = await del.startElementRuns(deps(fakeDb(tables, { insertError: { code: '23505', message: 'duplicate' } })), [{ elementId: EL, mode: 'execute' }]);
    expect(race.busy).toHaveLength(1);
  });

  it('tells the model how to read the work back', () => {
    const text = del.startOutcomeText({ started: [{ elementId: EL, displayId: null, title: 'x', runId: 'r', mode: 'execute' }], busy: [], refused: [] });
    expect(text).toContain('getRunReport');
  });
});

describe('runReportOf', () => {
  const run = {
    id: 'r1', element_id: EL, mode: 'execute', status: 'completed', summary: '3 社を比較した', result: 'x'.repeat(5_000), error: null,
    started_at: 'a', finished_at: 'b', cost_usd: 0.4,
    verdict: { result: 'pass', gaps: [] }, finish_detail: { unconfirmed: ['B 社の価格'] },
  };

  it('returns the report with its verdict, unconfirmed points and capped deliverables', () => {
    const report = evidence.runReportOf({
      run, element: { title: '市場調査', display_id: 'ELE-1' },
      artifacts: [{ title: 'a', content: 'y'.repeat(10_000) }, { title: 'b', content: 'z' }, { title: 'c', content: 'w' }],
      pendingApproval: null, question: null,
    });
    expect(report).toMatchObject({ status: 'completed', working: false, summary: '3 社を比較した', verdict: { result: 'pass', gaps: [] }, unconfirmed: ['B 社の価格'], more_artifacts: 1, waiting: null });
    expect(String(report.report).length).toBeLessThan(evidence.RUN_REPORT_LIMITS.result + 50);
    expect((report.artifacts as unknown[]).length).toBe(evidence.RUN_REPORT_LIMITS.artifacts);
  });

  it('names what a resting run waits on, never an approval\'s raw arguments', () => {
    const asking = evidence.runReportOf({ run: { ...run, status: 'awaiting_input' }, element: null, artifacts: [], pendingApproval: null, question: { question: 'どちらの案？', options: [{ label: 'A' }] } });
    expect(asking.waiting).toEqual({ kind: 'question', question: 'どちらの案？', options: [{ label: 'A' }] });
    const approving = evidence.runReportOf({ run: { ...run, status: 'awaiting_approval' }, element: null, artifacts: [], pendingApproval: { summary: 'Gmail で送信', count: 1 }, question: null });
    expect(approving.waiting).toEqual({ kind: 'approval', summary: 'Gmail で送信', calls: 1 });
  });

  it('is a read every entry offers, and the panel loads it up front', () => {
    expect(evidence.RUN_EVIDENCE_TOOL_NAMES.has('getRunReport')).toBe(true);
    const panel = (catalog.toolsFor('panel') as { name: string; defer?: boolean }[]);
    expect(panel.find((t) => t.name === 'getRunReport')?.defer).toBeFalsy();
    expect((catalog.toolsFor('external') as { name: string }[]).some((t) => t.name === 'getRunReport')).toBe(true);
  });
});
