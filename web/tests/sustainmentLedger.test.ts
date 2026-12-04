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

// S001's card statement, as the household's definition reads it. The
// column names, the currency and the date format are the company's values.
const definition = def.readDefinition({
  intent: '世帯が月の予算を守る',
  types: [
    { key: 'card_line', kind: 'fact', fields: [
      { key: 'day', type: 'date' }, { key: 'shop', type: 'text' }, { key: 'amount', type: 'money' },
      { key: 'category', type: 'choice', options: ['food', 'daily', 'fixed'] },
    ] },
  ],
  intakes: [
    { key: 'card_csv', type: 'card_line', columns: { day: '利用日', shop: '利用店名', amount: '利用金額' },
      row_key: ['day', 'shop', 'amount'], occurred: 'day', currency: 'JPY', date_format: 'yyyy/MM/dd' },
  ],
});

const CSV = [
  '﻿利用日,利用店名,利用金額,支払区分',
  '2026/10/01,"Shop A, Ltd.","1,280",1回',
  '2026/10/03,Shop B,560,1回',
  '2026/10/03,Shop B,560,1回',
  '',
  '2026/10/07,Shop C,-300,1回',
].join('\r\n');

type Row = Record<string, unknown>;

/**
 * The kernel as the migration defines it, for the tools' side of the
 * flow: records append only, an intake's row key is kept once, a claim is
 * confirmed or reversed once and never confirmed after a reversal, and a
 * restatement names a claim of the same type.
 */
