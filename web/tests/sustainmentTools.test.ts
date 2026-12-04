import { describe, expect, it } from 'vitest';
// Deno dependencies belong to the Edge runtime, not the web compiler graph.
const tools = await import(new URL('../../supabase/functions/_shared/sustainment/sustainmentTools.ts', import.meta.url).pathname);
const catalog = await import(new URL('../../supabase/functions/_shared/catalog.ts', import.meta.url).pathname);
const external = await import(new URL('../../supabase/functions/_shared/externalTools.ts', import.meta.url).pathname);
const routes = await import(new URL('../../supabase/functions/clayware-api/routes.ts', import.meta.url).pathname);
const { mcpTools } = await import(new URL('../../supabase/functions/clayware-mcp/tools.ts', import.meta.url).pathname);

const SPACE = '2c9f3b7b-7557-451b-92b0-9a4e7f396c27';
const SUS = '184df4d7-b91f-4c7c-9b6d-cc5130ae7346';
const ME = '9a1c2e44-0d4b-4f53-9f7e-3b1c6a2d8e10';
const actor = { agent: 'Claude (MCP · OAuth)', userId: ME };

type Row = Record<string, unknown>;
/** The fake's max_rows: below readAll's page, so a short page is not the end. */
const MAX_ROWS = 7;
type Tables = Record<string, Row[]>;

/**
 * A stand-in for PostgREST under RLS: `visible` decides which rows the
 * caller sees, `canUpdate` which visible rows an update matches, and
 * `checkUpdate` refuses a new row the way a WITH CHECK does (42501).
 */
