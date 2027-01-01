import { describe, expect, it } from 'vitest';

// What the AI's tools do with an Object of a Space: where a new one is made,
// who may be given its work, and which Space its runs are in.
// Deno dependencies belong to the Edge runtime, not the web compiler graph.
const at = (f: string) => new URL(`../../supabase/functions/${f}`, import.meta.url).pathname;
const { newObjectSpace } = await import(at('_shared/boardTools.ts'));
const { runCatalogTool } = await import(at('_shared/catalog.ts'));
const { runStrategyWriteTool } = await import(at('_shared/strategyTools.ts'));
const { planRequest, toResponse } = await import(at('clayware-api/routes.ts'));
const { childSpaceOf } = await import(at('_shared/chainScope.ts'));

const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const PORTFOLIO = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const OBJECT = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const actor = { agent: 'The Agent（AI）', userId: 'user-1' };

type Row = Record<string, unknown>;
/** A client whose tables answer the row named for them; it records inserts and RPCs. */
function fakeDb(rows: Record<string, Row | null>, opts: { insertError?: Row; workers?: Row[]; rpcError?: Row | null } = {}) {
  const inserts: { table: string; row: Row }[] = [];
  const rpcs: { fn: string; args: Row }[] = [];
  const from = (table: string) => {
    let inserted: Row | null = null;
    const q: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'in', 'is', 'order', 'limit', 'upsert']) q[m] = () => q;
    q.insert = (row: Row) => { inserted = row; inserts.push({ table, row }); return q; };
    const one = async () => inserted
      ? (opts.insertError ? { data: null, error: opts.insertError } : { data: { id: 'new', ...inserted }, error: null })
      : { data: rows[table] ?? null, error: null };
    q.single = one;
    q.maybeSingle = one;
    q.then = (r: (v: unknown) => unknown) => r({ data: rows[table] ? [rows[table]] : [], error: null });
    return q;
  };
  const rpc = (fn: string, args: Row) => {
    rpcs.push({ fn, args });
    const answer = { data: opts.rpcError ? null : fn === 'list_assignable_workers' ? opts.workers ?? [] : {}, error: opts.rpcError ?? null };
    return { select: async () => answer, then: (r: (v: unknown) => unknown) => r(answer) };
  };
  return { inserts, rpcs, db: { from, rpc } };
}
const create = (db: unknown, input: Row, under: Row = { entry: 'external' }) => runCatalogTool(db, 'createObject', input, actor, under);

describe('newObjectSpace', () => {
  const none = { spaceId: null, portfolioSpaceId: null };
  it('takes the Space named, the Portfolio’s, or the one the entry works in', () => {
    expect(newObjectSpace({ ...none, spaceId: A }, null)).toEqual({ ok: true, spaceId: A });
    expect(newObjectSpace({ ...none, portfolioSpaceId: A }, null)).toEqual({ ok: true, spaceId: A });
    expect(newObjectSpace(none, A)).toEqual({ ok: true, spaceId: A });
    expect(newObjectSpace({ ...none, spaceId: A, portfolioSpaceId: A }, A)).toEqual({ ok: true, spaceId: A });
  });
  it('refuses when they disagree, or when there is none', () => {
    expect(newObjectSpace({ ...none, spaceId: A, portfolioSpaceId: B }, null).ok).toBe(false);
    expect(newObjectSpace({ ...none, portfolioSpaceId: B }, A).ok).toBe(false);
    expect(newObjectSpace(none, null).ok).toBe(false);
  });
});

