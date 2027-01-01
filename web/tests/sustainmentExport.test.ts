import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// Deno dependencies belong to the Edge runtime, not the web compiler graph.
const ledger = await import(new URL('../../supabase/functions/_shared/sustainment/sustainmentLedger.ts', import.meta.url).pathname);
const defs = await import(new URL('../../supabase/functions/_shared/sustainment/sustainmentDefinition.ts', import.meta.url).pathname);

// A view written out in someone else's format (ELE_GAP-041): S006's grant
// reports under the funders' column names, with their Total row. The names
// and the format are the charity's; the vessel only writes them.
const S006 = JSON.parse(readFileSync(new URL('../../vessel/simulations/S006/function.json', import.meta.url), 'utf8'));
const FC_EXPORT = {
  columns: [
    { column: 'Budget_line', name: 'Budget line' }, 'Budget', { column: 'Spent_this_quarter', name: 'Spent this quarter' },
    { column: 'Spent_to_date', name: 'Spent to date' }, 'Remaining',
  ],
  places: 2,
  total: { label: 'Total', column: 'Budget_line' },
};
const AL_EXPORT = {
  columns: [{ column: 'Category' }, { column: 'Grant_budget', name: 'Grant budget' }, { column: 'Actual_to_date', name: 'Actual to date' }, { column: 'Variance' }],
  places: 2,
  total: { label: 'Total', column: 'Category' },
};
const raw = {
  ...S006,
  views: S006.views.map((v: { key: string }) => (v.key === 'fc_report' ? { ...v, export: FC_EXPORT } : v.key === 'al_report' ? { ...v, export: AL_EXPORT } : v)),
};
const def = defs.readDefinition(raw);

const FN = '6f1d2c3b-4a59-4e8f-9b7c-1d2e3f4a5b6c';
type Row = Record<string, unknown>;
let seq = 0;
const GBP = (amount: string) => ({ amount, currency: 'GBP' });
function claim(type: string, fields: Row, occurred: string | null, recorded = '2026-11-01T09:00:00Z'): Row {
  ++seq;
  return {
    id: `00000000-0000-4000-8000-${String(seq).padStart(12, '0')}`, seq, function_id: FN, function_published_at: '2026-11-01T00:00:00Z',
    action: 'assert', type_key: type, kind: null, fields, target_id: null, source: 'ai', intake_key: null, row_key: null,
    occurred_on: occurred, recorded_at: recorded, recorded_by: null, agent: 'Claude', note: null, evidence: null, step: null, final: null,
  };
}
const line = (fund: string, budgetLine: string, date: string, amount: string) =>
  claim('line', { kind: 'purchase', source: 'x', date, account: '5000', fund, budget_line: budgetLine, amount: GBP(amount) }, date);

function ledgerOfTheQuarter() {
  return [
    claim('budget', { fund: 'FC', line_name: 'Staff', budget: GBP('24000.00') }, null),
    claim('budget', { fund: 'FC', line_name: 'Food', budget: GBP('9000.00') }, null),
    claim('budget', { fund: 'FC', line_name: 'Venue', budget: GBP('3000.00') }, null),
    claim('budget', { fund: 'AL', line_name: 'Salaries', budget: GBP('15000.00') }, null),
    claim('budget', { fund: 'AL', line_name: 'Telephony & IT', budget: GBP('3000.00') }, null),
    line('FC', 'Staff', '2026-10-31', '2000.00'),
    line('FC', 'Staff', '2026-11-30', '2583.50'),
    line('FC', 'Food', '2026-11-12', '2651.2'),
    line('FC', 'Venue', '2026-12-05', '750'),
    line('AL', 'Salaries', '2026-12-31', '6403.61'),
    line('AL', 'Telephony & IT', '2026-10-15', '259.20'),
    // After the quarter: not in a report read for its last day.
    line('FC', 'Food', '2027-01-20', '-213.40'),
  ];
}

const FC_CSV = [
  'Budget line,Budget,Spent this quarter,Spent to date,Remaining',
  'Staff,24000.00,4583.50,4583.50,19416.50',
  'Food,9000.00,2651.20,2651.20,6348.80',
  'Venue,3000.00,750.00,750.00,2250.00',
  'Total,36000.00,7984.70,7984.70,28015.30',
].join('\r\n') + '\r\n';
const AL_CSV = [
  'Category,Grant budget,Actual to date,Variance',
  'Salaries,15000.00,6403.61,8596.39',
  'Telephony & IT,3000.00,259.20,2740.80',
  'Total,18000.00,6662.81,11337.19',
].join('\r\n') + '\r\n';

