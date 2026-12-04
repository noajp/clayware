import { describe, expect, it } from 'vitest';

const ledger = await import(new URL('../../supabase/functions/_shared/sustainment/sustainmentLedger.ts', import.meta.url).pathname);
const def = await import(new URL('../../supabase/functions/_shared/sustainment/sustainmentDefinition.ts', import.meta.url).pathname);
const tools = await import(new URL('../../supabase/functions/_shared/sustainment/sustainmentTools.ts', import.meta.url).pathname);

// S005 C6: a usage export sent again with three rows corrected. The column
// names and the unit are the company's values.
const FN = '6f1d2c3b-4a59-4e8f-9b7c-1d2e3f4a5b6c';
const ME = '9a1c2e44-0d4b-4f53-9f7e-3b1c6a2d8e10';
const actor = { agent: 'Claude (MCP · OAuth)', userId: ME };

type Row = Record<string, unknown>;

const definitionWith = (onChange?: string) => def.readDefinition({
  types: [{ key: 'usage', kind: 'fact', fields: [
    { key: 'customer_id', type: 'text' }, { key: 'date', type: 'date' }, { key: 'calls', type: 'quantity', unit: 'calls' },
    { key: 'plan', type: 'text' },
  ] }],
  intakes: [{
    key: 'usage_csv', type: 'usage', columns: { customer_id: '顧客の識別子', date: '日付', calls: '回数' },
    row_key: ['customer_id', 'date'], occurred: 'date', ...(onChange ? { on_change: onChange } : {}),
  }],
  closings: [{ key: 'month', types: ['usage'], role: 'owner' }],
});

const FIRST = ['顧客の識別子,日付,回数',
  'acct_1002,2026-10-12,50000', 'acct_1002,2026-10-13,100000', 'acct_1002,2026-10-14,100000',
  'acct_1002,2026-10-15,100000', 'acct_1002,2026-10-16,50000'].join('\n');
const FIX = ['顧客の識別子,日付,回数',
  'acct_1002,2026-10-13,50000', 'acct_1002,2026-10-14,50000', 'acct_1002,2026-10-15,50000'].join('\n');

/** The kernel as the migrations define it, as far as an intake's
 *  correction needs: an intake's row key is kept once, an intake's claim
 *  restates exactly when its row key carries a version, a claim is
 *  reversed once, and a correction's reversal is followed by its claim. */