describe('createObject', () => {
  it('is made in the Space named', async () => {
    const { db, inserts } = fakeDb({});
    expect((await create(db, { spaceId: A, name: '請求対応' })).ok).toBe(true);
    expect(inserts).toEqual([{ table: 'objects', row: { activity_space_id: A, name: '請求対応' } }]);
  });
  it('is made in the Space the entry works in, and only there', async () => {
    const { db, inserts } = fakeDb({});
    for (const entry of ['panel', 'element']) expect((await create(db, { name: 'x' }, { entry, spaceId: A })).ok).toBe(true);
    expect(inserts.map((i) => i.row.activity_space_id)).toEqual([A, A]);
    expect((await create(db, { spaceId: B, name: 'x' }, { entry: 'panel', spaceId: A })).ok).toBe(false);
    expect(inserts).toHaveLength(2);
  });
  it('is made in the Portfolio’s Space', async () => {
    const { db, inserts } = fakeDb({ portfolios: { activity_space_id: A } });
    expect((await create(db, { initiativeId: PORTFOLIO, name: 'x' })).ok).toBe(true);
    expect(inserts[0].row).toMatchObject({ activity_space_id: A });
    const other = fakeDb({ portfolios: { activity_space_id: B } });
    expect((await create(other.db, { initiativeId: PORTFOLIO, name: 'x' }, { entry: 'panel', spaceId: A })).ok).toBe(false);
    expect(other.inserts).toEqual([]);
  });
  it('asks for the Space when nothing says it, and says so when the Space is not the caller’s', async () => {
    const { db, inserts } = fakeDb({});
    expect(await create(db, { name: 'x' })).toMatchObject({ ok: false, error: expect.stringContaining('spaceId') });
    expect(inserts).toEqual([]);
    const refused = fakeDb({}, { insertError: { code: '42501', message: 'row-level security' } });
    const answer = await create(refused.db, { spaceId: A, name: 'x' });
    expect(answer).toMatchObject({ ok: false, error: expect.stringContaining('自分が入っている Space にだけ作れます') });
    expect(toResponse(answer, 201).status).toBe(403);
  });
  it('asks the Space who may lead it', async () => {
    const lead = { id: 'w1' };
    const free = fakeDb({}, { workers: [lead] });
    expect((await create(free.db, { spaceId: A, name: 'x', leadWorkerId: 'w1' })).ok).toBe(true);
    expect(free.rpcs[0].args).toEqual({ p_space_id: A, p_element_id: null });
    const nobody = fakeDb({}, { workers: [] });
    expect((await create(nobody.db, { spaceId: A, name: 'x', leadWorkerId: 'w1' })).ok).toBe(false);
    expect(nobody.inserts).toEqual([]);
  });
});

describe('who may be given an Object’s work', () => {
  it('listWorkers and updateObject ask it of the Object’s row', async () => {
    const free = fakeDb({ objects: { activity_space_id: A } }, { workers: [] });
    await runCatalogTool(free.db, 'listWorkers', { objectId: OBJECT }, actor, { entry: 'external' });
    await runCatalogTool(free.db, 'updateObject', { id: OBJECT, leadWorkerId: 'w1' }, actor, { entry: 'external' });
    expect(free.rpcs.map((r) => r.args.p_space_id)).toEqual([A, A]);
  });
  it('listWorkers takes a Space from outside', async () => {
    const { db, rpcs } = fakeDb({});
    await runCatalogTool(db, 'listWorkers', { spaceId: A }, actor, { entry: 'external' });
    expect(rpcs[0].args.p_space_id).toBe(A);
  });
});

describe('linkObjectToInitiative', () => {
  const link = (db: unknown) => runStrategyWriteTool(db, 'linkObjectToInitiative', { initiativeId: PORTFOLIO, objectId: OBJECT });
  it('reads the Space from the Object’s row', async () => {
    const rows = (space: string) => ({ portfolios: { id: PORTFOLIO, name: 'P', activity_space_id: A, definition_id: null }, objects: { id: OBJECT, activity_space_id: space } });
    expect((await link(fakeDb(rows(A)).db)).ok).toBe(true);
    expect((await link(fakeDb(rows(B)).db)).ok).toBe(false);
  });
});

describe('setLabelColor', () => {
  const paint = (db: unknown, input: Row, under: Row = { entry: 'external' }) => runCatalogTool(db, 'setLabelColor', { label: '急ぎ', color: 'red', ...input }, actor, under);
  it('changes the Space’s setting, adding to its colours', async () => {
    const { db, rpcs } = fakeDb({});
    expect(await paint(db, { spaceId: A })).toMatchObject({ ok: true, data: { spaceId: A, label: '急ぎ', color: 'red' } });
    expect(rpcs).toEqual([{ fn: 'merge_space_setting', args: { p_space_id: A, p_key: 'label_colors', p_set: { 急ぎ: 'red' }, p_remove: [] } }]);
    expect((await paint(db, {})).ok).toBe(false);
    expect(rpcs).toHaveLength(1);
  });
  it('refuses who may not change the settings, and passes any other failure on', async () => {
    const answer = await paint(fakeDb({}, { rpcError: { code: '42501', message: 'Only an owner' } }).db, { spaceId: A });
    expect(answer).toMatchObject({ ok: false, refused: true, error: expect.stringContaining('権限がありません') });
    expect(toResponse(answer, 200).status).toBe(403);
    expect(await paint(fakeDb({}, { rpcError: { code: '57014', message: 'timeout' } }).db, { spaceId: A }))
      .toMatchObject({ ok: false, error: expect.stringContaining('timeout') });
  });
});