function fakeDb(tables: Tables, rls: {
  visible?: (table: string, row: Row) => boolean;
  canUpdate?: (table: string, row: Row) => boolean;
  checkUpdate?: (table: string, next: Row) => boolean;
  /** Someone else's change, landing between the tool's read and its write. */
  beforeUpdate?: (tables: Tables) => void;
} = {}) {
  const visible = rls.visible ?? (() => true);
  let seq = 0;
  const from = (table: string) => {
    const filters: ((r: Row) => boolean)[] = [];
    let op: { kind: 'insert' | 'update' | 'delete'; row: Row } | null = null;
    let slice: [number, number] | null = null;
    const run = (): { data: Row[] | null; error: { code: string; message: string } | null } => {
      const rows = tables[table] ??= [];
      if (op?.kind === 'delete') {
        const gone = rows.filter((r) => visible(table, r) && (rls.canUpdate ?? (() => true))(table, r) && filters.every((f) => f(r)));
        tables[table] = rows.filter((r) => !gone.includes(r));
        return { data: gone.map((r) => structuredClone(r)), error: null };
      }
      if (op?.kind === 'insert') {
        const row = { id: `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`, status: 'draft', published_at: null, updated_at: 'now', ...op.row };
        if (!visible(table, row)) return { data: null, error: { code: '42501', message: 'new row violates row-level security policy' } };
        rows.push(row);
        return { data: [structuredClone(row)], error: null };
      }
      if (op?.kind === 'update' && rls.beforeUpdate) {
        const meddle = rls.beforeUpdate;
        rls.beforeUpdate = undefined;
        meddle(tables);
      }
      const hit = rows.filter((r) => visible(table, r) && filters.every((f) => f(r)));
      if (op?.kind === 'update') {
        const matched = hit.filter((r) => (rls.canUpdate ?? (() => true))(table, r));
        for (const r of matched) {
          if (rls.checkUpdate && !rls.checkUpdate(table, { ...r, ...op.row })) {
            return { data: null, error: { code: '42501', message: 'new row violates row-level security policy' } };
          }
        }
        // The touch trigger stamps every update.
        for (const r of matched) Object.assign(r, op.row, { updated_at: `t${++seq}` });
        return { data: matched.map((r) => structuredClone(r)), error: null };
      }
      // Rows come back as copies, as they do over the wire, at most
      // MAX_ROWS of them (PostgREST's max_rows), within the asked range.
      const page = slice ? hit.slice(slice[0], slice[1] + 1) : hit;
      return { data: page.slice(0, MAX_ROWS).map((r) => structuredClone(r)), error: null };
    };
    const q = {
      select: () => q,
      order: () => q,
      limit: () => q,
      range: (from: number, to: number) => { slice = [from, to]; return q; },
      eq: (k: string, v: unknown) => { filters.push((r) => r[k] === v); return q; },
      in: (k: string, vs: unknown[]) => { filters.push((r) => vs.includes(r[k])); return q; },
      insert: (row: Row) => { op = { kind: 'insert', row }; return q; },
      update: (row: Row) => { op = { kind: 'update', row }; return q; },
      delete: () => { op = { kind: 'delete', row: {} }; return q; },
      maybeSingle: async () => { const r = run(); return { data: r.data?.[0] ?? null, error: r.error }; },
      single: async () => { const r = run(); return { data: r.data?.[0] ?? null, error: r.error }; },
      then: (resolve: (v: unknown) => unknown) => resolve(run()),
    };
    return q;
  };
  // create_sustainment (security invoker): the Sustainment and its initial
  // functions in one transaction, numbered on the server, under the same RLS.
  const rpc = async (fn: string, a: Row) => {
    if (fn !== 'create_sustainment') return { data: null, error: { code: '42883', message: `no function ${fn}` } };
    const sus = tables.sustainments ??= [];
    const order = Math.max(0, ...sus.filter((r) => r.activity_space_id === a.p_space_id).map((r) => Number(r.order_index ?? 0))) + 1;
    const row: Row = { id: `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`, activity_space_id: a.p_space_id, name: String(a.p_name).trim(),
      icon: a.p_icon, description: (a.p_description as string | null)?.trim() || null, order_index: order, created_by: ME, updated_at: 'now' };
    if (!visible('sustainments', row)) return { data: null, error: { code: '42501', message: 'new row violates row-level security policy' } };
    sus.push(row);
    (a.p_functions as Row[]).forEach((f, i) => (tables.sustainment_functions ??= []).push({
      id: `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`, activity_space_id: a.p_space_id, sustainment_id: row.id,
      name: f.name ?? f.template_key, template_key: f.template_key ?? null, differences: f.differences ?? null, definition: f.definition ?? {},
      status: 'draft', published_at: null, order_index: i + 1, created_by: ME, updated_at: 'now',
    }));
    return { data: structuredClone(row), error: null };
  };
  return { from, rpc, auth: { getUser: async () => ({ data: { user: { id: ME } } }) } } as never;
}

const run = (db: unknown, name: string, input: Row) => tools.runSustainmentTool(db, name, input, actor);

describe('the definition the entry checks', () => {
  it('is the page\'s definition.ts, byte for byte', async () => {
    const { readFileSync } = await import('node:fs');
    const fn = readFileSync(new URL('../../supabase/functions/_shared/sustainment/sustainmentDefinition.ts', import.meta.url), 'utf8');
    const web = readFileSync(new URL('../src/Function/sustainment/definition.ts', import.meta.url), 'utf8');
    expect(fn).toBe(web);
  });

  it('lays the given sections over the stored ones and refuses what the contract does not know', () => {
    const base = tools.applyDefinitionInput({ contract: 'sustainment/v0', intent: '', sections: { things: [], commitments: [], facts: [], matches: [], norms: [], time: [], intake: [], approvals: [] } },
      { intent: ' 家計を月ごとに締める ', sections: { things: ['区分', ' '], commitments: ['予算'] } });
    expect(base.intent).toBe('家計を月ごとに締める');
    expect(base.sections.things).toEqual(['区分']);
    const next = tools.applyDefinitionInput(base, { sections: { facts: ['支出'] } });
    expect(next.sections).toMatchObject({ things: ['区分'], commitments: ['予算'], facts: ['支出'] });
    expect(() => tools.applyDefinitionInput(base, { sections: { ledger: ['x'] } })).toThrow(/使える節/);
    expect(() => tools.applyDefinitionInput(base, { sections: { things: [3] } })).toThrow(/文字列の配列/);
    expect(() => tools.applyDefinitionInput(base, { sections: ['things'] })).toThrow();
  });
});

