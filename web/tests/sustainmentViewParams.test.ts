import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// Deno dependencies belong to the Edge runtime, not the web compiler graph.
const ledger = await import(new URL('../../supabase/functions/_shared/sustainment/sustainmentLedger.ts', import.meta.url).pathname);
const defs = await import(new URL('../../supabase/functions/_shared/sustainment/sustainmentDefinition.ts', import.meta.url).pathname);

// A view read with what the person names each time (ELE_GAP-061): one
// invoice for whichever project and month, one report for whichever client,
// with the project's holder written above the header. The names, the
// columns and the format are the company's; the vessel binds the values.
type Row = Record<string, unknown>;
const load = (id: string) => JSON.parse(readFileSync(new URL(`../../vessel/simulations/${id}/function.json`, import.meta.url), 'utf8'));
const errorsOf = (raw: Row) => defs.definitionErrors(defs.readDefinition(raw)).map((g: { message: string }) => g.message);

describe('S019 C6: one invoice view for any project and month', () => {
  const S019 = load('S019');
  const one = S019.views.find((v: { key: string }) => v.key === 'invoice_pc1');
  const LAB = (part: string) => `[labs.filter(l, l.code == [project.filter(p, p.code == for_proj)].map(ps, ps[0].lab)[0])].map(ls, ls[0].${part})[0]`;
  const invoice = {
    ...one,
    key: 'invoice', label: '請求書（Invoice）',
    params: [{ key: 'for_proj', label: '研究費' }, { key: 'period', label: '月' }],
    where: 'proj == for_proj && kind != "NONE" && month == period',
    export: {
      ...one.export,
      before: [
        { label: 'Project', column: 'No', values: { Date: 'for_proj' } },
        { label: 'Lab', column: 'No', values: { Date: LAB('name') } },
        { label: 'Class', column: 'No', values: { Date: LAB('cls') } },
      ],
    },
  };
  const raw = { ...S019, views: [invoice, ...S019.views.filter((v: { key: string }) => !v.key.startsWith('invoice_') && v.key !== 'project_head')] };
  const def = defs.readDefinition(raw);
  const SEK = (amount: string) => ({ amount, currency: 'SEK' });
  const labs = [
    { id: 'l1', fields: { code: 'L-A', name: '【架空】Sandvreten-gruppen', cls: 'INTERN' } },
    { id: 'l3', fields: { code: 'L-C', name: '【架空】Biovarv AB', cls: 'EXTERN' } },
  ];
  const project = [
    { id: 'p1', fields: { code: 'P-A1', lab: 'L-A' } },
    { id: 'p4', fields: { code: 'P-C1', lab: 'L-C' } },
  ];
  let n = 0;
  const booking = (no: string, proj: string, sday: string, start: string, instr: string, kind: string, qty: string, unit: string, rate: string, cls: string, month: string) => ({
    id: `b${++n}`, stage: 'claim',
    fields: { no, proj, sday, start, instr, kind, qty, unit, rate: SEK(rate), amount: SEK(String(Number(qty) * Number(rate))), cls, month },
  });
  const records = [
    booking('B-001', 'P-A1', '2026-12-08', '2026-12-08 11:00', 'I-01', 'USED', '3', 'h', '450.00', 'INTERN', '2026-12'),
    booking('B-005', 'P-C1', '2026-12-11', '2026-12-11 09:00', 'I-01', 'LATE_CANCEL', '1', 'h', '1350.00', 'EXTERN', '2026-12'),
    booking('B-009', 'P-C1', '2026-12-15', '2026-12-15 08:00', 'I-02', 'BLOCK', '1', 'block', '27000.00', 'EXTERN', '2026-12'),
    booking('B-007', 'P-C1', '2026-12-16', '2026-12-16 08:00', 'I-02', 'LATE_RELEASE', '1', 'block', '27000.00', 'EXTERN', '2026-12'),
    booking('B-006', 'P-C1', '2026-12-16', '2026-12-16 08:00', 'I-02', 'NONE', '1', 'block', '9000.00', 'EXTERN', '2026-12'),
    booking('LOG-0005', 'P-C1', '2026-12-29', '2026-12-29 10:00', 'I-01', 'UNBOOKED', '1', 'h', '1350.00', 'EXTERN', '2027-01'),
  ];
  const ctx = { record: () => null, records: (type: string) => (type === 'labs' ? labs : type === 'project' ? project : type === 'booking' ? records : []) };
  const csv = (params: Row, day: string) => {
    const read = defs.viewRows(def, 'invoice', records, { day, ...ctx }, { kept: true, params });
    return defs.viewCsv(def, 'invoice', read.rows.map((r: { kept: Row }) => r.kept), day, { params, ctx });
  };

  it('accepts one invoice view with its parameters and top rows', () => {
    expect(defs.definitionErrors(def)).toEqual([]);
  });

  it('writes P-C1 for 2026-12 as the expected report, the project, lab and class above', () => {
    expect(csv({ for_proj: 'P-C1', period: '2026-12' }, '2027-01-04')).toBe([
      'Project,P-C1,,,,,,',
      'Lab,【架空】Biovarv AB,,,,,,',
      'Class,EXTERN,,,,,,',
      'No,Date,Instr,Kind,Qty,Unit,Rate,Amount',
      'B-005,2026-12-11,I-01,LATE_CANCEL,1.00,h,1350.00,1350.00',
      'B-009,2026-12-15,I-02,BLOCK,1.00,block,27000.00,27000.00',
      'B-007,2026-12-16,I-02,LATE_RELEASE,1.00,block,27000.00,27000.00',
      'NET,,,,,,,55350.00',
      'VAT,,,,,,,13837.50',
      'ROUNDING,,,,,,,0.50',
      'TOTAL,,,,,,,69188.00',
    ].join('\r\n') + '\r\n');
  });

  it('reads the same view for another project and month', () => {
    const a1 = csv({ for_proj: 'P-A1', period: '2026-12' }, '2027-01-04').split('\r\n');
    expect(a1.slice(0, 4)).toEqual(['Project,P-A1,,,,,,', 'Lab,【架空】Sandvreten-gruppen,,,,,,', 'Class,INTERN,,,,,,', 'No,Date,Instr,Kind,Qty,Unit,Rate,Amount']);
    expect(a1.slice(4, 6)).toEqual(['B-001,2026-12-08,I-01,USED,3.00,h,450.00,1350.00', 'NET,,,,,,,1350.00']);
    const c1jan = csv({ for_proj: 'P-C1', period: '2027-01' }, '2027-01-08').split('\r\n');
    expect(c1jan.slice(4, 6)).toEqual(['LOG-0005,2026-12-29,I-01,UNBOOKED,1.00,h,1350.00,1350.00', 'NET,,,,,,,1350.00']);
    expect(defs.viewRows(def, 'invoice', records, { day: '2027-01-04', ...ctx }, { params: { for_proj: 'P-C1', period: '2026-12' } }).params)
      .toEqual({ for_proj: 'P-C1', period: '2026-12' });
  });

  it('refuses to read it without its parameters, or with one it does not take', () => {
    const read = (params?: Row) => () => defs.viewRows(def, 'invoice', records, { day: '2027-01-04', ...ctx }, { params });
    expect(read()).toThrow('View “invoice” is read with for_proj (研究費), period (月); give them a value.');
    expect(read({ for_proj: 'P-C1' })).toThrow('View “invoice” is read with period (月); give it a value.');
    expect(read({ for_proj: 'P-C1', period: '2026-12', lab: 'L-C' })).toThrow('View “invoice” has no parameter “lab”; its parameters are for_proj, period.');
    expect(read({ for_proj: ' ', period: '2026-12' })).toThrow('Parameter “for_proj” of view “invoice” needs a value as text.');
    expect(() => defs.viewCsv(def, 'invoice', [], '2027-01-04')).toThrow(/is read with for_proj/);
  });
});