describe('the export of a view in the definition', () => {
  it('reads an export in its order and accepts it', () => {
    const fc = def.views.find((v: { key: string }) => v.key === 'fc_report');
    expect(fc.export).toEqual({
      columns: [
        { column: 'Budget_line', name: 'Budget line' }, { column: 'Budget' }, { column: 'Spent_this_quarter', name: 'Spent this quarter' },
        { column: 'Spent_to_date', name: 'Spent to date' }, { column: 'Remaining' },
      ],
      places: 2, total: { label: 'Total', column: 'Budget_line' },
    });
    expect(defs.definitionErrors(def).filter((g: { message: string }) => /export/.test(g.message))).toEqual([]);
  });

  it('refuses an export of a column the view does not have, twice the same name, bad places and a total out of the export', () => {
    const bad = defs.readDefinition({
      ...raw,
      views: [
        { key: 'a', type: 'budget', columns: { x: 'budget', y: 'budget' }, export: { columns: ['x', { column: 'z' }, { column: 'y', name: 'x' }], places: 1.5, total: { label: '', column: 'w' } } },
        { key: 'b', type: 'budget', columns: { x: 'budget' }, export: { columns: [] } },
        { key: 'c', type: 'budget', columns: { x: 'budget' }, export: 'x' },
      ],
      closings: [],
    });
    const messages = defs.definitionErrors(bad).map((g: { message: string; values?: Row }) => [g.message, g.values]);
    expect(messages).toEqual(expect.arrayContaining([
      ['The export of view “{view}” writes “{column}”, which is not a column of the view.', { view: 'a', column: 'z' }],
      ['The export of view “{view}” writes two columns named “{name}”.', { view: 'a', name: 'x' }],
      ['The export of view “{view}” writes {places} places; use a whole number from 0 to 12.', { view: 'a', places: 1.5 }],
      ['The total of the export of view “{view}” needs a label.', { view: 'a' }],
      ['The total of the export of view “{view}” puts its label in “{column}”, which the export does not write.', { view: 'a', column: 'w' }],
      ['The export of view “{view}” needs at least one column.', { view: 'b' }],
      ['The export of view “{view}” needs at least one column.', { view: 'c' }],
    ]));
  });
});

describe('S005 C4: the accounting tool’s columns', () => {
  it('writes S005’s export under the five names in order, amounts to cents', () => {
    const S005 = JSON.parse(readFileSync(new URL('../../vessel/simulations/S005/function.json', import.meta.url), 'utf8'));
    const names = ['PERIOD', 'CUSTOMER_ID', 'REV_SUBSCRIPTION', 'REV_USAGE', 'DEFERRED_END'];
    const s5 = defs.readDefinition({
      ...S005,
      views: S005.views.map((v: { key: string }) => (v.key === 'export' ? { ...v, export: { columns: names, places: 2 } } : v)),
    });
    expect(defs.definitionErrors(s5).filter((g: { message: string }) => /export/.test(g.message))).toEqual([]);
    const USD = (amount: string) => ({ amount, currency: 'USD' });
    expect(defs.viewCsv(s5, 'export', [{ PERIOD: '2026-11', CUSTOMER_ID: 'acct_1001', REV_SUBSCRIPTION: USD('986.31'), REV_USAGE: USD('0'), DEFERRED_END: USD('10849.3') }]))
      .toBe('PERIOD,CUSTOMER_ID,REV_SUBSCRIPTION,REV_USAGE,DEFERRED_END\r\n2026-11,acct_1001,986.31,0.00,10849.30\r\n');
  });
});