describe('the nested definition form (DEF-P1-001)', () => {
  it('flattens the read-back shape, flat keys win, unknown inner keys are refused by name', () => {
    expect(tools.flattenDefinitionArg({ id: 'x' })).toEqual({ id: 'x' });
    expect(tools.flattenDefinitionArg({ id: 'x', definition: { intent: 'a', types: [{ key: 't' }] } }))
      .toEqual({ id: 'x', intent: 'a', types: [{ key: 't' }] });
    expect(tools.flattenDefinitionArg({ id: 'x', intent: 'flat', definition: { intent: 'nested' } }).intent).toBe('flat');
    expect(() => tools.flattenDefinitionArg({ definition: { bogus: 1 } })).toThrow(/bogus/);
    expect(() => tools.flattenDefinitionArg({ definition: 'x' })).toThrow(/オブジェクト/);
  });

  it('create and update accept the nested form and land its content; an empty nested form is a schema violation, not an unclassed error', async () => {
    const tables: Tables = { sustainments: [], sustainment_functions: [] };
    const db = fakeDb(tables);
    const sus = await run(db, 'createSustainment', { spaceId: SPACE, name: '経費' });
    const created = await run(db, 'createSustainmentFunction', { sustainmentId: sus.data.id, name: '経費メモ', definition: { intent: '経費を記録する' } });
    expect(created.ok).toBe(true);
    expect(created.data.definition.intent).toBe('経費を記録する');
    const updated = await run(db, 'updateSustainmentFunction', { id: created.data.id, definition: { intent: '経費を締める', types: [{ key: 'expense', kind: 'fact', fields: [{ key: 'amount', type: 'money' }] }] } });
    expect(updated.ok).toBe(true);
    expect(updated.data.definition.intent).toBe('経費を締める');
    expect(updated.data.definition.types).toHaveLength(1);
    const empty = await run(db, 'updateSustainmentFunction', { id: created.data.id, definition: {} });
    expect(empty.ok).toBe(false);
    expect(empty.error).toMatch(/^引数の形式が正しくありません/);
  });
});