describe('S018 C6: one report for whichever client', () => {
  const S018 = load('S018');
  const k01 = S018.views.find((v: { key: string }) => v.key === 'report_k01');
  const report = { ...k01, key: 'report', params: [{ key: 'for_client', label: '荷主' }], where: k01.where.replace('client == "K-01"', 'client == for_client') };
  const def = defs.readDefinition({ ...S018, views: [...S018.views, report] });
  const PLN = (amount: string) => ({ amount, currency: 'PLN' });
  const adjust = (id: string, no: string, client: string, reason: string, qty: string, value: string) => ({
    id, stage: 'confirmed',
    fields: { no, line: '1', client, cc: 'CC-001', eff: '2026-12-08', sku: 'S-100', loc: 'A-01-01', qty, reason, unit: PLN('24.50'), value: PLN(value), steps: '1' },
  });
  const decision = (adj: string, at: string, month: string) => ({ id: `d-${adj}`, stage: 'confirmed', fields: { adj, at, verdict: 'APPROVE', step: '1', month } });
  const adjusts = [
    adjust('a1', 'ADJ-002', 'K-01', 'R-MIS', '-10', '-245.00'),
    adjust('a2', 'ADJ-003', 'K-01', 'R-DMG', '-2', '-49.00'),
    adjust('a3', 'ADJ-005', 'K-02', 'R-RCV', '2', '49.00'),
    adjust('a4', 'ADJ-008', 'K-02', 'R-UNK', '-5', '-122.50'),
  ];
  const decisions = [decision('ADJ-002', '2026-12-09', '2026-12'), decision('ADJ-003', '2026-12-09', '2026-12'), decision('ADJ-005', '2026-12-10', '2026-12'), decision('ADJ-008', '2027-01-05', '2027-01')];
  const ctx = { day: '2026-12-31', record: () => null, records: (type: string) => (type === 'decision' ? decisions : type === 'adjust' ? adjusts : []) };
  const csvOf = (key: string, params?: Row) => {
    const read = defs.viewRows(def, key, adjusts, ctx, { kept: true, params });
    return defs.viewCsv(def, key, read.rows.map((r: { kept: Row }) => r.kept), ctx.day, { params });
  };

  it('accepts the one report and gives each client the rows of its own report', () => {
    expect(defs.definitionErrors(def)).toEqual([]);
    const one = csvOf('report', { for_client: 'K-01' });
    expect(one).toBe(csvOf('report_k01'));
    expect(one.split('\r\n').slice(1, 3).map((l: string) => l.split(',')[0])).toEqual(['ADJ-002', 'ADJ-003']);
    const two = csvOf('report', { for_client: 'K-02' });
    expect(two).toBe(csvOf('report_k02'));
    expect(two.split('\r\n').slice(1, 3)).toEqual([expect.stringMatching(/^ADJ-005,2026-12-10,/), 'NET,,,,,,,,,49.00']);
  });
});

