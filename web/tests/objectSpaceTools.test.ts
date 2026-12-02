import { describe, expect, it } from 'vitest';

// What the AI's tools do with an Object that is in a Domain and with one that
// is in none: where a new one is made, who may be given its work, which Space
// its runs are in, and the arguments still taken and no longer offered.
// Deno dependencies belong to the Edge runtime, not the web compiler graph.
const at = (f: string) => new URL(`../../supabase/functions/${f}`, import.meta.url).pathname;
const { assignableArgs, newObjectSpace } = await import(at('_shared/boardTools.ts'));
const { CATALOG, catalogTool, runCatalogTool, toolsFor, ENTRY_POLICIES } = await import(at('_shared/catalog.ts'));
const { runStrategyWriteTool } = await import(at('_shared/strategyTools.ts'));
const { agentToolDefs, externalToolDefs } = await import(at('_shared/externalTools.ts'));
const { acceptedSchema } = await import(at('_shared/unlistedArgs.ts'));
const { planRequest, ROUTES, openApiDocument, toResponse } = await import(at('clayware-api/routes.ts'));
const { childSpaceOf } = await import(at('_shared/chainScope.ts'));

const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const DOMAIN = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const PORTFOLIO = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const OBJECT = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const actor = { agent: 'Clay（AI）', userId: 'user-1' };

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
  const none = { spaceId: null, portfolioSpaceId: null, domain: null };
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
  it('follows a Domain that is still sent, and refuses one of another Space', () => {
    expect(newObjectSpace({ ...none, domain: { spaceId: A } }, null)).toEqual({ ok: true, spaceId: A });
    expect(newObjectSpace({ ...none, domain: { spaceId: null } }, null)).toEqual({ ok: true, spaceId: null });
    expect(newObjectSpace({ ...none, domain: { spaceId: B } }, A).ok).toBe(false);
    expect(newObjectSpace({ ...none, domain: { spaceId: null } }, A).ok).toBe(false);
  });
});