describe('writing a definition and reading it back, without a browser', () => {
  it('creates a Sustainment and a function, writes the draft, publishes it, and reads the same back', async () => {
    const tables: Tables = { sustainments: [], sustainment_functions: [] };
    const db = fakeDb(tables);

    const sus = await run(db, 'createSustainment', { spaceId: SPACE, name: ' 家計 ', description: '世帯のお金' });
    expect(sus).toMatchObject({ ok: true, data: { name: '家計', activity_space_id: SPACE } });
    expect(tables.sustainments[0]).toMatchObject({ created_by: ME, order_index: 1, activity_space_id: SPACE });

    const created = await run(db, 'createSustainmentFunction', { sustainmentId: sus.data.id, name: '予算' });
    expect(created.ok).toBe(true);
    expect(created.data.status).toBe('draft');
    expect(created.data.publishGaps.length).toBeGreaterThan(0);
    expect(tables.sustainment_functions[0]).toMatchObject({ activity_space_id: SPACE, created_by: ME, template_key: null });

    // Publishing before the definition is written is refused with what to add.
    const early = await run(db, 'setSustainmentFunctionStatus', { id: created.data.id, status: 'published' });
    expect(early).toMatchObject({ ok: false });
    expect(early.error).toMatch(/公開していません/);

    const sections = { things: ['区分：食費・住居・光熱'], commitments: ['区分ごとの月の予算'], facts: ['支出（日付・金額・区分）'] };
    const types = [{ key: 'spend', label: '支出', kind: 'fact', title: 'shop', fields: [{ key: 'shop', type: 'text', label: '店' }, { key: 'memo', type: 'text', format: 'multiline' }, { key: 'amount', type: 'money' }] }];
    const screens = [{ key: 'spends', type: 'spend', label: '支出', columns: ['amount'], metrics: [{ key: 'total', sum: 'amount' }] }];
    const written = await run(db, 'updateSustainmentFunction', { id: created.data.id, intent: '世帯が月の予算を守る', sections, types, screens });
    expect(written).toMatchObject({ ok: true, data: { publishGaps: [] } });

    const published = await run(db, 'setSustainmentFunctionStatus', { id: created.data.id, status: 'published' });
    expect(published).toMatchObject({ ok: true, data: { status: 'published' } });
    expect(published.data.publishedAt).toEqual(expect.any(String));

    const back = await run(db, 'getSustainmentFunction', { id: created.data.id });
    expect(back.data.definition).toEqual({
      contract: 'sustainment/v0', intent: '世帯が月の予算を守る',
      sections: { ...{ things: [], commitments: [], facts: [], matches: [], norms: [], time: [], intake: [], approvals: [] }, ...sections },
      types, norms: [], intakes: [], approvals: [], norm_approvals: [], matches: [], allocations: [], views: [], closings: [], subjects: [], screens,
    });

    const list = await run(db, 'listSustainments', { spaceId: SPACE });
    expect(list.data).toHaveLength(1);
    expect(list.data[0]).toMatchObject({
      id: sus.data.id, activity_space_id: SPACE, name: '家計', description: '世帯のお金', function_count: 1, published_count: 1,
      functions: [{ id: created.data.id, name: '予算', status: 'published' }],
    });
  });

  it('writes types and rules as values and reads them back, and refuses to publish a rule over a missing field (S001 C1)', async () => {
    const tables: Tables = { sustainments: [], sustainment_functions: [] };
    const db = fakeDb(tables);
    const sus = await run(db, 'createSustainment', { spaceId: SPACE, name: '家計' });
    const types = [
      { key: 'member', label: '世帯の人', kind: 'party', fields: [{ key: 'name', type: 'text' }] },
      { key: 'purchase', label: '支出', kind: 'fact', fields: [
        { key: 'day', type: 'date' },
        { key: 'amount', type: 'money', currency: 'JPY' },
        { key: 'category', label: '区分', type: 'choice', options: ['食費', '住居', '光熱'] },
      ] },
    ];
    const norms = [
      { key: 'food_budget', label: '食費の予算', value: { amount: '60000', currency: 'JPY' }, per: 'month', valid_from: '2026-01-01', version: 1 },
      { key: 'food_within', expr: "sum(purchase.filter(p, p.category == '食費').map(p, p.amount.amount)) <= double(food_budget.amount)", version: 1 },
    ];
    const created = await run(db, 'createSustainmentFunction', { sustainmentId: sus.data.id, name: '予算', intent: '世帯が月の予算を守る', types, norms });
    expect(created).toMatchObject({ ok: true, data: { publishGaps: [] } });

    const back = await run(db, 'getSustainmentFunction', { id: created.data.id });
    expect(back.data.definition.types[1].fields[2].options).toEqual(['食費', '住居', '光熱']);
    expect(back.data.definition.norms[0]).toEqual({ ...norms[0] });

    const broken = await run(db, 'updateSustainmentFunction', { id: created.data.id, norms: [{ key: 'x', expr: 'purchase.exists(p, p.shop == "a")', version: 1 }] });
    expect(broken.ok).toBe(true);
    expect(broken.data.publishGaps).toEqual(['Rule “x” uses “purchase.shop”, which is not a field of purchase.']);
    const refused = await run(db, 'setSustainmentFunctionStatus', { id: created.data.id, status: 'published' });
    expect(refused).toMatchObject({ ok: false });
    expect(refused.error).toMatch(/purchase\.shop/);
    // Types are kept as they were when only norms are given.
    expect(broken.data.definition.types).toHaveLength(2);

    expect(() => tools.applyDefinitionInput(back.data.definition, { norms: [{ expr: 'true' }] })).toThrow(/key/);
    expect(() => tools.applyDefinitionInput(back.data.definition, { types: {} })).toThrow(/配列/);
    expect(() => tools.applyDefinitionInput(back.data.definition, { types: [{ key: 't', kind: 'party', fields: [{ type: 'text' }] }] }))
      .toThrow(/fields\[0\] は key/);
  });

  it('creates initial functions with the Sustainment, their definitions checked as createSustainmentFunction checks one', async () => {
    const tables: Tables = { sustainments: [], sustainment_functions: [] };
    const db = fakeDb(tables);
    const sus = await run(db, 'createSustainment', { spaceId: SPACE, name: '家計', functions: [
      { name: '予算', definition: { contract: 'sustainment/v0', intent: ' 月の予算を守る ', sections: { things: ['区分', ' '] } } },
      { template_key: 'expenses' },
    ] });
    expect(sus.ok).toBe(true);
    const [budget, expenses] = tables.sustainment_functions;
    expect(budget.definition).toMatchObject({ contract: 'sustainment/v0', intent: '月の予算を守る', sections: { things: ['区分'], facts: [] } });
    expect(expenses).toMatchObject({ name: 'expenses', status: 'draft', definition: { contract: 'sustainment/v0', intent: '' } });

    // What the contract does not know is refused, not dropped, and nothing is created.
    const refused = [
      [{ name: 'x', definition: { sections: { rules: ['赤字は翌月へ'] } } }, /使える節/],
      [{ name: 'x', definition: { sections: { things: [3] } } }, /文字列の配列/],
      [{ name: 'x', definition: { intent: 1 } }, /intent/],
      [{ name: 'x', definition: { contract: 'sustainment/v1' } }, /contract/],
      [{ name: 'x', definition: { purpose: 'y' } }, /purpose/],
      [{ icon: 'glyph:Wallet' }, /name/],
      ['予算', /オブジェクト/],
    ] as const;
    for (const [fn, why] of refused) {
      const r = await run(db, 'createSustainment', { spaceId: SPACE, name: 'x', functions: [fn] });
      expect(r.ok, String(why)).toBe(false);
      expect(r.error).toMatch(why);
    }
    expect(tables.sustainments).toHaveLength(1);

    // A blank name falls back to the template_key, as the RPC stores it.
    expect(tools.initialFunctions([{ name: '  ', template_key: 'expenses' }])[0].name).toBe('expenses');
  });

  it('lists every function of a Space, past max_rows', async () => {
    const fns = Array.from({ length: 20 }, (_, i) => ({ id: `f${i}`, activity_space_id: SPACE, sustainment_id: SUS, name: `機能${i}`, status: i % 2 ? 'published' : 'draft' }));
    const db = fakeDb({ sustainments: [{ id: SUS, activity_space_id: SPACE, name: '家計' }], sustainment_functions: fns });
    const list = await run(db, 'listSustainments', { spaceId: SPACE });
    expect(list.data[0]).toMatchObject({ function_count: 20, published_count: 10 });
    expect(list.data[0].functions.map((f: Row) => f.id)).toEqual(fns.map((f) => f.id));
  });

  it('edits a published function only after it is taken back to a draft', async () => {
    const tables: Tables = {
      sustainments: [{ id: SUS, activity_space_id: SPACE, name: '家計' }],
      sustainment_functions: [{ id: 'f0000000-0000-4000-8000-000000000001', activity_space_id: SPACE, sustainment_id: SUS, name: '予算', status: 'published', definition: { intent: 'x', sections: { things: ['a'], facts: ['b'] } }, created_by: ME }],
    };
    const db = fakeDb(tables);
    const id = 'f0000000-0000-4000-8000-000000000001';
    expect(await run(db, 'updateSustainmentFunction', { id, intent: 'y' })).toMatchObject({ ok: false });
    expect((tables.sustainment_functions[0].definition as Row).intent).toBe('x');
    expect(await run(db, 'setSustainmentFunctionStatus', { id, status: 'draft' })).toMatchObject({ ok: true, data: { status: 'draft', publishedAt: null } });
    expect(await run(db, 'updateSustainmentFunction', { id, intent: 'y' })).toMatchObject({ ok: true, data: { definition: { intent: 'y' } } });
  });
});