describe('the check of parameters and top rows', () => {
  const S006 = load('S006');
  const fc = {
    ...S006.views.find((v: { key: string }) => v.key === 'fc_report'),
    export: { columns: [{ column: 'Budget_line', name: 'Budget line' }, 'Budget'], places: 2 },
  };
  const view = (over: Row) => ({ ...S006, views: [...S006.views, { ...fc, key: 'by_fund', where: 'fund == for_fund', params: [{ key: 'for_fund' }], ...over }] });

  it('accepts a parameter read as a name, of each type', () => {
    expect(errorsOf(view({}))).toEqual([]);
    expect(errorsOf(view({ params: [{ key: 'for_fund', type: 'text' }, { key: 'upto', type: 'day' }, { key: 'cap', type: 'number' }], where: 'fund == for_fund && as_of <= upto && cap > 0' }))).toEqual([]);
  });

  it('refuses a parameter that is not named or typed as one, or stands for something else', () => {
    expect(errorsOf(view({ params: [] }))).toContain('The parameters of view “{view}” need at least one parameter.');
    expect(errorsOf(view({ params: [{ key: 'for_fund' }, { key: 'for_fund' }] }))).toContain('View “{view}” has two parameters named “{param}”.');
    expect(errorsOf(view({ params: [{ key: 'for_fund' }, { key: 'fund' }] }))).toContain('Parameter “{param}” of view “{view}” has the name of a field of {type}; rename it.');
    expect(errorsOf(view({ params: [{ key: 'for_fund' }, { key: 'as_of' }] }))).toContain('Parameter “{param}” of view “{view}” has the name of a value the view gives; rename it.');
    expect(errorsOf(view({ params: [{ key: 'for_fund' }, { key: 'line' }] }))).toContain('Parameter “{param}” of view “{view}” has the name of a type or rule; rename it.');
    expect(errorsOf(view({ params: [{ key: 'for_fund', type: 'month' }] }))).toContain('Parameter “{param}” of view “{view}” is a “{kind}”, which is not text, day or number.');
    expect(errorsOf(view({ params: [{ key: 'for fund' }] })).some((m: string) => m.startsWith('The name of parameter'))).toBe(true);
    // A view without the parameter does not know the name.
    expect(errorsOf(view({ params: undefined })).some((m: string) => m.includes('“{name}”, which is not a type, a field or a rule'))).toBe(true);
  });

  it('checks the top rows as the last rows, reading the parameters, the rules and the records but not the rows', () => {
    const top = (values: Row) => view({ export: { ...fc.export, before: [{ label: 'Fund', column: 'Budget_line', values }] } });
    expect(errorsOf(top({ Budget: 'for_fund' }))).toEqual([]);
    expect(errorsOf(top({ Budget: 'size(line.filter(l, l.fund == for_fund))' }))).toEqual([]);
    expect(errorsOf(top({ Budget: 'size(rows)' })).some((m: string) => m.includes('in top row “{label}”') && m.includes('“{name}”'))).toBe(true);
    expect(errorsOf(top({ Nope: 'for_fund' }))).toContain('Top row “{label}” of the export of view “{view}” gives a value to “{column}”, which the export does not write.');
    expect(errorsOf(view({ export: { ...fc.export, before: [] } }))).toContain('The top rows of the export of view “{view}” need at least one row.');
  });

  it('refuses a closing that keeps a view read with parameters, or top rows reading records', () => {
    const closing = { key: 'q', types: ['line'], role: 'owner', views: ['by_fund'] };
    expect(errorsOf({ ...view({}), closings: [closing] })).toContain('Closing “{closing}” keeps “{view}”, which is read with parameters; a closing keeps a view read without them.');
    const reads = { ...S006, views: [...S006.views, { ...fc, key: 'by_fund', export: { ...fc.export, before: [{ label: 'Lines', column: 'Budget_line', values: { Budget: 'size(line)' } }] } }], closings: [closing] };
    expect(errorsOf(reads)).toContain('Closing “{closing}” keeps “{view}”, whose top rows read the records of a type; a kept export reads only its rows, as_of and rules.');
    // Through a rule that reads them, too.
    const viaRule = {
      ...reads,
      norms: [...S006.norms, { key: 'line_count', label: 'lines', expr: 'size(line)', valid_from: '2026-01-01', version: 1 }],
      views: [...S006.views, { ...fc, key: 'by_fund', export: { ...fc.export, before: [{ label: 'Lines', column: 'Budget_line', values: { Budget: 'line_count' } }] } }],
    };
    expect(errorsOf(viaRule)).toContain('Closing “{closing}” keeps “{view}”, whose top rows read the records of a type; a kept export reads only its rows, as_of and rules.');
    const stable = { ...reads, views: [...S006.views, { ...fc, key: 'by_fund', export: { ...fc.export, before: [{ label: 'As of', column: 'Budget_line', values: { Budget: 'as_of' } }] } }] };
    expect(errorsOf(stable)).toEqual([]);
  });

  it('writes a view without parameters as before, and refuses parameters it does not take', () => {
    const def = defs.readDefinition({ ...view({}), views: [...view({}).views, { ...fc, key: 'plain' }] });
    expect(defs.viewCsv(def, 'plain', [{ Budget_line: 'Staff', Budget: { amount: '1', currency: 'GBP' } }])).toBe('Budget line,Budget\r\nStaff,1.00\r\n');
    expect(() => defs.viewCsv(def, 'plain', [], '2026-12-31', { params: { for_fund: 'FC' } })).toThrow('View “plain” takes no parameters, so “for_fund” cannot be given.');
    expect(() => defs.viewCsv(def, 'by_fund', [], '2026-12-31', { params: { for_fund: 'FC' } })).not.toThrow();
    const typed = defs.readDefinition(view({ params: [{ key: 'for_fund' }, { key: 'upto', type: 'day' }, { key: 'cap', type: 'number' }] }));
    const bad = (params: Row) => defs.viewParamProblem(typed.views.find((v: { key: string }) => v.key === 'by_fund'), params);
    expect(bad({ for_fund: 'FC', upto: '2026-13-01', cap: '1' })).toBe('Parameter “upto” of view “by_fund” is a day; 2026-13-01 is not yyyy-MM-dd.');
    expect(bad({ for_fund: 'FC', upto: '2026-12-01', cap: 'x' })).toBe('Parameter “cap” of view “by_fund” is a number; x is not one.');
    expect(bad({ for_fund: 'FC', upto: '2026-12-01', cap: '1.5' })).toBeNull();
  });
});

