import { describe, expect, it } from 'vitest';
// Deno dependencies belong to the Edge runtime, not the web compiler graph.
const ledger = await import(new URL('../../supabase/functions/_shared/sustainment/sustainmentLedger.ts', import.meta.url).pathname);
const def = await import(new URL('../../supabase/functions/_shared/sustainment/sustainmentDefinition.ts', import.meta.url).pathname);
const tools = await import(new URL('../../supabase/functions/_shared/sustainment/sustainmentTools.ts', import.meta.url).pathname);
const catalog = await import(new URL('../../supabase/functions/_shared/catalog.ts', import.meta.url).pathname);
const external = await import(new URL('../../supabase/functions/_shared/externalTools.ts', import.meta.url).pathname);
const routes = await import(new URL('../../supabase/functions/clayware-api/routes.ts', import.meta.url).pathname);

const FN = '6f1d2c3b-4a59-4e8f-9b7c-1d2e3f4a5b6c';
const ME = '9a1c2e44-0d4b-4f53-9f7e-3b1c6a2d8e10';
const actor = { agent: 'Claude (MCP · OAuth)', userId: ME };
const yen = (n: number) => ({ amount: String(n), currency: 'JPY' });

// S002's billing and clearing, as the design office's definition reads it.
const raw = {
  intent: '請求を出し、入金で消し込む',
  types: [
    { key: 'client', kind: 'party', fields: [{ key: 'name', type: 'text' }] },
    { key: 'invoice', kind: 'commitment', fields: [
      { key: 'client', type: 'ref', ref: 'client' }, { key: 'issued_on', type: 'date' },
      { key: 'withholding', type: 'money', currency: 'JPY' }, { key: 'billed', type: 'money', currency: 'JPY' },
    ] },
    { key: 'deposit', kind: 'fact', fields: [{ key: 'payer', type: 'text' }, { key: 'amount', type: 'money', currency: 'JPY' }] },
    { key: 'allocation', kind: 'fact', fields: [
      { key: 'deposit', type: 'ref', ref: 'deposit' }, { key: 'invoice', type: 'ref', ref: 'invoice' },
      { key: 'amount', type: 'money', currency: 'JPY' },
    ] },
  ],
  matches: [{ key: 'clearing', label: '消し込み', type: 'allocation', amount: 'amount',
    commitment: { field: 'invoice', amount: 'billed' }, fact: { field: 'deposit', amount: 'amount' } }],
};
const definition = def.readDefinition(raw);

type Row = Record<string, unknown>;

/** The kernel as far as these tools use it: records append only, a
 *  reversal or restatement names a claim, a claim is reversed once. */
function fakeKernel() {
  const records: Row[] = [];
  let seq = 0;
  const fail = (message: string) => ({ data: null, error: { message, code: 'P0001' } });
  const moved = { count: 0 };
  const rpc = async (_name: string, args: { p_function_id: string; p_records: Row[]; p_agent: string | null; p_after_seq?: number }) => {
    // As the kernel under the function's lock: a record after the ones the
    // claims were checked against refuses the append.
    if (args.p_after_seq !== undefined && records.some((r) => r.function_id === args.p_function_id && (r.seq as number) > args.p_after_seq!)) {
      moved.count++;
      return { data: null, error: { message: 'The ledger moved after the claims were checked.', code: '40001' } };
    }
    const added: Row[] = [];
    for (const r of args.p_records) {
      if (r.target_id) {
        const t = [...records, ...added].find((x) => x.id === r.target_id);
        if (!t || t.action !== 'assert') return fail('The target is not a claim of this function.');
      }
      added.push({
        id: `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`, seq, function_id: args.p_function_id,
        function_published_at: '2026-11-01T00:00:00Z', kind: r.action === 'assert' ? 'fact' : null,
        type_key: null, fields: null, target_id: null, intake_key: null, row_key: null, occurred_on: null, note: null,
        ...r, recorded_at: `2026-11-${seq > 20 ? '30' : '29'}T00:00:${String(seq % 60).padStart(2, '0')}Z`, recorded_by: ME, agent: args.p_agent,
      });
    }
    records.push(...added);
    return { data: { ids: added.map((a) => a.id), inserted: added.length, skipped: 0 }, error: null };
  };
  const from = (table: string) => {
    const filters: [string, unknown][] = [];
    let range: [number, number] | null = null;
    const rows = () => {
      const src = table === 'sustainment_functions' ? [{ id: FN, status: 'published', definition: raw, activity_space_id: 'space' }] : records;
      const hit = src.filter((r) => filters.every(([k, v]) => (r as Row)[k] === v));
      return range ? hit.slice(range[0], range[1] + 1) : hit;
    };
    const q = {
      select: () => q,
      eq: (k: string, v: unknown) => { filters.push([k, v]); return q; },
      order: () => q,
      range: (a: number, b: number) => { range = [a, b]; return q; },
      maybeSingle: async () => ({ data: structuredClone(rows()[0] ?? null), error: null }),
      then: (resolve: (v: unknown) => void) => resolve({ data: structuredClone(rows()), error: null }),
    };
    return q;
  };
  return { db: { from, rpc } as never, records, moved };
}