function fakeKernel(definition: unknown, closings: Row[] = []) {
  const records: Row[] = [];
  let seq = 0;
  const fail = (message: string, code = 'P0001') => ({ data: null, error: { message, code } });
  const rpc = async (name: string, args: { p_function_id: string; p_records: Row[]; p_agent: string | null; p_after_seq?: number }) => {
    expect(name).toBe('append_sustainment_records');
    if (args.p_after_seq !== undefined && records.some((r) => (r.seq as number) > args.p_after_seq!)) return fail('moved', '40001');
    const added: Row[] = [];
    let skipped = 0;
    const all = () => [...records, ...added];
    for (const r of args.p_records) {
      if (r.source === 'intake' && all().some((x) => x.source === 'intake' && x.intake_key === r.intake_key && x.row_key === r.row_key)) { skipped++; continue; }
      if (r.source === 'intake' && (r.target_id == null) !== !/@[0-9]+$/.test(String(r.row_key))) return fail('violates check constraint sustainment_records_intake_restates');
      if (r.target_id) {
        const t = all().find((x) => x.id === r.target_id);
        if (!t || t.action !== 'assert') return fail('The target is not a claim of this function.');
        if (r.action !== 'assert' && all().some((x) => x.target_id === t.id && x.action === 'reverse')) return fail('The claim has been reversed.');
      }
      added.push({
        id: `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`, seq, function_id: args.p_function_id,
        function_published_at: '2026-11-01T00:00:00Z', kind: r.action === 'assert' ? 'fact' : null,
        type_key: null, fields: null, target_id: null, intake_key: null, row_key: null, occurred_on: null, note: null, evidence: null,
        ...r, recorded_at: `2026-11-29T00:00:${String(seq).padStart(2, '0')}Z`, recorded_by: ME, agent: args.p_agent,
      });
    }
    for (const r of added) {
      if (r.action === 'reverse' && (r.evidence as Row | null)?.corrects === true
        && !added.some((x) => x.action === 'assert' && x.target_id === r.target_id && (x.seq as number) > (r.seq as number))) {
        return fail('A correction restates the claim it reverses; no new claim followed the reversal.');
      }
    }
    records.push(...added);
    return { data: { ids: added.map((a) => a.id), inserted: added.length, skipped }, error: null };
  };
  const from = (table: string) => {
    const filters: [string, unknown][] = [];
    let range: [number, number] | null = null;
    const rows = () => {
      const src = table === 'sustainment_functions' ? [{ id: FN, status: 'published', definition, activity_space_id: 'space' }]
        : table === 'sustainment_closings' ? closings : records;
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
const ingest = (db: unknown, csv: string, note?: string) => run(db, 'ingestSustainmentRecords', { functionId: FN, intake: 'usage_csv', csv, ...(note ? { note } : {}) });
const current = async (db: unknown) => (await run(db, 'listSustainmentRecords', { functionId: FN, current: true })).data.records as Row[];
const callsOn = (rows: Row[], day: string) => rows.filter((r) => (r.fields as Row).date === day).map((r) => ((r.fields as Row).calls as Row).amount);

describe('an intake’s on_change', () => {
  it('is checked when the definition is saved', () => {
    expect(def.definitionErrors(definitionWith('restate'))).toEqual([]);
    expect(definitionWith('restate').intakes[0].on_change).toBe('restate');
    const messages = (d: unknown) => def.definitionErrors(d).map((g: { message: string }) => g.message);
    expect(messages(definitionWith('overwrite'))).toContain('Intake “{intake}” handles a changed row by “{on_change}”, which is not one of skip or restate.');
    const file = def.readDefinition({
      types: [{ key: 'doc', kind: 'fact', fields: [{ key: 'total', type: 'text' }] }],
      intakes: [{ key: 'pdf', type: 'doc', reads: 'file', columns: { total: 'Total' }, on_change: 'restate' }],
    });
    expect(messages(file)).toContain('Intake “{intake}” reads a file, and a changed file is another file; leave out on_change.');
    expect(() => tools.applyDefinitionInput(def.readDefinition({}), { intakes: [{ key: 'x', type: 't', columns: { a: 'A' }, on_change: 1 }] })).toThrow(/on_change/);
  });
});

describe('a row sent again corrected (S005 C6)', () => {
  it('restate: the three rows become a reversal and a new claim from the intake, and the next send is skipped', async () => {
    const { db, records } = fakeKernel(definitionWith('restate'));
    expect(await ingest(db, FIRST)).toMatchObject({ ok: true, data: { inserted: 5, skipped: 0 } });

    const fixed = await ingest(db, FIX, 'usage-fix-2026-11-20.csv');
    expect(fixed).toMatchObject({ ok: true, data: { rows: 3, inserted: 0, restated: 3, skipped: 0 } });
    expect(fixed.data.changed).toHaveLength(3);
    expect(fixed.data.changed[0]).toMatchObject({
      row: 1, restatedAs: expect.stringMatching(/#0@2$/),
      differences: [{ field: 'calls', was: { amount: '100000', unit: 'calls' }, now: { amount: '50000', unit: 'calls' } }],
    });
    const now = await current(db);
    expect(now).toHaveLength(5);
    for (const day of ['2026-10-13', '2026-10-14', '2026-10-15']) expect(callsOn(now, day)).toEqual(['50000']);
    expect(callsOn(now, '2026-10-12')).toEqual(['50000']);

    // The same correction again: nothing changes.
    const before = records.length;
    const again = await ingest(db, FIX);
    expect(again).toMatchObject({ ok: true, data: { inserted: 0, restated: 0, skipped: 3 } });
    expect(again.data.changed).toBeUndefined();
    expect(records.length).toBe(before);

    // 10-14's history: the measurement, its reversal and the correction, both from the intake.
    const day14 = now.find((r) => (r.fields as Row).date === '2026-10-14')!;
    const history = (await run(db, 'getSustainmentRecordHistory', { id: day14.id })).data as Row[];
    expect(history.map((h) => [h.action, h.source, h.intake_key])).toEqual([
      ['assert', 'intake', 'usage_csv'], ['reverse', 'ai', null], ['assert', 'intake', 'usage_csv'],
    ]);
    expect(history[1].evidence).toMatchObject({ corrects: true, intake: { key: 'usage_csv' } });
    expect(history[2]).toMatchObject({ note: 'usage-fix-2026-11-20.csv', target_id: history[0].id });
  });

  it('restate keeps the fields the intake does not read, and a second correction takes the next version', async () => {
    const { db } = fakeKernel(definitionWith('restate'));
    await ingest(db, FIRST);
    const row = (await current(db)).find((r) => (r.fields as Row).date === '2026-10-13')!;
    await run(db, 'assertSustainmentRecord', { functionId: FN, typeKey: 'usage', restates: row.id, fields: { ...(row.fields as Row), plan: 'pro' } });
    await ingest(db, FIX);
    const again = await ingest(db, FIX.replace('2026-10-13,50000', '2026-10-13,60000'));
    expect(again.data).toMatchObject({ restated: 1, skipped: 2 });
    expect(again.data.changed[0].restatedAs).toMatch(/@3$/);
    const now = (await current(db)).filter((r) => (r.fields as Row).date === '2026-10-13');
    expect(now).toHaveLength(1);
    expect(now[0].fields).toMatchObject({ plan: 'pro', calls: { amount: '60000', unit: 'calls' } });
  });

  it('does not undo a person’s correction when the same file comes in again, nor count a number written another way', async () => {
    const { db, records } = fakeKernel(definitionWith('restate'));
    await ingest(db, FIRST);
    const row = (await current(db)).find((r) => (r.fields as Row).date === '2026-10-13')!;
    await run(db, 'correctSustainmentRecord', { id: row.id, fields: { calls: { amount: '70000', unit: 'calls' } }, note: '人が直した' });
    const before = records.length;
    const again = await ingest(db, FIRST.replace('2026-10-14,100000', '2026-10-14,100000.00'));
    expect(again).toMatchObject({ ok: true, data: { inserted: 0, restated: 0, skipped: 5 } });
    expect(again.data.changed).toBeUndefined();
    expect(records.length).toBe(before);
    expect(callsOn(await current(db), '2026-10-13')).toEqual(['70000']);
    // The source's own correction is still taken, over the person's.
    const fixed = await ingest(db, FIX);
    expect(fixed.data).toMatchObject({ restated: 3 });
    expect(fixed.data.changed[0].differences[0]).toMatchObject({ was: { amount: '100000' }, now: { amount: '50000' } });
    expect(callsOn(await current(db), '2026-10-13')).toEqual(['50000']);
  });

  it('skip (the default) takes nothing in and names the three rows that differ', async () => {
    const { db, records } = fakeKernel(definitionWith());
    await ingest(db, FIRST);
    const res = await ingest(db, FIX);
    expect(res).toMatchObject({ ok: true, data: { inserted: 0, restated: 0, skipped: 3 } });
    expect(res.data.changed.map((c: Row) => [c.row, (c.differences as Row[])[0].field, c.restatedAs])).toEqual([
      [1, 'calls', undefined], [2, 'calls', undefined], [3, 'calls', undefined],
    ]);
    expect(records).toHaveLength(5);
  });

  it('a row of a closed period is not corrected and is named with why; the others are', async () => {
    const closings = [{ id: 'c1', seq: 1, function_id: FN, closing_key: 'month', period_from: '2026-10-01', period_to: '2026-10-13', types: ['usage'] }];
    const { db } = fakeKernel(definitionWith('restate'), closings);
    await ingest(db, FIRST);
    const res = await ingest(db, FIX);
    expect(res.data).toMatchObject({ restated: 2, skipped: 1 });
    expect(res.data.changed[0]).toMatchObject({ row: 1, refused: expect.stringMatching(/閉じている/) });
    expect(res.data.changed[0].restatedAs).toBeUndefined();
    expect(callsOn(await current(db), '2026-10-13')).toEqual(['100000']);
  });

  it('is pure: rows with new keys and rows with the same values pass through as they are', () => {
    const definition = definitionWith('restate');
    const first = ledger.intakeRecords(definition, 'usage_csv', ledger.csvObjects(FIRST)).records;
    expect(ledger.intakeChanges(definition, 'usage_csv', first, []).records).toEqual(first);
  });
});
