import { describe, expect, it } from 'vitest';
// Deno dependencies belong to the Edge runtime, not the web compiler graph.
const { bindSpaceInput, spaceSelect, withoutSpaceJoin } = await import(new URL('../../supabase/functions/_shared/spaceScope.ts', import.meta.url).pathname);
const { runCatalogTool } = await import(new URL('../../supabase/functions/_shared/catalog.ts', import.meta.url).pathname);

const SPACE_A = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const SPACE_B = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const actor = { agent: 'The Agent（AI）', userId: 'user-1' };

type Call = { table: string; method: string; args: unknown[] };

type Rows = Record<string, unknown>[];
/** A client that records every query-builder call and answers each query
 *  with `rows`, or with what `answer` gives for that query's own calls. */
function recordingDb(calls: Call[], rows: Rows = [], answer?: (table: string, chain: Call[]) => Rows) {
  const builder = (table: string, chain: Call[]): unknown => new Proxy({}, {
    get(_t, prop: string) {
      if (prop === 'then') {
        const data = answer ? answer(table, chain) : rows;
        return (resolve: (v: unknown) => unknown) => resolve({ data, error: null, count: data.length });
      }
      return (...args: unknown[]) => {
        const call = { table, method: prop, args };
        calls.push(call);
        return builder(table, [...chain, call]);
      };
    },
  });
  return { from: (table: string) => builder(table, []), rpc: (fn: string, args: unknown) => { calls.push({ table: fn, method: 'rpc', args: [args] }); return builder(fn, []); } };
}

const spaceFilters = (calls: Call[]) => calls.filter((c) => c.method === 'eq' && String(c.args[0]).endsWith('activity_space_id'));

describe('bindSpaceInput', () => {
  it('refuses a spaceId naming another Space', () => {
    const r = bindSpaceInput({ spaceId: SPACE_B }, { takesSpaceId: true, read: true, spaceId: SPACE_A });
    expect(r.ok).toBe(false);
  });
  it('fills a read that leaves spaceId out with the entry Space', () => {
    const r = bindSpaceInput({}, { takesSpaceId: true, read: true, spaceId: SPACE_A });
    expect(r).toEqual({ ok: true, input: { spaceId: SPACE_A } });
  });
  it('leaves a write without spaceId as it is (a personal memory stays personal)', () => {
    const r = bindSpaceInput({ body: 'x' }, { takesSpaceId: true, read: false, spaceId: SPACE_A });
    expect(r).toEqual({ ok: true, input: { body: 'x' } });
  });
  it('changes nothing outside a Space', () => {
    const r = bindSpaceInput({ spaceId: SPACE_B }, { takesSpaceId: true, read: true, spaceId: null });
    expect(r).toEqual({ ok: true, input: { spaceId: SPACE_B } });
  });
});

describe('spaceSelect / withoutSpaceJoin', () => {
  it('adds the inner join only when bounded', () => {
    expect(spaceSelect('element', 'id', null)).toBe('id');
    expect(spaceSelect('element', 'id', SPACE_A)).toContain('!inner');
  });
  it('reads the Space of an Object from its own row, and never through a Domain', () => {
    expect(spaceSelect('object', 'id', SPACE_A)).toBe('id');
    for (const kind of ['object', 'element', 'note']) expect(spaceSelect(kind, 'id', SPACE_A)).not.toContain('domain');
  });
  it('drops the join from the rows handed to the model', () => {
    expect(withoutSpaceJoin([{ id: '1', space_object: { activity_space_id: SPACE_A } }])).toEqual([{ id: '1' }]);
  });
});

describe('runCatalogTool inside a Space', () => {
  it('bounds listElements to the entry Space and strips the join', async () => {
    const calls: Call[] = [];
    const db = recordingDb(calls, [{ id: 'e1', space_object: { activity_space_id: SPACE_A } }]);
    const r = await runCatalogTool(db, 'listElements', {}, actor, { entry: 'panel', spaceId: SPACE_A });
    expect(r.ok).toBe(true);
    expect(spaceFilters(calls)).toEqual([{ table: 'elements', method: 'eq', args: ['space_object.activity_space_id', SPACE_A] }]);
    expect(r.data).toEqual({ items: [{ id: 'e1' }], nextOffset: null, total: 1 });
  });

  it('bounds every kind the search reads', async () => {
    const calls: Call[] = [];
    const r = await runCatalogTool(recordingDb(calls), 'search', { query: '請求' }, actor, { entry: 'element', spaceId: SPACE_A });
    expect(r.ok).toBe(true);
    expect([...new Set(spaceFilters(calls).map((c) => c.table))].sort()).toEqual(['elements', 'notes', 'objects', 'portfolios']);
    expect(spaceFilters(calls).every((c) => c.args[1] === SPACE_A)).toBe(true);
  });

  it('bounds the Object listing and the Notebook listing', async () => {
    const calls: Call[] = [];
    await runCatalogTool(recordingDb(calls), 'listObjects', {}, actor, { entry: 'conversation', spaceId: SPACE_A });
    await runCatalogTool(recordingDb(calls), 'listNotes', {}, actor, { entry: 'conversation', spaceId: SPACE_A });
    expect([...new Set(spaceFilters(calls).map((c) => c.table))]).toEqual(['objects', 'notes']);
  });

  it('keeps Note search results to the Space’s notebooks', async () => {
    // The Space's notebook is found through its folder; the name search
    // also matches a personal notebook placed nowhere.
    const calls: Call[] = [];
    const db = recordingDb(calls, [], (table, chain) => {
      if (table !== 'notes') return [];
      if (chain.some((c) => c.method === 'ilike')) return [{ id: 'personal-book', type: 'folder', name: '議事録 個人' }, { id: 'space-book', type: 'folder', name: '議事録' }];
      if (chain.some((c) => c.method === 'eq' && c.args[0] === 'space_folder.activity_space_id')) return [{ id: 'space-book' }];
      return [];
    });
    const r = await runCatalogTool(db, 'search', { query: '議事録', kinds: ['note'] }, actor, { entry: 'panel', spaceId: SPACE_A });
    expect(r.ok).toBe(true);
    expect((r.data as { id: string }[]).map((n) => n.id)).toEqual(['space-book']);
  });

  it('bounds a listing from outside to the Space the call names', async () => {
    const calls: Call[] = [];
    const r = await runCatalogTool(recordingDb(calls), 'listObjects', { spaceId: SPACE_B }, actor, { entry: 'external' });
    expect(r.ok).toBe(true);
    expect(spaceFilters(calls)).toEqual([{ table: 'objects', method: 'eq', args: ['activity_space_id', SPACE_B] }]);
    const bad = await runCatalogTool(recordingDb(calls), 'listObjects', { spaceId: 'apl' }, actor, { entry: 'external' });
    expect(bad.ok).toBe(false);
  });

  it('refuses a call naming another Space', async () => {
    const calls: Call[] = [];
    const r = await runCatalogTool(recordingDb(calls), 'listInitiatives', { spaceId: SPACE_B }, actor, { entry: 'panel', spaceId: SPACE_A });
    expect(r.ok).toBe(false);
    expect(calls).toEqual([]);
  });

  it('leaves the outside agent, which has no Space, unbounded', async () => {
    const calls: Call[] = [];
    const r = await runCatalogTool(recordingDb(calls), 'search', { query: '請求' }, actor, { entry: 'external' });
    expect(r.ok).toBe(true);
    expect(spaceFilters(calls)).toEqual([]);
  });
});