const run = (db: unknown, name: string, input: Row) => tools.runSustainmentTool(db, name, input, actor);

async function assert(db: unknown, typeKey: string, fields: Row) {
  const r = await run(db, 'assertSustainmentRecord', { functionId: FN, typeKey, fields });
  if (!r.ok) throw new Error(r.error);
  return r.data.ids[0] as string;
}

/** S002's clients, invoices I1–I6 and deposits D1–D5. */
async function s002(db: unknown) {
  const c = {
    soramame: await assert(db, 'client', { name: 'ソラマメ食堂' }),
    nagisa: await assert(db, 'client', { name: 'ナギサ出版' }),
    kawasemi: await assert(db, 'client', { name: 'カワセミ住建' }),
    kirishima: await assert(db, 'client', { name: '霧島 ゆう' }),
  };
  const I: Record<string, string> = {};
  for (const [k, client, wh, billed] of [
    ['I1', c.soramame, 30630, 299370], ['I2', c.soramame, 14804, 144696], ['I3', c.soramame, 8168, 79832],
    ['I4', c.nagisa, 142940, 1177060], ['I5', c.kawasemi, 40840, 399160], ['I6', c.kirishima, 0, 55000],
  ] as const) I[k] = await assert(db, 'invoice', { client, issued_on: '2026-10-31', withholding: yen(wh), billed: yen(billed) });
  const D: Record<string, string> = {};
  for (const [k, amount] of [['D1', 500000], ['D2', 676620], ['D3', 523238], ['D4', 399160], ['D5', 55000]] as const) {
    D[k] = await assert(db, 'deposit', { payer: k, amount: yen(amount) });
  }
  return { c, I, D };
}

const leftOf = (p: { commitments: { id: string; left: { amount: string } | null }[] }, id: string) => p.commitments.find((x) => x.id === id)?.left?.amount;

describe('matches in the definition', () => {
  it('reads and checks a match', () => {
    expect(definition.matches).toHaveLength(1);
    expect(def.definitionErrors(definition)).toEqual([]);
    const bad = def.readDefinition({ ...raw, matches: [{ key: 'clearing', type: 'allocation', amount: 'deposit',
      commitment: { field: 'invoice', amount: 'client' }, fact: { field: 'amount', amount: 'amount' } }] });
    const messages = def.definitionErrors(bad).map((g: { message?: string; text?: string }) => JSON.stringify(g));
    expect(messages.length).toBeGreaterThanOrEqual(3);
  });
});

