import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// Deno dependencies belong to the Edge runtime, not the web compiler graph.
const ledger = await import(new URL('../../supabase/functions/_shared/sustainment/sustainmentLedger.ts', import.meta.url).pathname);
const def = await import(new URL('../../supabase/functions/_shared/sustainment/sustainmentDefinition.ts', import.meta.url).pathname);
const tools = await import(new URL('../../supabase/functions/_shared/sustainment/sustainmentTools.ts', import.meta.url).pathname);

// S003 (a German parts maker's three-way match) as its FDE built it, with
// the views the build could not write: what is left of each order line,
// and what to pay on a day. The rates, names and expressions are the
// company's; the vessel only evaluates them.
const S003 = new URL('../../vessel/simulations/S003/', import.meta.url).pathname;
const file = (name: string) => readFileSync(`${S003}${name}`, 'utf8');
const RECEIVED = 'sum(receipt.filter(r, has(r.po_ref) && r.po_ref == line_ref).map(r, r.qty))';
const INVOICED = 'sum(invoice_line.filter(l, l.po_ref == line_ref && l.kind == "基本").map(l, l.qty))';
const DISCOUNT = 'as_of <= addDays(date, supplier.skonto_days) ? round(after_credits * supplier.skonto_rate, 2) : 0';
const raw = {
  ...JSON.parse(file('function.json')),
  views: [
    {
      key: 'po_status', label: '発注の明細ごとの数量', type: 'po_line',
      columns: { ordered: 'qty', received: RECEIVED, open: `qty - ${RECEIVED}`, invoiced: INVOICED, not_invoiced: `${RECEIVED} - ${INVOICED}` },
    },
    {
      key: 'payment_run', label: '支払いの候補', type: 'supplier_invoice', where: 'doc == "請求書" && clean',
      columns: {
        discount_until: 'addDays(date, supplier.skonto_days)',
        discount: DISCOUNT.replaceAll('after_credits', 'gross'),
        pay: `gross - (${DISCOUNT.replaceAll('after_credits', 'gross')})`,
      },
    },
    {
      key: 'payment_run_after_credits', type: 'supplier_invoice', where: 'doc == "請求書" && clean',
      columns: {
        pay: `(gross + sum(invoice_line.filter(l, l.supplier_name == supplier_name && has(l.corrects) && l.corrects == number).map(l, l.net)) * (supplier.tax_treatment == "国内" ? 1 + vat_rate : 1)) * (as_of <= addDays(date, supplier.skonto_days) ? 1 - supplier.skonto_rate : 1)`,
      },
    },
  ],
};

const FN = '6f1d2c3b-4a59-4e8f-9b7c-1d2e3f4a5b6c';
const ME = '9a1c2e44-0d4b-4f53-9f7e-3b1c6a2d8e10';
const actor = { agent: 'Claude (MCP · OAuth)', userId: ME };
type Row = Record<string, unknown>;