describe('the Space of a run started on an Element', () => {
  it('is its Object’s; one that says none takes the parent’s', () => {
    expect(childSpaceOf({ activity_space_id: A }, B)).toBe(A);
    expect(childSpaceOf({ activity_space_id: null }, B)).toBe(B);
    expect(childSpaceOf(null, B)).toBe(B);
    expect(childSpaceOf(null, null)).toBeNull();
  });
});

describe('an argument the tool does not offer', () => {
  it('is refused, touching nothing', async () => {
    const { db, inserts, rpcs } = fakeDb({});
    for (const [name, input] of [
      ['listObjects', {}], ['listElements', {}], ['findByText', { query: 'x' }], ['getProgress', {}], ['getRecentActivity', {}], ['listWorkers', {}],
      ['createInitiative', { spaceId: A, name: 'x' }], ['createObject', { spaceId: A, name: 'x' }], ['setLabelColor', { spaceId: A, label: 'x', color: 'red' }],
    ] as const) {
      expect(await runCatalogTool(db, name, { ...input, domainId: OBJECT }, actor, { entry: 'external' }), name)
        .toMatchObject({ ok: false, error: expect.stringContaining('domainId') });
    }
    expect(inserts).toEqual([]);
    expect(rpcs).toEqual([]);
  });
  it('is refused by the API, in a query and in a body', () => {
    const call = (method: string, path: string, query: string, body: string) =>
      planRequest({ method, path, query: new URLSearchParams(query), body, access: 'read_write' });
    expect(call('GET', '/objects', `domainId=${OBJECT}`, '').ok).toBe(false);
    expect(call('POST', '/objects', '', JSON.stringify({ spaceId: A, domainId: OBJECT, name: 'x' })).ok).toBe(false);
    expect(call('POST', '/objects', '', JSON.stringify({ spaceId: A, name: 'x' }))).toMatchObject({ ok: true });
  });
});

describe('createElement with approvers', () => {
  const make = (db: unknown, input: Row) => runCatalogTool(db, 'createElement', { objectId: OBJECT, title: '日程変更を承認する', ...input }, actor, { entry: 'external' });
  /** The fake, with worker_assignable answering yes. */
  const withPeople = (workers: Row | null) => {
    const f = fakeDb({ workers });
    const db = { ...f.db, rpc: (fn: string, args: Row) => { f.rpcs.push({ fn, args }); return Promise.resolve({ data: true, error: null }); } };
    return { ...f, db };
  };
  it('turns the approval step on and names them as reviewers, not assignees', async () => {
    const { db, inserts } = withPeople({ id: A });
    expect((await make(db, { approverWorkerIds: [A], assigneeWorkerIds: [B] })).ok).toBe(true);
    expect(inserts.find((i) => i.table === 'elements')!.row.is_approval).toBe(true);
    expect(inserts.filter((i) => i.table === 'element_assignees').map((i) => i.row))
      .toEqual([[{ element_id: 'new', worker_id: B }], { element_id: 'new', worker_id: A, role: 'reviewer' }]);
  });
  it('writes nothing when an approver is an AI, or also does the work', async () => {
    const ai = withPeople(null);
    expect((await make(ai.db, { approverWorkerIds: [A] })).ok).toBe(false);
    const same = withPeople({ id: A });
    expect((await make(same.db, { approverWorkerIds: [A], assigneeWorkerIds: [A] })).ok).toBe(false);
    expect([...ai.inserts, ...same.inserts]).toEqual([]);
  });
  it('leaves an Element without approvers as it was', async () => {
    const { db, inserts } = withPeople(null);
    await make(db, {});
    expect(inserts.find((i) => i.table === 'elements')!.row).not.toHaveProperty('is_approval');
  });
});