describe('viewCsv', () => {
  const small = defs.readDefinition({
    ...raw,
    views: [{
      key: 'v', type: 'budget', columns: { name: 'line_name', amount: 'budget', day: 'as_of', n: '1', flag: 'true' },
      export: { columns: [{ column: 'name', name: 'Name, full' }, { column: 'amount', name: 'Amount "GBP"' }, 'day', 'n', 'flag'] },
    }],
    closings: [],
  });

  it('quotes what CSV needs quoted, writes amounts without their currency and keeps the digits without places', () => {
    const csv = defs.viewCsv(small, 'v', [
      { name: 'Staff, part\n"A"', amount: GBP('10.5'), day: '2026-12-31', n: { amount: '3' }, flag: true },
      { name: null, amount: null, day: '2026-12-31', n: { amount: '0.125' }, flag: false },
    ]);
    expect(csv).toBe('"Name, full","Amount ""GBP""",day,n,flag\r\n"Staff, part\n""A""",10.5,2026-12-31,3,true\r\n,,2026-12-31,0.125,false\r\n');
  });

  it('rounds half away from zero to the places', () => {
    const placed = defs.readDefinition({ ...raw, views: [{ key: 'v', type: 'budget', columns: { a: 'budget' }, export: { columns: ['a'], places: 2 } }], closings: [] });
    expect(defs.viewCsv(placed, 'v', [{ a: GBP('1.005') }, { a: GBP('-1.005') }, { a: GBP('7') }, { a: GBP('0.004') }])).toBe('a\r\n1.01\r\n-1.01\r\n7.00\r\n0.00\r\n');
  });

  it('totals the values as written, so the lines add up to the total', () => {
    const thirds = defs.readDefinition({
      ...raw,
      views: [{ key: 'v', type: 'budget', columns: { k: 'line_name', a: 'budget' }, export: { columns: ['k', 'a'], places: 2, total: { label: 'Total', column: 'k' } } }],
      closings: [],
    });
    const csv = defs.viewCsv(thirds, 'v', [{ k: 'x', a: GBP('3.333') }, { k: 'y', a: GBP('3.333') }, { k: 'z', a: GBP('3.334') }, { k: 'w', a: GBP('0.005') }]);
    expect(csv.split('\r\n').slice(1, 6)).toEqual(['x,3.33', 'y,3.33', 'z,3.33', 'w,0.01', 'Total,10.00']);
  });

  it('refuses a view without an export, a row missing a column, and a total over two currencies', () => {
    expect(() => defs.viewCsv(def, 'fund_balance', [])).toThrow('View “fund_balance” has no export.');
    expect(() => defs.viewCsv(def, 'fc_report', [{ Budget_line: 'Staff' }])).toThrow('Row 1 of view “fc_report” has no value for “Budget”.');
    const row = (amount: unknown) => ({ Budget_line: 'x', Budget: amount, Spent_this_quarter: null, Spent_to_date: null, Remaining: null });
    expect(() => defs.viewCsv(def, 'fc_report', [row(GBP('1')), row({ amount: '1', currency: 'EUR' })])).toThrow(/more than one currency or unit/);
    // No amounts in a column: its total is empty.
    expect(defs.viewCsv(def, 'fc_report', [row(GBP('1'))]).split('\r\n')[2]).toBe('Total,1.00,,,');
  });
});

describe('projectionCsv (S006 C6)', () => {
  const rows = ledgerOfTheQuarter();

  it('writes the funders’ reports for the quarter’s last day under their names, with the Total row', () => {
    const fc = ledger.projectionCsv(def, rows, { view: 'fc_report', day: '2026-12-31' });
    expect(fc).toEqual({ view: 'fc_report', day: '2026-12-31', format: 'csv', rows: 3, csv: FC_CSV });
    expect(ledger.projectionCsv(def, rows, { view: 'al_report', day: '2026-12-31' }).csv).toBe(AL_CSV);
  });

  it('refuses a view without an export', () => {
    expect(() => ledger.projectionCsv(def, rows, { view: 'fund_balance', day: '2026-12-31' })).toThrow(/射影「fund_balance」には書き出しの形（views\[\]\.export）がありません/);
  });

  it('refuses to write a report with a column that cannot be worked out', () => {
    const broken = defs.readDefinition({
      ...raw,
      views: [{ key: 'v', type: 'budget', where: 'fund == "FC"', columns: { name: 'line_name', bad: 'budget / 0' }, export: { columns: ['name', 'bad'] } }],
      closings: [],
    });
    expect(() => ledger.projectionCsv(broken, rows, { view: 'v', day: '2026-12-31' })).toThrow(/2026-12-31 には計算できない所があるため、CSV にしません：記録 .* の列 bad：The expression divides by zero\./);
    // A column the export does not write may fail.
    const unwritten = defs.readDefinition({
      ...raw,
      views: [{ key: 'v', type: 'budget', where: 'fund == "FC"', columns: { name: 'line_name', bad: 'budget / 0' }, export: { columns: ['name'] } }],
      closings: [],
    });
    expect(ledger.projectionCsv(unwritten, rows, { view: 'v', day: '2026-12-31' }).csv).toBe('name\r\nStaff\r\nFood\r\nVenue\r\n');
  });

  it('writes a closed quarter from the rows the closing kept, whatever came in after', () => {
    const check = ledger.closingCheck(def, rows, [], 'quarter', '2026-10-01', '2026-12-31', new Date('2027-01-02T00:00:00Z'));
    const closing = {
      id: 'c1', seq: 1, function_id: FN, closing_key: 'quarter', period_from: '2026-10-01', period_to: '2026-12-31', types: def.closings[0].types,
      snapshot: check.snapshot, ledger_seq: check.ledgerSeq, source: 'person', closed_at: '2027-01-02T09:00:00Z', closed_by: null, agent: null, note: null,
    };
    // A line on a day of the quarter that the ledger now counts (the kernel
    // refuses such a record once the period is closed; the rows here stand
    // for any change to what the view reads).
    const later = [...rows, { ...line('FC', 'Venue', '2026-12-20', '100.00'), recorded_at: '2027-01-05T09:00:00Z' }];
    expect(ledger.projectionCsv(def, later, { view: 'fc_report', day: '2026-12-31' }).csv).toContain('Venue,3000.00,850.00,850.00,2150.00');
    const kept = ledger.projectionCsv(def, later, { view: 'fc_report', day: '2026-12-31', closings: [closing] });
    expect(kept.csv).toBe(FC_CSV);
    expect(kept.keptBy).toEqual({ closing: 'quarter', from: '2026-10-01', to: '2026-12-31', day: '2026-12-31' });
    // Another day is worked out from the ledger as it stands.
    expect(ledger.projectionCsv(def, later, { view: 'fc_report', day: '2026-12-30', closings: [closing] }).keptBy).toBeUndefined();
    // Read as of before the closing was made, the day is worked out too.
    expect(ledger.projectionCsv(def, later, { view: 'fc_report', day: '2026-12-31', asOf: '2027-01-01', closings: [closing] }).keptBy).toBeUndefined();
  });
});