/** The kernel as far as these tools use it: records append only. */
function fakeKernel(definition: unknown) {
  const records: Row[] = [];
  let seq = 0;
  const rpc = async (_name: string, args: { p_function_id: string; p_records: Row[]; p_agent: string | null }) => {
    let skipped = 0;
    const added: Row[] = [];
    for (const r of args.p_records) {
      // The same intake row comes in once.
      if (r.intake_key && records.some((x) => x.intake_key === r.intake_key && x.row_key === r.row_key)) { skipped++; continue; }
      added.push({
        id: `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`, seq, function_id: args.p_function_id,
        function_published_at: '2026-11-01T00:00:00Z', kind: null, type_key: null, fields: null, target_id: null,
        intake_key: null, row_key: null, occurred_on: null, note: null, evidence: null,
        ...r, recorded_at: `2026-11-20T00:00:${String(seq % 60).padStart(2, '0')}Z`, recorded_by: ME, agent: args.p_agent,
      });
    }
    records.push(...added);
    return { data: { ids: added.map((a) => a.id), inserted: added.length, skipped }, error: null };
  };
  const from = (table: string) => {
    const filters: [string, unknown][] = [];
    let range: [number, number] | null = null;
    const rows = () => {
      const src = table === 'sustainment_functions' ? [{ id: FN, status: 'published', definition, activity_space_id: 'space' }] : records;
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
async function ok(db: unknown, name: string, input: Row) {
  const r = await run(db, name, input);
  if (!r.ok) throw new Error(r.error);
  return r.data;
}

const eur = (n: string) => ({ amount: n, currency: 'EUR' });
const SUPPLIERS = [
  { name: '【架空】Stahlhandel Wiesgrund GmbH', country: 'DE', tax_treatment: '国内', skonto_rate: '0.02', skonto_days: '10', net_days: '30', metal_surcharge: false },
  { name: '【架空】Messingwerk Ebersfeld GmbH', country: 'DE', tax_treatment: '国内', skonto_rate: '0', skonto_days: '0', net_days: '30', metal_surcharge: true },
  { name: '【架空】Galvanik Rautenfeld KG', country: 'DE', tax_treatment: '国内', skonto_rate: '0.03', skonto_days: '14', net_days: '30', metal_surcharge: false },
  { name: '【架空】Werkzeughandel Pfannberg GmbH', country: 'AT', tax_treatment: 'リバースチャージ', skonto_rate: '0', skonto_days: '0', net_days: '30', metal_surcharge: false },
];
const ORDERS = [
  ['B1-1', 'B1', '2026-11-02', 0, '2000', 'kg', '1.42'],
  ['B1-2', 'B1', '2026-11-02', 0, '1500', 'kg', '1.38'],
  ['B2-1', 'B2', '2026-11-03', 1, '800', 'kg', '2.10'],
  ['B3-1', 'B3', '2026-11-05', 2, '5000', 'Stk', '0.18'],
  ['B4-1', 'B4', '2026-11-06', 3, '200', 'Stk', '6.40'],
] as const;

/** C1–C4: suppliers, orders, and the receipts, invoice lines and headers
 *  each taken in twice, as run.mjs did. */
async function s003() {
  const k = fakeKernel(raw);
  const sup: string[] = [];
  for (const fields of SUPPLIERS) sup.push((await ok(k.db, 'assertSustainmentRecord', { functionId: FN, typeKey: 'supplier', fields })).ids[0]);
  const po: Record<string, string> = {};
  for (const [ref, order, day, s, qty, unit, price] of ORDERS) {
    const fields = { line_ref: ref, po: order, ordered_on: day, supplier: sup[s], item: ref, qty, unit, price: eur(price) };
    po[ref] = (await ok(k.db, 'assertSustainmentRecord', { functionId: FN, typeKey: 'po_line', fields, occurredOn: day })).ids[0];
  }
  for (const [intake, name] of [['receipts_csv', 'receipts-2026-11.csv'], ['invoice_lines_csv', 'invoice-lines-2026-11.csv'], ['invoice_headers_csv', 'invoice-headers-2026-11.csv']]) {
    for (const _ of [1, 2]) await ok(k.db, 'ingestSustainmentRecords', { functionId: FN, intake, csv: file(name), note: name });
  }
  return { ...k, po };
}

const projection = (db: unknown, input: Row) => ok(db, 'getSustainmentProjection', { functionId: FN, ...input });
const amount = (v: unknown) => (v as { amount: string } | null)?.amount ?? v;

describe('S003 through views and exceptions', () => {
  it('lists what is left and not yet invoiced of each order line (C2, C3)', async () => {
    const k = await s003();
    expect(k.records.filter((r) => r.type_key === 'receipt')).toHaveLength(7);
    const p = await projection(k.db, { view: 'po_status', day: '2026-11-20' });
    const byRef = Object.fromEntries(Object.entries(k.po).map(([ref, id]) => [ref, p.view.rows.find((r: { id: string }) => r.id === id).columns]));
    expect(byRef['B3-1']).toEqual({ ordered: '5000', received: '4950', open: '50', invoiced: '5000', not_invoiced: '-50' });
    expect(byRef['B1-1']).toEqual({ ordered: '2000', received: '2000', open: '0', invoiced: '2000', not_invoiced: '0' });
    for (const ref of ['B1-2', 'B2-1', 'B4-1']) expect(byRef[ref].open).toBe('0');
    expect(p.view).toMatchObject({ view: 'po_status', type: 'po_line', day: '2026-11-20', undecided: [] });
    expect(p.view.sums.open).toEqual([{ amount: '50' }]);
  });

  it('lists exactly the three exceptions with their rule and version, and drops RE4 once the credit note is in (C4, C7)', async () => {
    const k = await s003();
    const p = await projection(k.db, { exceptions: true });
    expect(p.exceptions.settled).toBe(true);
    const seen = p.exceptions.exceptions.map((e: { fields: Row; rule: string; version: number; type: string }) => [e.fields.number, e.fields.line_no, e.rule, e.version, e.type]);
    expect(seen).toEqual([
      ['2026-1187', '2', 'price_within_tolerance', 1, 'invoice_line'],
      ['R-26-0933', '1', 'qty_within_receipts', 1, 'invoice_line'],
      ['26/4410', '1', 'price_within_tolerance', 1, 'invoice_line'],
    ]);
    // RE3's surcharge line reads the rate in effect on its own day (2026-11: 3.05).
    const re3 = p.exceptions.exceptions[0];
    expect(re3.fields).toMatchObject({ expected: eur('2440'), diff: eur('120'), tolerance: eur('48.8') });
    expect(re3.fields.po_line).toBe(k.po['B2-1']);

    for (const [intake, name] of [['credit_lines_csv', 'credit-lines-gs1.csv'], ['invoice_headers_csv', 'credit-header-gs1.csv']]) {
      await ok(k.db, 'ingestSustainmentRecords', { functionId: FN, intake, csv: file(name) });
    }
    const after = await projection(k.db, { exceptions: true });
    expect(after.exceptions.exceptions.map((e: { fields: Row }) => e.fields.number)).toEqual(['2026-1187', '26/4410']);
    // Nothing was corrected: the claim's own evidence still says what it said.
    const re4 = k.records.find((r) => (r.fields as Row | null)?.number === 'R-26-0933' && r.type_key === 'invoice_line') as Row;
    expect((re4.evidence as { norms: { broken: { rule: string }[] } }).norms.broken.map((b) => b.rule)).toEqual(['qty_within_receipts']);
    expect(k.records.filter((r) => r.action === 'reverse')).toEqual([]);
  });

  it('works out the payment run for a day (C6), and the credit note through the header once RE4 is clean (C7)', async () => {
    const k = await s003();
    const on20 = await projection(k.db, { view: 'payment_run', day: '2026-11-20' });
    const cols = (p: { view: { rows: { columns: Row }[] } }) => p.view.rows.map((r) => Object.fromEntries(Object.entries(r.columns).map(([c, v]) => [c, amount(v)])));
    expect(cols(on20)).toEqual([
      { discount_until: '2026-11-20', discount: '90.18', pay: '4418.73' },
      { discount_until: '2026-11-27', discount: '27.04', pay: '1324.8' },
    ]);
    expect(on20.view.sums.pay).toEqual([eur('5743.53')]);
    const on21 = await projection(k.db, { view: 'payment_run', day: '2026-11-21' });
    expect(cols(on21).map((c) => c.pay)).toEqual(['4508.91', '1324.8']);
    expect(on21.view.sums.pay).toEqual([eur('5833.71')]);
    // asOf stands in for the day when no day is given.
    expect((await projection(k.db, { view: 'payment_run', asOf: '2026-11-21' })).view.day).toBe('2026-11-21');

    for (const [intake, name] of [['credit_lines_csv', 'credit-lines-gs1.csv'], ['invoice_headers_csv', 'credit-header-gs1.csv']]) {
      await ok(k.db, 'ingestSustainmentRecords', { functionId: FN, intake, csv: file(name) });
    }
    const credited = await projection(k.db, { view: 'payment_run_after_credits', day: '2026-11-20' });
    expect(credited.view.rows.map((r: { columns: Row }) => String(amount(r.columns.pay)))).toEqual(['4418.7318', '1324.8032', '1028.4813']);
  });

  it('refuses a view the definition does not have, and a day without a view', async () => {
    const k = await s003();
    expect(await run(k.db, 'getSustainmentProjection', { functionId: FN, view: 'nope' })).toMatchObject({ ok: false, error: expect.stringContaining('ある射影: po_status') });
    expect(await run(k.db, 'getSustainmentProjection', { functionId: FN, day: '2026-11-20' })).toMatchObject({ ok: false, error: expect.stringContaining('view と一緒に') });
    expect(await run(k.db, 'getSustainmentProjection', { functionId: FN, view: 'po_status', day: '2026-13-01' })).toMatchObject({ ok: false });
  });
});

describe('views in the definition', () => {
  const base = {
    intent: 'x',
    types: [
      { key: 'party', kind: 'party', fields: [{ key: 'days', type: 'number' }] },
      { key: 'bill', kind: 'commitment', fields: [{ key: 'party', type: 'ref', ref: 'party' }, { key: 'date', type: 'date' }, { key: 'amount', type: 'money', currency: 'EUR' }] },
    ],
  };
  const gaps = (views: unknown[]) => def.definitionErrors(def.readDefinition({ ...base, views })).map(def.gapText);

  it('reads views and checks their names, columns and conditions', () => {
    expect(gaps([{ key: 'due', type: 'bill', columns: { due: 'addDays(date, party.days)', late: 'as_of > addDays(date, party.days)', s: 'stage' }, where: 'stage == "claim"' }])).toEqual([]);
    expect(gaps([{ key: 'due', type: 'nope', columns: { a: '1' } }])).toEqual(['View “due” reads “nope”, which is not a type.']);
    expect(gaps([{ key: 'due', type: 'bill', columns: {} }])).toEqual(['View “due” needs at least one column.']);
    expect(gaps([{ key: 'due', type: 'bill', columns: { a: 'party.nope' } }])).toEqual(['Column “a” of view “due” uses “party.nope”, which is not a field of party.']);
    expect(gaps([{ key: 'due', type: 'bill', columns: { a: 'amount +' } }])[0]).toMatch(/^Column “a” of view “due” cannot be read at character/);
    expect(gaps([{ key: 'due', type: 'bill', columns: { a: 'amount' }, where: 'later(date)' }])).toEqual(['The condition of view “due” calls “later”, which is not a function rules can use.']);
    expect(gaps([{ key: 'due', type: 'bill', columns: { 'a b': 'amount', c: 3 } }])).toEqual([
      'The name of column “a b” of view “due” must use letters, digits and _, starting with a letter.',
      'Column “c” of view “due” has no expression.',
    ]);
    expect(gaps([{ key: 'v', type: 'bill', columns: { a: 'amount' } }, { key: 'v', type: 'bill', columns: { a: 'amount' } }])).toEqual(['Two views are named “v”.']);
    const shadow = def.readDefinition({ ...base, types: [{ key: 't', kind: 'party', fields: [{ key: 'stage', type: 'text' }] }], views: [{ key: 'v', type: 't', columns: { a: 'stage' } }] });
    expect(def.definitionErrors(shadow).map(def.gapText)).toEqual(['View “v” uses “stage” for its own value, and t has a field of that name; rename the field.']);
  });

  it('takes views through the tools as a whole list, and refuses columns that are not expressions', () => {
    const d = tools.applyDefinitionInput(def.readDefinition({}), { views: [{ key: 'due', type: 'bill', columns: { due: 'addDays(date, 30)' } }] });
    expect(d.views).toEqual([{ key: 'due', type: 'bill', columns: { due: 'addDays(date, 30)' } }]);
    expect(() => tools.applyDefinitionInput(d, { views: [{ key: 'due', type: 'bill', columns: { due: 30 } }] })).toThrow(/columns/);
    expect(() => tools.applyDefinitionInput(d, { views: [{ key: 'due', type: 'bill', columns: {}, where: true }] })).toThrow(/where/);
    expect(tools.initialFunctions([{ name: 'f', definition: { views: [{ key: 'v', type: 'bill', columns: { a: 'amount' } }] } }])[0].definition.views).toHaveLength(1);
  });
});

describe('days in expressions', () => {
  const d = def.readDefinition({
    intent: 'x',
    types: [{ key: 'bill', kind: 'commitment', fields: [{ key: 'date', type: 'date' }, { key: 'n', type: 'number' }] }],
    views: [{ key: 'v', type: 'bill', where: 'n != 99', columns: { plus: 'addDays(date, n)', between: 'daysBetween(date, as_of)', on_time: 'as_of <= addDays(date, n)' } }],
  });
  const rows = (fields: Row, day = '2026-11-20') => def.viewRows(d, 'v', [{ id: 'a', fields, stage: 'claim' }], { day, record: () => null, records: () => [] });

  it('adds days across months and years, counts the days between two, and compares days', () => {
    expect(rows({ date: '2026-12-25', n: '10' }).rows[0].columns).toEqual({ plus: '2027-01-04', between: '-35', on_time: true });
    expect(rows({ date: '2026-02-20', n: '9' }, '2026-03-01').rows[0].columns).toEqual({ plus: '2026-03-01', between: '9', on_time: true });
    expect(rows({ date: '2026-11-10', n: '-3' }).rows[0].columns).toEqual({ plus: '2026-11-07', between: '10', on_time: false });
  });

  it('leaves a column it cannot work out empty with the reason, and a record whose condition it cannot work out undecided', () => {
    const half = rows({ date: '2026-11-10', n: '1.5' });
    expect(half.rows[0].columns.plus).toBeNull();
    expect(half.rows[0].unevaluated.plus).toMatch(/whole number/);
    expect(rows({ date: '10.11.2026', n: '1' }).rows[0].unevaluated.plus).toMatch(/yyyy-MM-dd/);
    expect(rows({ date: '2026-11-10', n: '99' }).rows).toEqual([]);
    const none = rows({ date: '2026-11-10' });
    expect(none.rows).toEqual([]);
    expect(none.undecided).toEqual([{ id: 'a', reason: 'The record of bill has no “n”.' }]);
    expect(() => def.viewRows(d, 'nope', [], { day: '2026-11-20' })).toThrow(/not a view/);
  });
});

describe('working the rules out again', () => {
  // A total that reads a fact the other way round from what the claim saw:
  // a limit claimed before its spending is broken once the spending is in.
  const d = def.readDefinition({
    intent: 'x',
    types: [
      { key: 'budget', kind: 'commitment', fields: [{ key: 'limit', type: 'number' }, { key: 'spent', type: 'number' }, { key: 'over', type: 'boolean' }] },
      { key: 'spend', kind: 'fact', fields: [{ key: 'n', type: 'number' }] },
      { key: 'review', kind: 'document', fields: [{ key: 'ok', type: 'boolean' }] },
    ],
    norms: [
      { key: 'budget_spent', on: 'budget', derive: 'spent', expr: 'sum(spend.map(s, s.n))', version: 1 },
      { key: 'budget_over', on: 'budget', derive: 'over', expr: 'spent > limit', version: 1 },
      { key: 'within', label: '予算の中', on: 'budget', expr: '!over', version: 1 },
      { key: 'review_ok', on: 'review', derive: 'ok', expr: 'budget.all(b, !b.over)', version: 1 },
    ],
  });
  const row = (over: Row) => ({
    function_id: FN, function_published_at: '2026-11-01T00:00:00Z', action: 'assert', kind: 'fact', target_id: null, source: 'ai',
    intake_key: null, row_key: null, occurred_on: '2026-11-01', recorded_at: '2026-11-01T00:00:00Z', recorded_by: ME, agent: null, note: null, ...over,
  });
  const derived = (...fields: string[]) => ({ norms: { day: '2026-11-01', derived: fields.map((field) => ({ rule: field, version: 1, field })), kept: [], broken: [], unevaluated: [] } });

  it('fills again what the rules filled, keeps what the claim gave, and settles across types', () => {
    const rows = [
      row({ id: 'b', seq: 1, type_key: 'budget', fields: { limit: '100', spent: '0', over: false }, evidence: derived('spent', 'over') }),
      row({ id: 'r', seq: 2, type_key: 'review', fields: { ok: true }, evidence: derived('ok') }),
      row({ id: 's1', seq: 3, type_key: 'spend', fields: { n: '70' } }),
      row({ id: 's2', seq: 4, type_key: 'spend', fields: { n: '50' } }),
    ];
    const again = ledger.reevaluate(d, rows);
    expect(again.settled).toBe(true);
    expect(again.records.find((r: { id: string }) => r.id === 'b').fields).toEqual({ limit: '100', spent: '120', over: true });
    // The review reads the budget as worked out again, not as claimed.
    expect(again.records.find((r: { id: string }) => r.id === 'r').fields).toEqual({ ok: false });
    expect(again.exceptions).toEqual([expect.objectContaining({ id: 'b', type: 'budget', rule: 'within', version: 1, label: '予算の中', stage: 'claim', day: '2026-11-01' })]);

    // A value the claim gave is kept, and checked against the rule; what
    // reads it reads the value given.
    const given = [{ ...rows[0], evidence: derived('over') }, ...rows.slice(2)];
    const kept = ledger.reevaluate(d, given);
    expect(kept.exceptions.map((e: { rule: string; value: unknown; given: unknown }) => [e.rule, e.value, e.given])).toEqual([['budget_spent', '120', '0']]);
    expect(kept.records[0].fields).toEqual({ limit: '100', spent: '0', over: false });
  });

  it('keeps a filled value whose rule the definition no longer has', () => {
    const fewer = def.readDefinition({ ...d, norms: d.norms.filter((n: { key: string }) => n.key !== 'budget_spent') });
    const rows = [row({ id: 'b', seq: 1, type_key: 'budget', fields: { limit: '100', spent: '120', over: true }, evidence: derived('spent', 'over') })];
    expect(ledger.reevaluate(fewer, rows).records[0].fields).toEqual({ limit: '100', spent: '120', over: true });
  });

  it('reads a running total as it stands now: every record in a total over the limit breaks the rule', () => {
    const capped = def.readDefinition({
      intent: 'x',
      types: [{ key: 'use', kind: 'fact', fields: [{ key: 'n', type: 'number' }] }],
      norms: [{ key: 'cap', on: 'use', expr: 'n + sum(use.map(u, u.n)) <= 100', version: 1 }],
    });
    const rows = [row({ id: 'u1', seq: 1, type_key: 'use', fields: { n: '60' } }), row({ id: 'u2', seq: 2, type_key: 'use', fields: { n: '50' } })];
    expect(ledger.reevaluate(capped, rows).exceptions.map((e: { id: string }) => e.id)).toEqual(['u1', 'u2']);
    const credited = [...rows, row({ id: 'u3', seq: 3, type_key: 'use', fields: { n: '-10' } })];
    expect(ledger.reevaluate(capped, credited).exceptions).toEqual([]);
  });

  it('refuses a ledger too large to work out again', () => {
    const many = Array.from({ length: ledger.MAX_REEVALUATED + 1 }, (_, i) => row({ id: `s${i}`, seq: i + 1, type_key: 'spend', fields: { n: '1' } }));
    expect(() => ledger.reevaluate(d, many)).toThrow(/1500 件まで/);
  });

  it('leaves matches and totals as they were', () => {
    const rows = [row({ id: 's1', seq: 1, type_key: 'spend', fields: { n: '70' } })];
    expect(ledger.projectionOf(d, rows)).toEqual({ matches: [] });
  });
});