describe('a change that lands between the read and the write', () => {
  const FN = 'f0000000-0000-4000-8000-000000000003';
  const draft = (): Tables => ({
    sustainments: [{ id: SUS, activity_space_id: SPACE, name: '家計' }],
    sustainment_functions: [{ id: FN, activity_space_id: SPACE, sustainment_id: SUS, name: '予算', status: 'draft', updated_at: 't0',
      definition: { intent: '予算を守る', sections: { things: ['区分'], commitments: ['予算'] }, types: [{ key: 'budget', kind: 'commitment', fields: [{ key: 'name', type: 'text' }] }] }, created_by: ME }],
  });

  it('does not overwrite another session\'s sections', async () => {
    const tables = draft();
    const db = fakeDb(tables, { beforeUpdate: (t) => {
      Object.assign(t.sustainment_functions[0], { updated_at: 't-other', definition: { intent: '予算を守る', sections: { things: ['区分'], commitments: ['予算'], norms: ['赤字は翌月へ'] } } });
    } });
    expect(await run(db, 'updateSustainmentFunction', { id: FN, sections: { facts: ['支出'] } })).toEqual({ ok: false, error: tools.CHANGED_MEANWHILE });
    expect((tables.sustainment_functions[0].definition as { sections: Row }).sections.norms).toEqual(['赤字は翌月へ']);
  });

  it('does not edit a function someone published meanwhile', async () => {
    const tables = draft();
    const db = fakeDb(tables, { beforeUpdate: (t) => { Object.assign(t.sustainment_functions[0], { status: 'published' }); } });
    expect(await run(db, 'updateSustainmentFunction', { id: FN, intent: '別の目的' })).toEqual({ ok: false, error: tools.CHANGED_MEANWHILE });
    expect((tables.sustainment_functions[0].definition as Row).intent).toBe('予算を守る');
  });

  it('does not publish a definition emptied after the check', async () => {
    const tables = draft();
    const db = fakeDb(tables, { beforeUpdate: (t) => { Object.assign(t.sustainment_functions[0], { updated_at: 't-other', definition: {} }); } });
    expect(await run(db, 'setSustainmentFunctionStatus', { id: FN, status: 'published' })).toEqual({ ok: false, error: tools.CHANGED_MEANWHILE });
    expect(tables.sustainment_functions[0].status).toBe('draft');
  });
});