describe('getSustainmentProjection with params', () => {
  const S006 = load('S006');
  const fc = S006.views.find((v: { key: string }) => v.key === 'fc_report');
  const raw = {
    ...S006,
    views: [...S006.views, {
      ...fc, key: 'by_fund', where: 'fund == for_fund', params: [{ key: 'for_fund', label: 'Fund' }],
      export: {
        columns: [{ column: 'Budget_line', name: 'Budget line' }, 'Budget'], places: 2,
        before: [
          { label: 'Fund', column: 'Budget_line', values: { Budget: 'for_fund' } },
          { label: 'Lines', column: 'Budget_line', values: { Budget: 'size(budget.filter(b, b.fund == for_fund))' } },
        ],
      },
    }],
  };
  const FN = '6f1d2c3b-4a59-4e8f-9b7c-1d2e3f4a5b6c';
  let seq = 0;
  const claim = (fields: Row) => ({
    id: `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`, seq, function_id: FN, function_published_at: '2026-11-01T00:00:00Z',
    action: 'assert', type_key: 'budget', kind: null, fields, target_id: null, source: 'ai', intake_key: null, row_key: null,
    occurred_on: null, recorded_at: '2026-11-01T09:00:00Z', recorded_by: null, agent: 'Claude', note: null, evidence: null, step: null, final: null,
  });
  const GBP = (amount: string) => ({ amount, currency: 'GBP' });
  const records = [
    claim({ fund: 'FC', line_name: 'Staff', budget: GBP('24000.00') }),
    claim({ fund: 'FC', line_name: 'Food', budget: GBP('9000.00') }),
    claim({ fund: 'AL', line_name: 'Salaries', budget: GBP('15000.00') }),
  ];
  const db = {
    from: (table: string) => {
      const filters: [string, unknown][] = [];
      let range: [number, number] | null = null;
      const rows = () => {
        const src: Row[] = table === 'sustainment_functions' ? [{ id: FN, status: 'published', definition: raw, activity_space_id: 'space' }]
          : table === 'sustainment_records' ? records : [];
        const hit = src.filter((r) => filters.every(([k, v]) => r[k] === v));
        return range ? hit.slice(range[0], range[1] + 1) : hit;
      };
      const q = {
        select: () => q, order: () => q,
        eq: (k: string, v: unknown) => { filters.push([k, v]); return q; },
        range: (a: number, b: number) => { range = [a, b]; return q; },
        maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
        then: (resolve: (v: unknown) => void) => resolve({ data: rows(), error: null }),
      };
      return q;
    },
    rpc: async () => ({ data: null, error: null }),
  };
  const call = (input: Row) => ledger.runLedgerTool(db, 'getSustainmentProjection', { functionId: FN, ...input }, { agent: 'Agent', userId: 'u1' });

  it('writes the view for the fund named, with the top rows read from the ledger', async () => {
    const fc1 = await call({ view: 'by_fund', day: '2026-12-31', format: 'csv', params: { for_fund: 'FC' } });
    expect(fc1).toMatchObject({ ok: true, data: { view: 'by_fund', params: { for_fund: 'FC' }, rows: 2 } });
    expect(fc1.data.csv).toBe('Fund,FC\r\nLines,2.00\r\nBudget line,Budget\r\nStaff,24000.00\r\nFood,9000.00\r\n');
    // As a query string carries it: the pairs, or their JSON.
    expect((await call({ view: 'by_fund', day: '2026-12-31', format: 'csv', params: 'for_fund=AL' })).data.csv).toBe('Fund,AL\r\nLines,1.00\r\nBudget line,Budget\r\nSalaries,15000.00\r\n');
    expect((await call({ view: 'by_fund', day: '2026-12-31', params: '{"for_fund":"AL"}' })).data.view).toMatchObject({ params: { for_fund: 'AL' }, rows: [{ columns: { Budget_line: 'Salaries' } }] });
  });

  it('refuses params without a view, a missing one, and one the view does not take', async () => {
    expect(await call({ params: { for_fund: 'FC' } })).toEqual({ ok: false, error: 'params は view と一緒に渡してください' });
    expect((await call({ view: 'by_fund', day: '2026-12-31', format: 'csv' })).error).toBe('射影「by_fund」の引数：View “by_fund” is read with for_fund (Fund); give it a value.');
    expect((await call({ view: 'by_fund', day: '2026-12-31' })).error).toMatch(/射影「by_fund」の引数：View “by_fund” is read with for_fund/);
    expect((await call({ view: 'fc_report', day: '2026-12-31', params: 'for_fund=FC' })).error).toMatch(/takes no parameters/);
    expect((await call({ view: 'by_fund', params: 'for_fund' })).error).toBe('params の「for_fund」は name=value の形で渡してください');
    expect((await call({ view: 'by_fund', params: ['FC'] })).error).toBe('params は引数の名前 → 値のオブジェクトで渡してください');
  });
});