describe('matches and what is left (S002)', () => {
  it('C4: deposits matched to invoices for part of an amount leave 660 on I3, 440 on I4 and 1,100 in all', async () => {
    const { db } = fakeKernel();
    const { I, D } = await s002(db);
    for (const [d, i, amount] of [['D1', 'I4', 500000], ['D2', 'I4', 676620], ['D3', 'I1', 299370], ['D3', 'I2', 144696],
      ['D3', 'I3', 79172], ['D4', 'I5', 399160], ['D5', 'I6', 55000]] as const) {
      await assert(db, 'allocation', { deposit: D[d], invoice: I[i], amount: yen(amount) });
    }
    const got = await run(db, 'getSustainmentProjection', { functionId: FN });
    expect(got.ok).toBe(true);
    const p = got.data.matches[0];
    expect(['I1', 'I2', 'I5', 'I6'].map((k) => leftOf(p, I[k]))).toEqual(['0', '0', '0', '0']);
    expect(leftOf(p, I.I3)).toBe('660');
    expect(leftOf(p, I.I4)).toBe('440');
    expect(p.left.commitments).toEqual([yen(1100)]);
    expect(p.left.facts).toEqual([yen(0)]);

    const open = await run(db, 'getSustainmentProjection', { functionId: FN, open: true });
    expect(open.data.matches[0].commitments.map((x: { id: string }) => x.id)).toEqual([I.I3, I.I4]);
  });

  it('C7: a match corrected from I7 to I8 leaves 33,000 on I7 and nothing on I8', async () => {
    const { db } = fakeKernel();
    const { c } = await s002(db);
    const I7 = await assert(db, 'invoice', { client: c.kirishima, issued_on: '2026-11-30', withholding: yen(0), billed: yen(33000) });
    const I8 = await assert(db, 'invoice', { client: c.kirishima, issued_on: '2026-11-30', withholding: yen(0), billed: yen(22000) });
    const D6 = await assert(db, 'deposit', { payer: 'キリシマ ユウ', amount: yen(22000) });
    const wrong = await assert(db, 'allocation', { deposit: D6, invoice: I7, amount: yen(22000) });
    let p = (await run(db, 'getSustainmentProjection', { functionId: FN })).data.matches[0];
    expect([leftOf(p, I7), leftOf(p, I8)]).toEqual(['11000', '22000']);

    const fixed = await run(db, 'correctSustainmentRecord', { id: wrong, fields: { invoice: I8 } });
    expect(fixed.ok).toBe(true);
    p = (await run(db, 'getSustainmentProjection', { functionId: FN })).data.matches[0];
    expect([leftOf(p, I7), leftOf(p, I8)]).toEqual(['33000', '0']);
    expect(p.unresolved).toEqual([]);
  });

  it('refuses a match over the deposit’s amount, and a reference to a record of another type', async () => {
    const { db } = fakeKernel();
    const { I, D } = await s002(db);
    await assert(db, 'allocation', { deposit: D.D3, invoice: I.I1, amount: yen(299370) });
    const over = await run(db, 'assertSustainmentRecord', { functionId: FN, typeKey: 'allocation', fields: { deposit: D.D3, invoice: I.I4, amount: yen(300000) } });
    expect(over.ok).toBe(false);
    expect(over.error).toContain('超えます');

    const swapped = await run(db, 'assertSustainmentRecord', { functionId: FN, typeKey: 'allocation', fields: { deposit: I.I2, invoice: I.I2, amount: yen(100) } });
    expect(swapped.ok).toBe(false);
    expect(swapped.error).toContain('型「invoice」で、「deposit」ではありません');

    const nowhere = await run(db, 'assertSustainmentRecord', { functionId: FN, typeKey: 'invoice', fields: { client: '00000000-0000-4000-8000-999999999999', billed: yen(1) } });
    expect(nowhere.ok).toBe(false);

    const empty = await run(db, 'assertSustainmentRecord', { functionId: FN, typeKey: 'allocation', fields: { amount: yen(1) } });
    expect(empty.ok).toBe(false);
  });

  it('refuses correcting a side below what its matches settle, showing what is left and settled', async () => {
    const { db } = fakeKernel();
    const { I, D } = await s002(db);
    await assert(db, 'allocation', { deposit: D.D3, invoice: I.I1, amount: yen(200000) });
    const under = await run(db, 'correctSustainmentRecord', { id: I.I1, fields: { billed: yen(150000) } });
    expect(under.ok).toBe(false);
    expect(under.error).toContain('今の額は 299370 JPY、対応で当てた額は 200000 JPY（残り 99370 JPY）');
    expect(under.error).toContain('150000 JPY に直すと当てた額を下回ります');

    const gone = await run(db, 'correctSustainmentRecord', { id: I.I1, fields: { billed: null } });
    expect(gone.ok).toBe(false);
    expect(gone.error).toContain('額は消せません');

    // Down to what is settled, and a later correction of the correction, still go by it.
    const down = await run(db, 'correctSustainmentRecord', { id: I.I1, fields: { billed: yen(200000) } });
    expect(down.ok).toBe(true);
    const again = await run(db, 'correctSustainmentRecord', { id: down.data.ids[1], fields: { billed: yen(199999) } });
    expect(again.ok).toBe(false);
    const p = (await run(db, 'getSustainmentProjection', { functionId: FN })).data.matches[0];
    expect(leftOf(p, down.data.ids[1])).toBe('0');

    // The fact side too: D3 (523,238) with 200,000 settled.
    const dep = await run(db, 'correctSustainmentRecord', { id: D.D3, fields: { amount: yen(100000) } });
    expect(dep.ok).toBe(false);
    expect(dep.error).toContain('事実の側');
    expect((await run(db, 'correctSustainmentRecord', { id: D.D3, fields: { amount: yen(300000) } })).ok).toBe(true);
  });

  it('of two matches on one side sent at once, refuses the one that would settle more than the side', async () => {
    const k = fakeKernel();
    const { I, D } = await s002(k.db);
    const send = (deposit: string) => run(k.db, 'assertSustainmentRecord', { functionId: FN, typeKey: 'allocation', fields: { deposit, invoice: I.I1, amount: yen(200000) } });
    const both = await Promise.all([send(D.D1), send(D.D3)]);
    expect(k.moved.count).toBeGreaterThan(0);
    expect(both.filter((r) => r.ok)).toHaveLength(1);
    const refused = both.find((r) => !r.ok);
    expect(refused.error).toContain('超えます');
    const p = (await run(k.db, 'getSustainmentProjection', { functionId: FN })).data.matches[0];
    expect(leftOf(p, I.I1)).toBe('99370');
  });

  it('a match and a correction of its side sent at once leave nothing below zero', async () => {
    const k = fakeKernel();
    const { I, D } = await s002(k.db);
    const both = await Promise.all([
      run(k.db, 'assertSustainmentRecord', { functionId: FN, typeKey: 'allocation', fields: { deposit: D.D3, invoice: I.I1, amount: yen(299370) } }),
      run(k.db, 'correctSustainmentRecord', { id: I.I1, fields: { billed: yen(200000) } }),
    ]);
    expect(k.moved.count).toBeGreaterThan(0);
    expect(both.filter((r) => r.ok)).toHaveLength(1);
    const p = (await run(k.db, 'getSustainmentProjection', { functionId: FN })).data.matches[0];
    for (const s of p.commitments) expect(s.left.amount.startsWith('-')).toBe(false);
  });

  it('a reversed side leaves its matches unresolved, and asOf reads the ledger as it stood', async () => {
    const { db } = fakeKernel();
    const { I, D } = await s002(db);
    const m = await assert(db, 'allocation', { deposit: D.D5, invoice: I.I6, amount: yen(55000) });
    expect((await run(db, 'reverseSustainmentRecord', { id: D.D5 })).ok).toBe(true);
    const p = (await run(db, 'getSustainmentProjection', { functionId: FN })).data.matches[0];
    expect(p.unresolved).toEqual([m]);
    expect(leftOf(p, I.I6)).toBe('55000');

    const before = (await run(db, 'getSustainmentProjection', { functionId: FN, asOf: '2026-11-28' })).data.matches[0];
    expect(before.commitments).toEqual([]);
  });

  it('totals the withholding per client and year, and what is left per client', async () => {
    const { db } = fakeKernel();
    const { c, I, D } = await s002(db);
    await assert(db, 'allocation', { deposit: D.D3, invoice: I.I3, amount: yen(79172) });
    const t = (await run(db, 'getSustainmentProjection', { functionId: FN, totalType: 'invoice', totalSum: 'withholding', totalBy: 'client.name,issued_on.year' })).data.totals.groups;
    expect(t).toContainEqual({ by: { 'client.name': 'ソラマメ食堂', 'issued_on.year': '2026' }, count: 3, sum: [yen(53602)] });
    expect(t).toContainEqual({ by: { 'client.name': 'ナギサ出版', 'issued_on.year': '2026' }, count: 1, sum: [yen(142940)] });

    const left = (await run(db, 'getSustainmentProjection', { functionId: FN, totalType: 'invoice', totalSum: '$left', totalBy: 'client' })).data.totals.groups;
    expect(left.find((g: { by: Row }) => g.by.client === c.soramame).sum).toEqual([yen(299370 + 144696 + 660)]);

    const bad = await run(db, 'getSustainmentProjection', { functionId: FN, totalType: 'invoice', totalSum: 'client' });
    expect(bad.ok).toBe(false);
  });

  it('a record kept with a name in a reference is corrected by tying the name, and totalled by what it says', async () => {
    const k = fakeKernel();
    const { c } = await s002(k.db);
    // As taken in before references were checked: the client's name, not its id.
    await (k.db as { rpc: (name: string, args: unknown) => Promise<unknown> }).rpc('append_sustainment_records', { p_function_id: FN, p_agent: null, p_records: [
      { action: 'assert', source: 'ai', type_key: 'invoice', fields: { client: 'ソラマメ食堂', billed: yen(1000), withholding: yen(10), issued_on: '2026-12-01' } },
      { action: 'assert', source: 'ai', type_key: 'invoice', fields: { client: '昔の取引先', billed: yen(500), withholding: yen(5), issued_on: '2026-12-01' } },
    ] });
    const old = k.records.at(-2)!.id as string;
    const t = (await run(k.db, 'getSustainmentProjection', { functionId: FN, totalType: 'invoice', totalSum: 'withholding', totalBy: 'client' })).data.totals.groups;
    expect(t).toContainEqual({ by: { client: '昔の取引先' }, count: 1, sum: [yen(5)] });
    expect(t).toContainEqual({ by: { client: 'ソラマメ食堂' }, count: 1, sum: [yen(10)] });

    const fixed = await run(k.db, 'correctSustainmentRecord', { id: old, fields: { withholding: yen(20) } });
    expect(fixed.ok).toBe(true);
    expect(k.records.at(-1)!.fields).toMatchObject({ client: c.soramame });
  });

  it('ties a reference given as a name to the one record it names', () => {
    const rows = [{ id: 'c1', seq: 1, action: 'assert', type_key: 'client', fields: { name: 'ソラマメ食堂' }, target_id: null, recorded_at: '2026-11-01T00:00:00Z' }];
    const lookup = ledger.ledgerLookup(rows);
    const type = definition.types.find((t: { key: string }) => t.key === 'invoice');
    expect(ledger.resolveReferences(definition, type, { client: 'ソラマメ食堂' }, lookup)).toEqual({ fields: { client: 'c1' }, errors: [] });
    expect(ledger.resolveReferences(definition, type, { client: 'ナギサ出版' }, lookup).errors).toHaveLength(1);
  });
});

describe('the projection on the entries', () => {
  it('is a read in the catalog, on the REST API and for a read-only token', () => {
    expect(catalog.catalogTool('getSustainmentProjection')?.area).toBe('sustainment');
    expect(catalog.catalogTool('getSustainmentProjection').effect).toBe('read');
    expect(external.externalToolDefs('read').map((t: { name: string }) => t.name)).toContain('getSustainmentProjection');
    expect(routes.ROUTES.some((r: { tool: string }) => r.tool === 'getSustainmentProjection')).toBe(true);
  });
});