describe('the boundary stays RLS\'s', () => {
  const OTHER = '7d1e0f6a-5b2c-4d3e-8f9a-0b1c2d3e4f50';
  const FN = 'f0000000-0000-4000-8000-000000000002';
  const theirs = (): Tables => ({
    sustainments: [{ id: SUS, activity_space_id: OTHER, name: '経理', created_by: 'someone' }],
    sustainment_functions: [{ id: FN, activity_space_id: OTHER, sustainment_id: SUS, name: '請求', status: 'draft', definition: {}, created_by: 'someone' }],
  });
  const memberOf = (space: string) => (_t: string, r: Row) => r.activity_space_id === space;

  it('reads and writes nothing in a Space the caller is not a member of', async () => {
    const tables = theirs();
    const db = fakeDb(tables, { visible: memberOf(SPACE) });
    expect((await run(db, 'listSustainments', { spaceId: OTHER })).data).toEqual([]);
    expect(await run(db, 'updateSustainment', { id: SUS, name: 'x' })).toMatchObject({ ok: false });
    expect(await run(db, 'deleteSustainment', { id: SUS })).toMatchObject({ ok: false });
    const read = await run(db, 'getSustainmentFunction', { id: FN });
    expect(read.ok).toBe(false);
    expect(routes.errorForToolFailure(read.error).status).toBe(404);
    const write = await run(db, 'updateSustainmentFunction', { id: FN, intent: 'x' });
    expect(routes.errorForToolFailure(write.error).status).toBe(404);
    const add = await run(db, 'createSustainmentFunction', { sustainmentId: SUS, name: 'x' });
    expect(routes.errorForToolFailure(add.error).status).toBe(404);
    const create = await run(db, 'createSustainment', { spaceId: OTHER, name: 'x' });
    expect(create.ok).toBe(false);
    expect(routes.errorForToolFailure(create.error).status).toBe(403);
    expect(tables.sustainments).toHaveLength(1);
    expect(tables.sustainment_functions[0].definition).toEqual({});
  });

  it('lets a member write a draft but not publish someone else\'s function', async () => {
    const tables = theirs();
    const isOwnerOrMaker = (r: Row) => r.created_by === ME;
    const db = fakeDb(tables, {
      visible: memberOf(OTHER),
      canUpdate: (_t, r) => r.status === 'draft' || isOwnerOrMaker(r),
      checkUpdate: (_t, next) => next.status === 'draft' || isOwnerOrMaker(next),
    });
    expect(await run(db, 'updateSustainmentFunction', { id: FN, intent: '請求を出す', sections: { things: ['請求書'], commitments: ['支払期日'] }, types: [{ key: 'invoice', kind: 'commitment', fields: [{ key: 'number', type: 'text' }] }] })).toMatchObject({ ok: true });
    const publish = await run(db, 'setSustainmentFunctionStatus', { id: FN, status: 'published' });
    expect(publish).toEqual({ ok: false, error: tools.NOT_ALLOWED });
    expect(routes.errorForToolFailure(publish.error).status).toBe(403);
    expect(tables.sustainment_functions[0].status).toBe('draft');
  });
});