describe('createObject', () => {
  it('is made in the Space named, in no Domain', async () => {
    const { db, inserts } = fakeDb({});
    expect((await create(db, { spaceId: A, name: '請求対応' })).ok).toBe(true);
    expect(inserts).toEqual([{ table: 'objects', row: { domain_id: null, activity_space_id: A, name: '請求対応' } }]);
  });
  it('is made in the Space the entry works in, and only there', async () => {
    const { db, inserts } = fakeDb({});
    for (const entry of ['panel', 'element']) expect((await create(db, { name: 'x' }, { entry, spaceId: A })).ok).toBe(true);
    expect(inserts.map((i) => i.row.activity_space_id)).toEqual([A, A]);
    expect((await create(db, { spaceId: B, name: 'x' }, { entry: 'panel', spaceId: A })).ok).toBe(false);
    expect(inserts).toHaveLength(2);
  });
  it('is made in the Portfolio’s Space', async () => {
    const { db, inserts } = fakeDb({ strategies: { activity_space_id: A } });
    expect((await create(db, { initiativeId: PORTFOLIO, name: 'x' })).ok).toBe(true);
    expect(inserts[0].row).toMatchObject({ domain_id: null, activity_space_id: A });
    const other = fakeDb({ strategies: { activity_space_id: B } });
    expect((await create(other.db, { initiativeId: PORTFOLIO, name: 'x' }, { entry: 'panel', spaceId: A })).ok).toBe(false);
    expect(other.inserts).toEqual([]);
  });
  it('still takes a Domain', async () => {
    const { db, inserts } = fakeDb({ domains: { activity_space_id: A } });
    expect((await create(db, { domainId: DOMAIN, name: 'x' })).ok).toBe(true);
    expect(inserts[0].row).toMatchObject({ domain_id: DOMAIN, activity_space_id: A });
    expect((await create(fakeDb({}).db, { domainId: DOMAIN, name: 'x' })).ok).toBe(false);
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
  it('asks the Space who may lead it, and the Domain where there is one', async () => {
    const lead = { id: 'w1' };
    const free = fakeDb({}, { workers: [lead] });
    expect((await create(free.db, { spaceId: A, name: 'x', leadWorkerId: 'w1' })).ok).toBe(true);
    expect(free.rpcs[0].args).toEqual({ p_space_id: A, p_domain_id: null, p_element_id: null });
    const domained = fakeDb({ domains: { activity_space_id: A } }, { workers: [] });
    expect((await create(domained.db, { domainId: DOMAIN, name: 'x', leadWorkerId: 'w1' })).ok).toBe(false);
    expect(domained.rpcs[0].args).toEqual({ p_space_id: null, p_domain_id: DOMAIN, p_element_id: null });
    expect(domained.inserts).toEqual([]);
  });
});

describe('who may be given an Object’s work', () => {
  it('is asked of its Domain, or of its Space', () => {
    expect(assignableArgs({ domain_id: DOMAIN, activity_space_id: A })).toEqual({ p_space_id: null, p_domain_id: DOMAIN, p_element_id: null });
    expect(assignableArgs({ domain_id: null, activity_space_id: A })).toEqual({ p_space_id: A, p_domain_id: null, p_element_id: null });
  });
  it('listWorkers and updateObject ask it of the Object’s row', async () => {
    const free = fakeDb({ objects: { domain_id: null, activity_space_id: A } }, { workers: [] });
    await runCatalogTool(free.db, 'listWorkers', { objectId: OBJECT }, actor, { entry: 'external' });
    await runCatalogTool(free.db, 'updateObject', { id: OBJECT, leadWorkerId: 'w1' }, actor, { entry: 'external' });
    expect(free.rpcs.map((r) => r.args.p_space_id)).toEqual([A, A]);
    const domained = fakeDb({ objects: { domain_id: DOMAIN, activity_space_id: A } }, { workers: [] });
    await runCatalogTool(domained.db, 'listWorkers', { objectId: OBJECT }, actor, { entry: 'external' });
    expect(domained.rpcs[0].args).toEqual({ p_space_id: null, p_domain_id: DOMAIN, p_element_id: null });
  });
  it('listWorkers takes a Space from outside', async () => {
    const { db, rpcs } = fakeDb({});
    await runCatalogTool(db, 'listWorkers', { spaceId: A }, actor, { entry: 'external' });
    expect(rpcs[0].args.p_space_id).toBe(A);
  });
});

describe('linkObjectToInitiative', () => {
  const link = (db: unknown) => runStrategyWriteTool(db, 'linkObjectToInitiative', { initiativeId: PORTFOLIO, objectId: OBJECT });
  for (const domain_id of [null, DOMAIN]) {
    it(`reads the Space from the Object’s row (domain_id ${domain_id ? 'set' : 'null'})`, async () => {
      const same = fakeDb({ strategies: { id: PORTFOLIO, name: 'P', activity_space_id: A, definition_id: null }, objects: { id: OBJECT, domain_id, activity_space_id: A } });
      expect((await link(same.db)).ok).toBe(true);
      const other = fakeDb({ strategies: { id: PORTFOLIO, name: 'P', activity_space_id: A, definition_id: null }, objects: { id: OBJECT, domain_id, activity_space_id: B } });
      expect((await link(other.db)).ok).toBe(false);
    });
  }
});

describe('setLabelColor', () => {
  const paint = (db: unknown, input: Row, under: Row = { entry: 'external' }) => runCatalogTool(db, 'setLabelColor', { label: '急ぎ', color: 'red', ...input }, actor, under);
  it('writes the Space’s rows, or the Domain still sent', async () => {
    const space = fakeDb({ domains: { id: DOMAIN } });
    expect(await paint(space.db, { spaceId: A })).toMatchObject({ ok: true, data: { spaceId: A, saved: 1, total: 1 } });
    expect(space.rpcs).toEqual([{ fn: 'merge_domain_label_colors', args: { p_domain_id: DOMAIN, p_set: { 急ぎ: 'red' }, p_remove: [] } }]);
    const one = fakeDb({});
    expect(await paint(one.db, { domainId: DOMAIN })).toMatchObject({ ok: true, data: { domainId: DOMAIN } });
  });
  it('says how many were written when it is not all of them', async () => {
    const { db, rpcs } = fakeDb({ domains: { id: DOMAIN } });
    const two = { ...db, from: () => ({ select: () => ({ eq: async () => ({ data: [{ id: DOMAIN }, { id: B }], error: null }) }) }) };
    const answered = { ...two, rpc: async (fn: string, args: Row) => {
      rpcs.push({ fn, args });
      return args.p_domain_id === B ? { data: null, error: { code: 'P0002', message: 'not found' } } : { data: {}, error: null };
    } };
    expect(await paint(answered, { spaceId: A })).toMatchObject({ ok: true, data: { saved: 1, total: 2, note: expect.stringContaining('2 か所のうち 1 か所') } });
    const broken = { ...two, rpc: async () => ({ data: null, error: { code: '57014', message: 'timeout' } }) };
    expect(await paint(broken, { spaceId: A })).toMatchObject({ ok: false, error: expect.stringContaining('timeout') });
  });
  it('says when nothing was written', async () => {
    expect((await paint(fakeDb({}).db, { spaceId: A })).ok).toBe(false);
    expect((await paint(fakeDb({}).db, {})).ok).toBe(false);
    expect((await paint(fakeDb({ domains: { id: DOMAIN } }, { rpcError: { code: 'P0002', message: 'not found' } }).db, { spaceId: A })).ok).toBe(false);
  });
});

describe('the Space of a run started on an Element', () => {
  it('is its Object’s; one that says none and is in no Domain takes the parent’s', () => {
    expect(childSpaceOf({ domain_id: null, activity_space_id: A }, B)).toBe(A);
    expect(childSpaceOf({ domain_id: DOMAIN, activity_space_id: A }, B)).toBe(A);
    expect(childSpaceOf({ domain_id: DOMAIN, activity_space_id: null }, B)).toBeNull();
    expect(childSpaceOf({ domain_id: null, activity_space_id: null }, B)).toBe(B);
    expect(childSpaceOf(null, B)).toBe(B);
    expect(childSpaceOf(null, null)).toBeNull();
  });
});

describe('what a caller is offered', () => {
  const offered: { name: string; description: string; input_schema: { properties?: Row } }[] = [
    ...CATALOG, ...agentToolDefs(), ...externalToolDefs(), ...(Object.keys(ENTRY_POLICIES)).flatMap((e) => toolsFor(e)),
  ];
  it('names no Domain: no tool for one, no argument, no word of it', () => {
    for (const t of offered) {
      expect(t.name, t.name).not.toMatch(/domain/i);
      expect(JSON.stringify({ d: t.description, s: t.input_schema }), t.name).not.toMatch(/domain/i);
    }
    expect(JSON.stringify(ROUTES)).not.toMatch(/domain/i);
    expect(JSON.stringify(openApiDocument('https://api.example'))).not.toMatch(/domain/i);
  });
  it('still takes what callers send, and only there', () => {
    for (const name of ['listObjects', 'listElements', 'findByText', 'getProgress', 'getRecentActivity', 'listWorkers', 'createObject', 'setLabelColor']) {
      expect(acceptedSchema(name, catalogTool(name).input_schema).properties, name).toHaveProperty('domainId');
    }
    expect(acceptedSchema('createInitiative', catalogTool('createInitiative').input_schema).properties).toHaveProperty('domainIds');
    const other = catalogTool('createElement').input_schema;
    expect(acceptedSchema('createElement', other)).toBe(other);
  });
  it('the API takes it too, in a query and in a body', () => {
    const call = (method: string, path: string, query: string, body: string) =>
      planRequest({ method, path, query: new URLSearchParams(query), body, access: 'read_write' });
    expect(call('GET', '/objects', `domainId=${DOMAIN}`, '')).toMatchObject({ ok: true, call: { args: { domainId: DOMAIN } } });
    expect(call('POST', '/objects', '', JSON.stringify({ domainId: DOMAIN, name: 'x' }))).toMatchObject({ ok: true });
    expect(call('POST', '/objects', '', JSON.stringify({ spaceId: A, name: 'x' }))).toMatchObject({ ok: true });
    expect(call('POST', '/elements', '', JSON.stringify({ objectId: OBJECT, title: 'x', domainId: DOMAIN }))).toMatchObject({ ok: false });
    expect(call('GET', '/domains', '', '')).toMatchObject({ ok: false, error: { status: 404 } });
  });
});