describe('getSustainmentProjection with format=csv', () => {
  function fakeDb(definition: unknown, records: Row[]) {
    const from = (table: string) => {
      const filters: [string, unknown][] = [];
      let range: [number, number] | null = null;
      const rows = () => {
        const src: Row[] = table === 'sustainment_functions' ? [{ id: FN, status: 'published', definition, activity_space_id: 'space' }]
          : table === 'sustainment_records' ? records : [];
        const hit = src.filter((r) => filters.every(([k, v]) => r[k] === v));
        return range ? hit.slice(range[0], range[1] + 1) : hit;
      };
      const q = {
        select: () => q,
        eq: (k: string, v: unknown) => { filters.push([k, v]); return q; },
        order: () => q,
        range: (a: number, b: number) => { range = [a, b]; return q; },
        maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
        then: (resolve: (v: unknown) => void) => resolve({ data: rows(), error: null }),
      };
      return q;
    };
    return { from, rpc: async () => ({ data: null, error: null }) };
  }
  const actor = { agent: 'Agent', userId: 'u1' };
  const db = fakeDb(raw, ledgerOfTheQuarter());

  it('returns the CSV of the view', async () => {
    const done = await ledger.runLedgerTool(db, 'getSustainmentProjection', { functionId: FN, view: 'fc_report', day: '2026-12-31', format: 'csv' }, actor);
    expect(done).toMatchObject({ ok: true, data: { view: 'fc_report', day: '2026-12-31', format: 'csv', csv: FC_CSV } });
  });

  it('refuses csv without a view, with other reads, and a format it does not know', async () => {
    const call = (input: Row) => ledger.runLedgerTool(db, 'getSustainmentProjection', { functionId: FN, ...input }, actor);
    expect(await call({ format: 'csv' })).toEqual({ ok: false, error: 'format=csv は view と一緒に渡してください' });
    expect((await call({ format: 'csv', view: 'fc_report', exceptions: true })).error).toMatch(/match・open・totalType・exceptions は外してください/);
    expect(await call({ format: 'xml', view: 'fc_report' })).toEqual({ ok: false, error: 'format は json か csv で渡してください' });
    expect((await call({ format: 'csv', view: 'fund_balance' })).error).toMatch(/views\[\]\.export/);
    expect((await call({ format: 'json', view: 'fc_report', day: '2026-12-31' })).data.view.rows).toHaveLength(3);
  });
});