function fakeKernel(status = 'published') {
  const records: Row[] = [];
  let seq = 0;
  const fail = (message: string, code = 'P0001') => ({ data: null, error: { message, code } });
  const rpc = async (name: string, args: { p_function_id: string; p_records: Row[]; p_agent: string | null }) => {
    expect(name).toBe('append_sustainment_records');
    if (status !== 'published') return fail('The function is a draft; records go only into a published function.');
    const added: Row[] = [];
    let skipped = 0;
    const all = () => [...records, ...added];
    for (const r of args.p_records) {
      if (r.source === 'intake' && all().some((x) => x.source === 'intake' && x.intake_key === r.intake_key && x.row_key === r.row_key)) { skipped++; continue; }
      if (r.target_id) {
        const t = all().find((x) => x.id === r.target_id);
        if (!t || t.action !== 'assert') return fail('The target is not a claim of this function.');
        if (r.action === 'assert' && t.type_key !== r.type_key) return fail('A claim restates only a claim of the same type.');
        if (r.action !== 'assert' && all().some((x) => x.target_id === t.id && x.action === 'reverse')) return fail('The claim has been reversed.');
        if (r.action === 'confirm' && all().some((x) => x.target_id === t.id && x.action === 'confirm')) return fail('duplicate key', '23505');
        // A confirmed record is corrected by a proposal (20270215090000).
        const confirmed = all().some((x) => x.target_id === t.id && x.action === 'confirm');
        const reversed = all().some((x) => x.target_id === t.id && x.action === 'reverse');
        if (r.action === 'reverse' && (r.evidence as Row | undefined)?.corrects === true && confirmed) {
          return fail('A confirmed record is not reversed to correct it: its correction is proposed (a claim restating it) and takes effect when that is confirmed.');
        }
        if (r.action !== 'confirm' && (t.evidence as Row | null)?.proposes === true && !confirmed
          && (r.action === 'assert' || (r.evidence as Row | undefined)?.corrects === true)) {
          return fail('The claim is a proposed correction that was not confirmed; it is not restated. Reject it and propose the correction of the record again.');
        }
        if (r.action === 'assert' && confirmed && !reversed) r.evidence = { ...(r.evidence as Row | undefined), proposes: true };
        if (r.action === 'confirm' && (t.evidence as Row | null)?.proposes === true
          && all().some((x) => x.target_id === t.target_id && x.action === 'reverse')) {
          return fail('The record this proposal corrects has been reversed; the proposal is no longer confirmed. Reject it.');
        }
      }
      const push = (rec: Row) => added.push({
        id: `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`, seq, function_id: args.p_function_id,
        function_published_at: '2026-11-01T00:00:00Z', kind: rec.action === 'assert' ? 'fact' : null,
        type_key: null, fields: null, target_id: null, intake_key: null, row_key: null, occurred_on: null, note: null, evidence: null,
        ...rec, recorded_at: `2026-11-29T00:00:${String(seq).padStart(2, '0')}Z`, recorded_by: ME, agent: args.p_agent,
      });
      push(r);
      // A proposal confirmed: the kernel reverses the record it corrects.
      const proposal = r.action === 'confirm' ? all().find((x) => x.id === r.target_id && (x.evidence as Row | null)?.proposes === true) : undefined;
      if (proposal) push({ action: 'reverse', source: r.source, target_id: proposal.target_id, evidence: { corrects: true, accepts: proposal.id } });
    }
    records.push(...added);
    return { data: { ids: added.map((a) => a.id), inserted: added.length, skipped }, error: null };
  };
  const from = (table: string) => {
    const filters: [string, unknown][] = [];
    let range: [number, number] | null = null;
    const rows = () => {
      const src = table === 'sustainment_functions'
        ? [{ id: FN, status, definition }]
        : records;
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
  return { db: { from, rpc } as never, records };
}

const run = (db: unknown, name: string, input: Row) => tools.runSustainmentTool(db, name, input, actor);

describe('the definition’s intakes', () => {
  it('reads and checks an intake', () => {
    expect(def.definitionErrors(definition)).toEqual([]);
    expect(definition.intakes[0]).toMatchObject({ key: 'card_csv', type: 'card_line', currency: 'JPY' });
  });

  it('reports what an intake cannot read', () => {
    const bad = def.readDefinition({
      types: [{ key: 'line', kind: 'fact', fields: [{ key: 'amount', type: 'money' }, { key: 'note', type: 'text' }] }],
      intakes: [
        { key: 'a', type: 'line', columns: { amount: 'Betrag', missing: 'X' }, row_key: ['note'], occurred: 'note', decimal: ';', date_format: 'dd.MM' },
        { key: 'b', type: 'nope', columns: {} },
      ],
    });
    const messages = def.definitionErrors(bad).map((g: { message: string }) => g.message);
    expect(messages).toEqual(expect.arrayContaining([
      'Intake “{intake}” must write amounts with “.” or “,” as the decimal mark.',
      'Intake “{intake}” has a date format that does not use each of yyyy, MM and dd once.',
      'Intake “{intake}” reads into “{field}”, which is not a field of {type}.',
      'Intake “{intake}” reads an amount into “{field}” and needs a currency for it.',
      'Intake “{intake}” tells rows apart by “{field}”, which it does not read.',
      'Intake “{intake}” takes the day it happened from “{field}”, which is not a date it reads.',
      'Intake “{intake}” reads into “{type}”, which is not a type.',
    ]));
  });

  it('takes intakes through the definition tools, refusing columns that are not text', () => {
    const next = tools.applyDefinitionInput(def.readDefinition({}), { intakes: [{ key: 'x', type: 't', columns: { a: 'A' } }] });
    expect(next.intakes).toEqual([{ key: 'x', type: 't', columns: { a: 'A' } }]);
    expect(() => tools.applyDefinitionInput(def.readDefinition({}), { intakes: [{ key: 'x', type: 't', columns: { a: 1 } }] })).toThrow(/columns/);
  });
});

describe('reading a source', () => {
  it('reads quoted cells, line breaks and a byte order mark', () => {
    expect(ledger.parseCsv('﻿a,b\r\n"x, y","he said ""hi"""\n"multi\nline",z\n')).toEqual([
      ['a', 'b'], ['x, y', 'he said "hi"'], ['multi\nline', 'z'],
    ]);
    expect(() => ledger.parseCsv('a\n"open')).toThrow();
  });

  it('reads amounts and days as the company writes them', () => {
    expect(ledger.readAmount('1,280')).toBe('1280');
    expect(ledger.readAmount('€ 1.234,50', ',')).toBe('1234.50');
    expect(ledger.readAmount('(300)')).toBe('-300');
    expect(ledger.readAmount('300-')).toBe('-300');
    expect(ledger.readAmount('abc')).toBeNull();
    expect(ledger.readDay('2026/10/01', 'yyyy/MM/dd')).toBe('2026-10-01');
    expect(ledger.readDay('7.3.2026', 'd.M.yyyy')).toBe('2026-03-07');
    expect(ledger.readDay('2026/02/30', 'yyyy/MM/dd')).toBeNull();
    expect(ledger.readDay('20261001')).toBe('2026-10-01');
  });

  it('keys each row by what it says and how many identical rows came before it', () => {
    const rows = ledger.csvObjects(CSV);
    const first = ledger.intakeRecords(definition, 'card_csv', rows);
    expect(first.errors).toEqual([]);
    expect(first.rows).toBe(4);
    const keys = first.records.map((r: Row) => r.row_key);
    expect(new Set(keys).size).toBe(4);
    expect(first.records[0]).toMatchObject({
      source: 'intake', type_key: 'card_line', occurred_on: '2026-10-01',
      fields: { day: '2026-10-01', shop: 'Shop A, Ltd.', amount: { amount: '1280', currency: 'JPY' } },
    });
    // The same rows written another way give the same keys.
    const again = ledger.intakeRecords(definition, 'card_csv', rows.map((r: Row) => ({ ...r, 利用金額: String(r['利用金額']).replace(',', '') })));
    expect(again.records.map((r: Row) => r.row_key)).toEqual(keys);
  });

  it('refuses a row it cannot read, and a missing column, with where', () => {
    const bad = ledger.intakeRecords(definition, 'card_csv', [{ 利用日: '10/01', 利用店名: 'x', 利用金額: '1' }]);
    expect(bad.errors[0]).toMatch(/データの 1 行目.*の「利用日」/);
    expect(() => ledger.intakeRecords(definition, 'card_csv', [{ 利用日: '2026/10/01' }])).toThrow(/利用店名/);
    expect(() => ledger.intakeRecords(definition, 'nope', [])).toThrow(/card_csv/);
  });
});

describe('the ledger’s tools (S001)', () => {
  it('C2: the same statement taken in twice leaves as many records as rows', async () => {
    const { db, records } = fakeKernel();
    const first = await run(db, 'ingestSustainmentRecords', { functionId: FN, intake: 'card_csv', csv: CSV, note: 'card-2026-10.csv' });
    expect(first).toMatchObject({ ok: true, data: { rows: 4, inserted: 4, skipped: 0 } });
    const second = await run(db, 'ingestSustainmentRecords', { functionId: FN, intake: 'card_csv', csv: CSV });
    expect(second).toMatchObject({ ok: true, data: { rows: 4, inserted: 0, skipped: 4 } });
    expect(records).toHaveLength(4);
    const list = await run(db, 'listSustainmentRecords', { functionId: FN });
    expect(list.data.counts).toEqual({ claim: 4, confirmed: 0, reversed: 0, total: 4 });
  });

  it('takes nothing in from a draft, or when one row cannot be read', async () => {
    const draft = fakeKernel('draft');
    expect(await run(draft.db, 'ingestSustainmentRecords', { functionId: FN, intake: 'card_csv', csv: CSV }))
      .toMatchObject({ ok: false, error: expect.stringMatching(/公開済み/) });
    const { db, records } = fakeKernel();
    const res = await run(db, 'ingestSustainmentRecords', { functionId: FN, intake: 'card_csv', csv: `${CSV}\r\n2026/13/01,Shop D,10,1回` });
    expect(res).toMatchObject({ ok: false, error: expect.stringMatching(/何も取り込んでいません/) });
    expect(records).toHaveLength(0);
  });

  it('records what a person writes on the app’s own screens as theirs, checked as every write is', async () => {
    const { db } = fakeKernel();
    const me = { ...actor, agent: 'Clayware (API)', person: true };
    const as = (name: string, input: Row) => tools.runSustainmentTool(db, name, input, me);
    const written = await as('assertSustainmentRecord', { functionId: FN, typeKey: 'card_line', fields: { shop: 'Shop Z', category: 'food' } });
    expect(written).toMatchObject({ ok: true });
    expect(await as('assertSustainmentRecord', { functionId: FN, typeKey: 'card_line', fields: { category: 'travel' } })).toMatchObject({ ok: false });
    expect(await as('correctSustainmentRecord', { id: written.data.ids[0], fields: { shop: 'Shop Y' } })).toMatchObject({ ok: true });
    const views = (await run(db, 'listSustainmentRecords', { functionId: FN })).data.records;
    expect(views.map((v: Row) => v.source)).toEqual(['person', 'person']);
    expect(views[0].reversed).toMatchObject({ source: 'person', by: ME });
  });

  it('C4: an AI’s category stays a claim until a person confirms it, with who and when', async () => {
    const { db } = fakeKernel();
    await run(db, 'ingestSustainmentRecords', { functionId: FN, intake: 'card_csv', csv: CSV });
    const line = (await run(db, 'listSustainmentRecords', { functionId: FN })).data.records[0];
    const draft = await run(db, 'assertSustainmentRecord', {
      functionId: FN, typeKey: 'card_line', restates: line.id,
      fields: { ...line.fields, category: 'food' }, occurredOn: line.occurredOn,
    });
    expect(draft.ok).toBe(true);
    const [draftId] = draft.data.ids;
    let views = (await run(db, 'listSustainmentRecords', { functionId: FN })).data.records;
    expect(views.find((v: Row) => v.id === draftId)).toMatchObject({ stage: 'claim', source: 'ai', restates: line.id, confirmed: null });
    expect(views.find((v: Row) => v.id === line.id)).toMatchObject({ current: false, restatedBy: [draftId] });

    expect(await run(db, 'confirmSustainmentRecord', { id: draftId, note: '本人が確定と言った' })).toMatchObject({ ok: true });
    views = (await run(db, 'listSustainmentRecords', { functionId: FN, stage: 'confirmed' })).data.records;
    expect(views).toHaveLength(1);
    // Who (whose authority), when, and through which client — recorded as an AI's act.
    expect(views[0].confirmed).toMatchObject({ by: ME, source: 'ai', agent: actor.agent, at: expect.any(String) });
    expect(await run(db, 'confirmSustainmentRecord', { id: draftId }))
      .toMatchObject({ ok: false, error: expect.stringMatching(/一度だけ/) });
  });

  it('leaves one current claim when a row, an AI’s draft over it and a correction meet', async () => {
    const setup = async () => {
      const k = fakeKernel();
      await run(k.db, 'ingestSustainmentRecords', { functionId: FN, intake: 'card_csv', csv: CSV });
      const row = (await run(k.db, 'listSustainmentRecords', { functionId: FN })).data.records[0];
      const draft = await run(k.db, 'assertSustainmentRecord', { functionId: FN, typeKey: 'card_line', restates: row.id, fields: { ...row.fields, category: 'food' } });
      return { ...k, row, draftId: draft.data.ids[0] as string };
    };
    const currentOf = async (db: unknown, row: Row) => (await run(db, 'listSustainmentRecords', { functionId: FN, current: true })).data.records
      .filter((r: Row) => (r.fields as Row).shop === (row.fields as Row).shop).map((r: Row) => r.id);

    // The draft is corrected: only the correction stands, not the row again.
    const a = await setup();
    const fixA = await run(a.db, 'correctSustainmentRecord', { id: a.draftId, fields: { category: 'daily' } });
    expect(await currentOf(a.db, a.row)).toEqual([fixA.data.ids[1]]);

    // The row is corrected after the draft: the draft is left behind.
    const b = await setup();
    const fixB = await run(b.db, 'correctSustainmentRecord', { id: b.row.id, fields: { shop: 'Shop A, Ltd.', amount: { amount: '1300', currency: 'JPY' } } });
    expect(await currentOf(b.db, b.row)).toEqual([fixB.data.ids[1]]);

    // The draft is only reversed: the row stands again.
    const c = await setup();
    await run(c.db, 'reverseSustainmentRecord', { id: c.draftId, note: '区分が違う' });
    expect(await currentOf(c.db, c.row)).toEqual([c.row.id]);
  });

  it('C7: a correction leaves the original, its reversal and the new record in the history', async () => {
    const { db } = fakeKernel();
    await run(db, 'ingestSustainmentRecords', { functionId: FN, intake: 'card_csv', csv: CSV });
    const line = (await run(db, 'listSustainmentRecords', { functionId: FN })).data.records[1];
    const fixed = await run(db, 'correctSustainmentRecord', {
      id: line.id, fields: { amount: { amount: '650', currency: 'JPY' } }, note: '金額の誤り',
    });
    expect(fixed.ok).toBe(true);
    expect(fixed.data.proposes).toBeUndefined();
    const history = (await run(db, 'getSustainmentRecordHistory', { id: line.id })).data;
    expect(history.map((r: Row) => r.action)).toEqual(['assert', 'reverse', 'assert']);
    const fresh = history[2];
    expect(fresh).toMatchObject({ target_id: line.id, fields: { shop: 'Shop B', amount: { amount: '650', currency: 'JPY' } }, recorded_by: ME });
    // The history reads the same from the new record.
    expect((await run(db, 'getSustainmentRecordHistory', { id: fresh.id })).data).toHaveLength(3);
    const current = (await run(db, 'listSustainmentRecords', { functionId: FN, current: true })).data.records;
    expect(current.map((r: Row) => r.id)).toContain(fresh.id);
    expect(current.map((r: Row) => r.id)).not.toContain(line.id);
    expect(await run(db, 'correctSustainmentRecord', { id: line.id, fields: { shop: 'x' } }))
      .toMatchObject({ ok: false, error: expect.stringMatching(/打ち消されています/) });
  });

  it('a confirmed record stays until its correction, proposed, is confirmed (S007 C3)', async () => {
    const { db } = fakeKernel();
    await run(db, 'ingestSustainmentRecords', { functionId: FN, intake: 'card_csv', csv: CSV });
    const line = (await run(db, 'listSustainmentRecords', { functionId: FN })).data.records[1];
    await run(db, 'confirmSustainmentRecord', { id: line.id });
    const fixed = await run(db, 'correctSustainmentRecord', {
      id: line.id, fields: { amount: { amount: '650', currency: 'JPY' } }, note: '金額の誤り',
    });
    expect(fixed).toMatchObject({ ok: true, data: { proposes: line.id, proposal: expect.stringMatching(/訂正の提案/) } });
    // Only the proposal went in: the confirmed record is not reversed.
    let history = (await run(db, 'getSustainmentRecordHistory', { id: line.id })).data;
    expect(history.map((r: Row) => r.action)).toEqual(['assert', 'confirm', 'assert']);
    const proposal = history[2];
    let records = (await run(db, 'listSustainmentRecords', { functionId: FN })).data.records as Row[];
    expect(records.find((r) => r.id === line.id)).toMatchObject({ stage: 'confirmed', current: true });
    expect(records.find((r) => r.id === proposal.id)).toMatchObject({ stage: 'claim', current: false, proposes: line.id });
    // A pending proposal is not corrected: it is rejected and proposed again.
    expect(await run(db, 'correctSustainmentRecord', { id: proposal.id, fields: { shop: 'x' } }))
      .toMatchObject({ ok: false, error: expect.stringMatching(/訂正の提案で、まだ確定していないか却下されています/) });
    // Confirming the proposal reverses the original in the same write.
    expect((await run(db, 'confirmSustainmentRecord', { id: proposal.id })).ok).toBe(true);
    history = (await run(db, 'getSustainmentRecordHistory', { id: line.id })).data;
    expect(history.map((r: Row) => r.action)).toEqual(['assert', 'confirm', 'assert', 'confirm', 'reverse']);
    expect(history[4]).toMatchObject({ target_id: line.id, evidence: { corrects: true, accepts: proposal.id } });
    records = (await run(db, 'listSustainmentRecords', { functionId: FN })).data.records as Row[];
    expect(records.find((r) => r.id === line.id)).toMatchObject({ stage: 'reversed', current: false });
    expect(records.find((r) => r.id === proposal.id)).toMatchObject({ stage: 'confirmed', current: true, proposes: null });
  });

  it('refuses fields the type does not have or cannot hold', async () => {
    const { db } = fakeKernel();
    expect(await run(db, 'assertSustainmentRecord', { functionId: FN, typeKey: 'card_line', fields: { tip: '1' } }))
      .toMatchObject({ ok: false, error: expect.stringMatching(/項目ではありません/) });
    expect(await run(db, 'assertSustainmentRecord', { functionId: FN, typeKey: 'card_line', fields: { category: 'travel' } }))
      .toMatchObject({ ok: false, error: expect.stringMatching(/選択肢/) });
    expect(await run(db, 'assertSustainmentRecord', { functionId: FN, typeKey: 'card_line', fields: { amount: { amount: '1', currency: 'yen' } } }))
      .toMatchObject({ ok: false, error: expect.stringMatching(/ISO 4217/) });
  });
});

describe('the ledger on the entries', () => {
  const names = ['listSustainmentRecords', 'getSustainmentRecordHistory', 'ingestSustainmentRecords', 'assertSustainmentRecord',
    'confirmSustainmentRecord', 'reverseSustainmentRecord', 'correctSustainmentRecord'];

  it('is in the catalog under sustainment: reads everywhere, writes from the panel and outside', () => {
    for (const n of names) expect(catalog.catalogTool(n)?.area).toBe('sustainment');
    expect(catalog.catalogTool('listSustainmentRecords').effect).toBe('read');
    expect(catalog.catalogTool('correctSustainmentRecord').effect).toBe('write');
    expect(catalog.offeredIn('element', catalog.catalogTool('getSustainmentRecordHistory'))).toBe(true);
    expect(catalog.offeredIn('element', catalog.catalogTool('ingestSustainmentRecords'))).toBe(false);
    expect(catalog.offeredIn('external', catalog.catalogTool('ingestSustainmentRecords'))).toBe(true);
  });

  it('is on the REST API, and a read-only token reaches only the reads', () => {
    const offered = (access: string) => external.externalToolDefs(access).map((t: { name: string }) => t.name);
    for (const n of names) expect(offered('read_write')).toContain(n);
    expect(offered('read')).toContain('listSustainmentRecords');
    expect(offered('read')).not.toContain('confirmSustainmentRecord');
    for (const n of names) expect(routes.ROUTES.some((r: { tool: string }) => r.tool === n)).toBe(true);
  });
});