describe('the entries that offer it', () => {
  const NAMES = ['listSustainments', 'getSustainmentFunction', 'createSustainment', 'createSustainmentFunction', 'updateSustainmentFunction', 'setSustainmentFunctionStatus'];

  it('offers every tool over MCP, and the reads alone to a read-only connection', () => {
    const all = mcpTools().map((t: { name: string }) => t.name);
    for (const n of NAMES) expect(all).toContain(n);
    const readOnly = mcpTools('read').map((t: { name: string }) => t.name);
    expect(NAMES.filter((n) => readOnly.includes(n))).toEqual(['listSustainments', 'getSustainmentFunction']);
    // Replacing a definition's sections is an overwrite the client confirms.
    const update = mcpTools().find((t: { name: string }) => t.name === 'updateSustainmentFunction');
    expect(update.annotations).toMatchObject({ destructiveHint: true, idempotentHint: true });
  });

  it('gives each tool a REST route, reads with GET', () => {
    for (const n of NAMES) {
      const route = routes.ROUTES.find((r: { tool: string }) => r.tool === n);
      expect(route, n).toBeTruthy();
      expect(route.method === 'GET', n).toBe(external.isReadTool(n));
    }
    const plan = routes.planRequest({
      method: 'PATCH', path: '/sustainment-functions/f0000000-0000-4000-8000-000000000002', query: new URLSearchParams(),
      body: JSON.stringify({ intent: 'x', sections: { things: ['a'] } }), access: 'read_write',
    });
    expect(plan).toMatchObject({ ok: true, call: { tool: 'updateSustainmentFunction', args: { id: 'f0000000-0000-4000-8000-000000000002', intent: 'x' } } });
    expect(routes.planRequest({ method: 'PUT', path: `/sustainment-functions/${SUS}/status`, query: new URLSearchParams(), body: '{"status":"published"}', access: 'read' }))
      .toMatchObject({ ok: false, error: { status: 403 } });
  });

  it('lets an Element run and a Portfolio conversation read Sustainments, not write them', () => {
    for (const entry of ['element', 'conversation']) {
      const d = (n: string) => catalog.decideCall(entry, catalog.catalogTool(n), {});
      expect(d('listSustainments')).toBe('allow');
      expect(d('getSustainmentFunction')).toBe('allow');
      for (const n of [...NAMES.slice(2), 'updateSustainment', 'deleteSustainment']) expect(d(n), `${entry} ${n}`).toBe('deny');
    }
  });
});