// The last rows of an export (ELE_GAP-060): rows worked out by expressions
// over the view's rows, written after the total. S018's client report ends
// with NET (the sum) and COMPENSATION (not a sum); S014's cost report ends
// with a TOTAL whose Cost per Km is the total over the distance.
describe('the last rows of an export', () => {
  const S018 = JSON.parse(readFileSync(new URL('../../vessel/simulations/S018/function.json', import.meta.url), 'utf8'));
  const PLN = (amount: string) => ({ amount, currency: 'PLN' });
  const COMPENSATION = {
    label: 'COMPENSATION', column: 'No',
    values: { Value: 'abs(sum(rows.filter(r, r.Reason == "R-DMG").map(r, r.Value))) + max(0, 0 - sum(rows.filter(r, r.Reason == "R-UNK").map(r, r.Value)))' },
  };
  const s18 = defs.readDefinition({
    ...S018,
    views: S018.views.map((v: { key: string; export?: Row }) => (v.key.startsWith('report_') ? { ...v, export: { ...v.export, after: [COMPENSATION] } } : v)),
  });
  const HEADER = 'No,Approved,Count,Counted,SKU,Loc,Qty,Reason,Unit Value,Value';
  const adj = (No: string, Line: string, Approved: string, Count: string, Counted: string, SKU: string, Loc: string, Qty: string, Reason: string, Unit_Value: string, Value: string) =>
    ({ No, Line, Approved, Count, Counted, SKU, Loc, Qty, Reason, Unit_Value, Value: PLN(Value) });

  it('accepts S018’s report with the COMPENSATION row', () => {
    expect(defs.definitionErrors(s18)).toEqual([]);
    expect(s18.views.find((v: { key: string }) => v.key === 'report_k01').export.after).toEqual([COMPENSATION]);
  });

  it('writes S018 C6 as the expected report: the lines, NET and COMPENSATION', () => {
    const k01 = [
      adj('ADJ-002', '1', '2026-12-09', 'CC-003', '2026-12-08', 'S-300', 'A-03-01', '-10', 'R-MIS', '189.90', '-1899.00'),
      adj('ADJ-002', '2', '2026-12-09', 'CC-004', '2026-12-09', 'S-300', 'A-03-02', '10', 'R-MIS', '189.90', '1899.00'),
      adj('ADJ-003', '1', '2026-12-09', 'CC-003', '2026-12-08', 'S-300', 'A-03-01', '-2', 'R-DMG', '189.90', '-379.80'),
      adj('ADJ-004', '1', '2026-12-10', 'CC-001', '2026-12-07', 'S-100', 'A-01-01', '-2', 'R-UNK', '24.50', '-49.00'),
      adj('ADJ-006', '1', '2026-12-10', 'CC-006', '2026-12-10', 'S-200', 'A-02-01', '1', 'R-UNK', '61.00', '61.00'),
      adj('ADJ-007', '1', '2026-12-16', 'CC-007', '2026-12-15', 'S-300', 'A-03-02', '-30', 'R-UNK', '189.90', '-5697.00'),
    ];
    expect(defs.viewCsv(s18, 'report_k01', k01, '2026-12-31')).toBe([
      HEADER,
      'ADJ-002,2026-12-09,CC-003,2026-12-08,S-300,A-03-01,-10,R-MIS,189.90,-1899.00',
      'ADJ-002,2026-12-09,CC-004,2026-12-09,S-300,A-03-02,10,R-MIS,189.90,1899.00',
      'ADJ-003,2026-12-09,CC-003,2026-12-08,S-300,A-03-01,-2,R-DMG,189.90,-379.80',
      'ADJ-004,2026-12-10,CC-001,2026-12-07,S-100,A-01-01,-2,R-UNK,24.50,-49.00',
      'ADJ-006,2026-12-10,CC-006,2026-12-10,S-200,A-02-01,1,R-UNK,61.00,61.00',
      'ADJ-007,2026-12-16,CC-007,2026-12-15,S-300,A-03-02,-30,R-UNK,189.90,-5697.00',
      'NET,,,,,,,,,-6064.80',
      'COMPENSATION,,,,,,,,,6064.80',
    ].join('\r\n') + '\r\n');
    // K-02: nothing to compensate in 2026-12 (an empty sum is nothing), and a net shortage in 2027-01.
    const k02dec = [adj('ADJ-005', '1', '2026-12-10', 'CC-005', '2026-12-10', 'S-100', 'B-01-02', '2', 'R-RCV', '12.00', '24.00')];
    expect(defs.viewCsv(s18, 'report_k02', k02dec, '2026-12-31').split('\r\n').slice(2, 4)).toEqual(['NET,,,,,,,,,24.00', 'COMPENSATION,,,,,,,,,0.00']);
    const k02jan = [adj('ADJ-008', '1', '2027-01-05', 'CC-008', '2026-12-28', 'S-400', 'B-02-01', '-5', 'R-UNK', '145.00', '-725.00')];
    expect(defs.viewCsv(s18, 'report_k02', k02jan, '2027-01-31').split('\r\n').slice(2, 4)).toEqual(['NET,,,,,,,,,-725.00', 'COMPENSATION,,,,,,,,,725.00']);
    // No lines at all: NET is empty (no amounts), COMPENSATION nothing.
    expect(defs.viewCsv(s18, 'report_k02', [], '2027-02-28').split('\r\n').slice(1, 3)).toEqual(['NET,,,,,,,,,', 'COMPENSATION,,,,,,,,,0.00']);
  });

  it('writes S014’s TOTAL with Cost per Km as the total over the distance', () => {
    const S014 = JSON.parse(readFileSync(new URL('../../vessel/simulations/S014/function.json', import.meta.url), 'utf8'));
    const SUM = (c: string) => `sum(rows.map(r, r.${c}))`;
    const KM = 'sum(rows.map(r, int(r.Km)))';
    const s14 = defs.readDefinition({
      ...S014,
      views: S014.views.map((v: { key: string; export?: Row }) => (v.key === 'cost' ? {
        ...v,
        export: {
          ...v.export, total: undefined,
          after: [{
            label: 'TOTAL', column: 'Fleet_No',
            values: {
              Month: 'rows[0].Month', Job_Cards: 'string(sum(rows.map(r, int(r.Job_Cards))))', Labour: SUM('Labour'), Parts: SUM('Parts'), External: SUM('External'),
              Total: SUM('Total'), Km: `string(${KM})`, Cost_per_Km: `round(${SUM('Total')} / ${KM}, 2)`,
            },
          }],
        },
      } : v)),
    });
    expect(defs.definitionErrors(s14)).toEqual([]);
    const ZAR = (amount: string) => ({ amount, currency: 'ZAR' });
    const v = (Fleet_No: string, Registration: string, Job_Cards: string, Labour: string, Parts: string, External: string, Total: string, Km: string, Cost_per_Km: string) =>
      ({ Fleet_No, Registration, Month: '2026-12', Job_Cards, Labour: ZAR(Labour), Parts: ZAR(Parts), External: ZAR(External), Total: ZAR(Total), Km, Cost_per_Km: ZAR(Cost_per_Km) });
    const rows = [
      v('V01', 'KT 41 MW GP', '0', '0', '0', '0', '0', '7070', '0'),
      v('V02', 'KT 58 NB GP', '1', '3120', '4180', '0', '7300', '6150', '1.19'),
      v('V03', 'LC 07 RZ GP', '1', '1920', '3640', '0', '5560', '6410', '0.87'),
      v('V04', 'LD 63 PX GP', '1', '1680', '2860', '0', '4540', '7360', '0.62'),
      v('V05', 'JX 29 HS GP', '1', '240', '385', '0', '625', '3750', '0.17'),
      v('V06', 'JY 84 FD GP', '0', '0', '0', '0', '0', '4820', '0'),
      v('V07', 'KR 16 VT GP', '1', '0', '0', '18950', '18950', '4500', '4.21'),
      v('V08', 'LB 92 GC GP', '0', '0', '0', '0', '0', '4730', '0'),
    ];
    const lines = defs.viewCsv(s14, 'cost', rows, '2026-12-31').split('\r\n');
    expect(lines[9]).toBe('TOTAL,,2026-12,5,6960.00,11065.00,18950.00,36975.00,44790,0.83');
  });

  it('keeps the total of an export without last rows as it was', () => {
    // S017's labour statement and S006's reports have a total and no last rows.
    const S017 = JSON.parse(readFileSync(new URL('../../vessel/simulations/S017/function.json', import.meta.url), 'utf8'));
    const s17 = defs.readDefinition(S017);
    expect(defs.definitionErrors(s17)).toEqual([]);
    expect(s17.views.filter((x: { export?: { after?: unknown } }) => x.export?.after)).toEqual([]);
    expect(ledger.projectionCsv(def, ledgerOfTheQuarter(), { view: 'fc_report', day: '2026-12-31' }).csv).toBe(FC_CSV);
  });

  it('writes the last rows of a closed period from the rows the closing kept, and reads as_of as the day', () => {
    const SHARE = { label: 'Spent share', column: 'Budget_line', values: { Remaining: 'round(sum(rows.map(r, r.Spent_to_date)) / sum(rows.map(r, r.Budget)), 4)', Budget: 'as_of' } };
    const withShare = defs.readDefinition({ ...raw, views: raw.views.map((v: { key: string; export?: Row }) => (v.key === 'fc_report' ? { ...v, export: { ...v.export, after: [SHARE] } } : v)) });
    expect(defs.definitionErrors(withShare)).toEqual([]);
    const rows = ledgerOfTheQuarter();
    const shareOf = (csv: string) => csv.split('\r\n')[5];
    expect(shareOf(ledger.projectionCsv(withShare, rows, { view: 'fc_report', day: '2026-12-31' }).csv)).toBe('Spent share,2026-12-31,,,0.22');
    const check = ledger.closingCheck(withShare, rows, [], 'quarter', '2026-10-01', '2026-12-31', new Date('2027-01-02T00:00:00Z'));
    const closing = {
      id: 'c1', seq: 1, function_id: FN, closing_key: 'quarter', period_from: '2026-10-01', period_to: '2026-12-31', types: withShare.closings[0].types,
      snapshot: check.snapshot, ledger_seq: check.ledgerSeq, source: 'person', closed_at: '2027-01-02T09:00:00Z', closed_by: null, agent: null, note: null,
    };
    const later = [...rows, { ...line('FC', 'Venue', '2026-12-20', '1000.00'), recorded_at: '2027-01-05T09:00:00Z' }];
    expect(shareOf(ledger.projectionCsv(withShare, later, { view: 'fc_report', day: '2026-12-31' }).csv)).toBe('Spent share,2026-12-31,,,0.25');
    expect(shareOf(ledger.projectionCsv(withShare, later, { view: 'fc_report', day: '2026-12-31', closings: [closing] }).csv)).toBe('Spent share,2026-12-31,,,0.22');
  });

  it('refuses last rows that read records, columns the view does not have, or put two things in one column', () => {
    const bad = defs.readDefinition({
      ...raw,
      views: [
        {
          key: 'a', type: 'budget', columns: { x: 'line_name', y: 'budget' },
          export: {
            columns: ['x', 'y'],
            after: [
              { label: '', column: 'w', values: {} },
              { label: 'R', column: 'x', values: { x: '1', y: 'sum(budget.map(b, b.budget))', z: '1' } },
              { label: 'S', column: 'x', values: { y: 'sum(rows.map(r, r.nope))' } },
              { label: 'T', column: 'x', values: { y: '1 +' } },
            ],
          },
        },
        { key: 'b', type: 'budget', columns: { x: 'budget' }, export: { columns: ['x'], after: [] } },
        { key: 'c', type: 'budget', columns: { x: 'budget' }, export: { columns: ['x'], after: 'x' } },
      ],
      closings: [],
    });
    const messages = defs.definitionErrors(bad).map((g: { message: string; values?: Row }) => [g.message, g.values]);
    const part = 'The value of “{column}” in last row “{label}” of the export of view “{view}”';
    expect(messages).toEqual(expect.arrayContaining([
      ['Last row {row} of the export of view “{view}” needs a label.', { view: 'a', row: 1, label: '' }],
      ['Last row “{label}” of the export of view “{view}” puts its label in “{column}”, which the export does not write.', { view: 'a', row: 1, label: '', column: 'w' }],
      ['Last row “{label}” of the export of view “{view}” needs a value in at least one column.', { view: 'a', row: 1, label: '' }],
      ['Last row “{label}” of the export of view “{view}” puts both its label and a value in “{column}”.', { view: 'a', row: 2, label: 'R', column: 'x' }],
      ['Last row “{label}” of the export of view “{view}” gives a value to “{column}”, which the export does not write.', { view: 'a', row: 2, label: 'R', column: 'z' }],
      [`${part} reads the records of {type}; it reads only the view's rows (rows), as_of and rules, so a closed period goes out as it was kept.`, { view: 'a', row: 2, label: 'R', column: 'y', type: 'budget' }],
      [`${part} uses “{field}”, which is not a column of the view.`, { view: 'a', row: 3, label: 'S', column: 'y', field: 'nope' }],
      ['The last rows of the export of view “{view}” need at least one row.', { view: 'b' }],
      ['The last rows of the export of view “{view}” need at least one row.', { view: 'c' }],
    ]));
    expect(messages.some(([m, v]: [string, Row]) => /cannot be read at character/.test(m as string) && (v as Row).label === 'T')).toBe(true);
  });

  it('refuses to write a last row without a day, or one whose value is not one field', () => {
    const s = defs.readDefinition({
      ...raw,
      views: [{ key: 'v', type: 'budget', columns: { k: 'line_name', a: 'budget' }, export: { columns: ['k', 'a'], after: [{ label: 'L', column: 'k', values: { a: 'rows.map(r, r.a)' } }] } }],
      closings: [],
    });
    expect(() => defs.viewCsv(s, 'v', [{ k: 'x', a: GBP('1') }])).toThrow('The last rows of view “v” need the day it is read for (yyyy-MM-dd).');
    expect(() => defs.viewCsv(s, 'v', [{ k: 'x', a: GBP('1') }], '2026-12-31')).toThrow(/The value of “a” in last row “L” of view “v” is .*; give it a number, an amount, a day or text\./);
    const div = defs.readDefinition({ ...raw, views: [{ key: 'v', type: 'budget', columns: { k: 'line_name', a: 'budget' }, export: { columns: ['k', 'a'], after: [{ label: 'L', column: 'k', values: { a: 'sum(rows.map(r, r.a)) / 0' } }] } }], closings: [] });
    expect(() => ledger.projectionCsv(div, ledgerOfTheQuarter(), { view: 'v', day: '2026-12-31' })).toThrow(/射影「v」を CSV にできません：The value of “a” in last row “L” of view “v” cannot be worked out: The expression divides by zero\./);
  });

  it('does not write last rows over a column they read that a row could not work out, though the export does not write it', () => {
    // `tag` is not written, but the last row sums by it: a row without it would quietly drop out of the sum.
    const s = defs.readDefinition({
      ...raw,
      views: [{
        key: 'v', type: 'budget', where: 'fund == "FC"', columns: { k: 'line_name', a: 'budget', tag: 'line_name == "Venue" ? budget / 0 : "D"' },
        export: { columns: ['k', 'a'], after: [{ label: 'D', column: 'k', values: { a: 'sum(rows.filter(x, x.tag == "D").map(x, x.a))' } }] },
      }],
      closings: [],
    });
    expect(defs.exportRowColumns(s, 'v')).toEqual(new Set(['tag', 'a']));
    // Read by a written key, or by one worked out (any column).
    const by = (expr: string) => defs.exportRowColumns(defs.readDefinition({ ...raw, views: [{ ...raw.views[0], key: 'v', type: 'budget', columns: { k: 'line_name', a: 'budget', tag: 'line_name' }, export: { columns: ['k', 'a'], after: [{ label: 'L', column: 'k', values: { a: expr } }] } }], closings: [] }), 'v');
    expect(by('sum(rows.filter(x, x["tag"] == "D").map(x, x.a))')).toEqual(new Set(['tag', 'a']));
    expect(by('rows[0][as_of]')).toEqual(new Set(['k', 'a', 'tag']));
    expect(by('rows[0].a')).toEqual(new Set(['a']));
    expect(() => ledger.projectionCsv(s, ledgerOfTheQuarter(), { view: 'v', day: '2026-12-31' })).toThrow(/計算できない所があるため、CSV にしません：記録 .* の列 tag：The expression divides by zero\./);
    // Rows given without it (as a closing that could not work it out keeps them) are refused too.
    expect(() => defs.viewCsv(s, 'v', [{ k: 'x', a: GBP('5'), tag: 'D' }, { k: 'y', a: GBP('7') }], '2026-12-31')).toThrow('Row 2 of view “v” has no value for “tag”, which its last rows read.');
    // A column the last rows do not read may be missing.
    const s2 = defs.readDefinition({ ...raw, views: [{ key: 'v', type: 'budget', columns: { k: 'line_name', a: 'budget', z: 'budget' }, export: { columns: ['k', 'a'], after: [{ label: 'L', column: 'k', values: { a: 'sum(rows.map(x, x.a))' } }] } }], closings: [] });
    expect(defs.viewCsv(s2, 'v', [{ k: 'x', a: GBP('5') }], '2026-12-31').split('\r\n')[2]).toBe('L,5');
  });

  it('lets a last row name its items as a type is named', () => {
    const s = defs.readDefinition({ ...raw, views: [{ key: 'v', type: 'budget', columns: { k: 'line_name', a: 'budget' }, export: { columns: ['k', 'a'], after: [{ label: 'L', column: 'k', values: { a: 'sum(rows.map(budget, budget.a))' } }] } }], closings: [] });
    expect(defs.definitionErrors(s)).toEqual([]);
    expect(defs.viewCsv(s, 'v', [{ k: 'x', a: GBP('5') }, { k: 'y', a: GBP('2.5') }], '2026-12-31').split('\r\n')[3]).toBe('L,7.5');
  });
});
