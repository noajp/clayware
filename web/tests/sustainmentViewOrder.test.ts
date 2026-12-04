import { describe, expect, it } from 'vitest';
// Deno dependencies belong to the Edge runtime, not the web compiler graph.
const ledger = await import(new URL('../../supabase/functions/_shared/sustainment/sustainmentLedger.ts', import.meta.url).pathname);
const defs = await import(new URL('../../supabase/functions/_shared/sustainment/sustainmentDefinition.ts', import.meta.url).pathname);
const tools = await import(new URL('../../supabase/functions/_shared/sustainment/sustainmentTools.ts', import.meta.url).pathname);

// A view's rows in an order the company decides (ELE_GAP-047): S008's
// training report by the last valid day, S007's payables by the currencies
// in the order the company lists them. The orders are the company's; the
// vessel only sorts by the view's own columns.

const FN = '6f1d2c3b-4a59-4e8f-9b7c-1d2e3f4a5b6c';
type Row = Record<string, unknown>;
let seq = 0;
function claim(type: string, fields: Row, occurred: string | null = null): Row {
  ++seq;
  return {
    id: `00000000-0000-4000-8000-${String(seq).padStart(12, '0')}`, seq, function_id: FN, function_published_at: '2026-11-01T00:00:00Z',
    action: 'assert', type_key: type, kind: null, fields, target_id: null, source: 'ai', intake_key: null, row_key: null,
    occurred_on: occurred, recorded_at: '2026-11-01T09:00:00Z', recorded_by: null, agent: 'Claude', note: null, evidence: null, step: null, final: null,
  };
}

// S008 C3, as far as the order goes: the latest certificate of each
// member and training due within 60 days, under the agency's column names.
const expiryDef = (order?: unknown) => defs.readDefinition({
  intent: 'x',
  types: [{ key: 'cert', kind: 'fact', fields: [{ key: 'matricule', type: 'text' }, { key: 'qual', type: 'text' }, { key: 'valid_until', type: 'date' }] }],
  views: [{
    key: 'expiry', type: 'cert',
    where: '!cert.exists(c, c.matricule == matricule && c.qual == qual && c.valid_until > valid_until) && daysBetween(as_of, valid_until) <= 60',
    columns: {
      Matricule: 'matricule', Qualification: 'qual', Fin_de_validite: 'valid_until',
      Jours_restants: 'daysBetween(as_of, valid_until)', Etat: 'valid_until < as_of ? "Expirée" : "À renouveler"',
    },
    ...(order === undefined ? {} : { order }),
    export: { columns: ['Matricule', 'Qualification', { column: 'Fin_de_validite', name: 'Fin de validité' }, { column: 'Jours_restants', name: 'Jours restants' }, { column: 'Etat', name: 'État' }] },
  }],
  closings: [{ key: 'month', types: ['cert'], role: 'owner', views: ['expiry'] }],
});
const ORDERED = expiryDef([{ column: 'Fin_de_validite' }, { column: 'Matricule' }]);

// The staff register comes in by staff number, which is not the report's order.
const cert = (m: string, until: string) => claim('cert', { matricule: m, qual: 'AFGSU 2', valid_until: until });
const register = () => [
  cert('M102', '2026-12-19'), cert('M203', '2026-12-30'), cert('M205', '2027-01-28'),
  cert('M206', '2027-02-04'), cert('M207', '2026-10-02'), cert('M208', '2027-01-30'),
];
const matricules = (csv: string) => csv.trim().split('\r\n').slice(1).map((l) => l.split(',')[0]);

describe('the order of a view', () => {
  it('writes S008’s training report by the last valid day, the expired one first', () => {
    const rows = register();
    const first = ledger.projectionCsv(ORDERED, rows, { view: 'expiry', day: '2026-12-01' });
    expect(matricules(first.csv)).toEqual(['M207', 'M102', 'M203', 'M205', 'M208']);
    expect(first.csv.split('\r\n')[1]).toBe('M207,AFGSU 2,2026-10-02,-60,Expirée');
    // M102 renewed on 2026-12-10: it leaves the report and M206 comes in.
    const later = ledger.projectionCsv(ORDERED, [...rows, cert('M102', '2030-12-09')], { view: 'expiry', day: '2026-12-11' });
    expect(matricules(later.csv)).toEqual(['M207', 'M203', 'M205', 'M208', 'M206']);
    // Read as JSON, the rows come in the same order.
    const read = ledger.projectionOf(ORDERED, rows, { view: 'expiry', day: '2026-12-01' });
    expect(read.view.rows.map((r: Row) => (r.columns as Row).Matricule)).toEqual(['M207', 'M102', 'M203', 'M205', 'M208']);
    // Without an order, the ledger’s.
    expect(matricules(ledger.projectionCsv(expiryDef(), rows, { view: 'expiry', day: '2026-12-01' }).csv)).toEqual(['M102', 'M203', 'M205', 'M207', 'M208']);
  });

  it('keeps the order in what a closing keeps, and writes the closed day from it', () => {
    const rows = register();
    const check = ledger.closingCheck(ORDERED, rows, [], 'month', '2026-11-01', '2026-11-30', new Date('2026-12-02T00:00:00Z'));
    expect(check.problems).toEqual([]);
    const kept = check.snapshot.expiry.rows.map((r: { kept: Row }) => r.kept.Matricule);
    // Read for 2026-11-30: M205 (2027-01-28) is within 60 days of it.
    expect(kept).toEqual(['M207', 'M102', 'M203', 'M205']);
    const closing = {
      id: 'c1', seq: 1, function_id: FN, closing_key: 'month', period_from: '2026-11-01', period_to: '2026-11-30', types: ['cert'],
      snapshot: check.snapshot, ledger_seq: check.ledgerSeq, source: 'person', closed_at: '2026-12-02T00:00:00Z', closed_by: null, agent: null, note: null,
    };
    const csv = ledger.projectionCsv(ORDERED, rows, { view: 'expiry', day: '2026-11-30', closings: [closing] });
    expect(csv.keptBy?.closing).toBe('month');
    expect(matricules(csv.csv)).toEqual(['M207', 'M102', 'M203', 'M205']);
  });

  it('orders S007’s payables JPY, EUR, USD by a column of the company’s rank', () => {
    const d = defs.readDefinition({
      intent: 'x',
      types: [{ key: 'ap', kind: 'commitment', fields: [{ key: 'ccy', type: 'text' }, { key: 'amount', type: 'money' }] }],
      views: [{
        key: 'ap_report', type: 'ap',
        columns: { Currency: 'ccy', Amount: 'amount', Rank: 'ccy == "JPY" ? 1 : ccy == "EUR" ? 2 : 3' },
        order: [{ column: 'Rank' }],
        export: { columns: ['Currency', 'Amount'] },
      }],
    });
    const rows = [
      claim('ap', { ccy: 'USD', amount: { amount: '1200.00', currency: 'USD' } }),
      claim('ap', { ccy: 'JPY', amount: { amount: '350000', currency: 'JPY' } }),
      claim('ap', { ccy: 'EUR', amount: { amount: '800.00', currency: 'EUR' } }),
    ];
    expect(ledger.projectionCsv(d, rows, { view: 'ap_report', day: '2026-11-30' }).csv)
      .toBe('Currency,Amount\r\nJPY,350000\r\nEUR,800\r\nUSD,1200\r\n');
  });

  it('orders numbers as numbers, highest first with desc, nothing last either way, ties as the ledger has them', () => {
    const d = defs.readDefinition({
      intent: 'x',
      types: [{ key: 't', kind: 'fact', fields: [{ key: 'name', type: 'text' }, { key: 'n', type: 'number' }, { key: 'm', type: 'money' }] }],
      views: [
        { key: 'up', type: 't', columns: { name: 'name', n: 'has(n) ? n : null' }, order: [{ column: 'n' }] },
        { key: 'down', type: 't', columns: { name: 'name', n: 'has(n) ? n : null' }, order: [{ column: 'n', desc: true }] },
        { key: 'money', type: 't', columns: { name: 'name', m: 'm' }, order: [{ column: 'm', desc: true }, 'name'] },
      ],
    });
    const rec = (id: string, fields: Row) => ({ id, fields, stage: 'claim' });
    const ctx = { day: '2026-11-30', record: () => null, records: () => [] };
    const names = (key: string, records: Row[]) => defs.viewRows(d, key, records, ctx).rows.map((r: Row) => (r.columns as Row).name);
    const nums = [rec('a', { name: 'a', n: '10' }), rec('b', { name: 'b', n: '9' }), rec('c', { name: 'c' }), rec('d', { name: 'd', n: '10.0' }), rec('e', { name: 'e', n: '-2.5' })];
    expect(names('up', nums)).toEqual(['e', 'b', 'a', 'd', 'c']);
    expect(names('down', nums)).toEqual(['a', 'd', 'b', 'e', 'c']);
    const GBP = (amount: string) => ({ amount, currency: 'GBP' });
    const EUR = (amount: string) => ({ amount, currency: 'EUR' });
    // Each currency together, largest first within it; then by name.
    expect(names('money', [rec('x', { name: 'x', m: GBP('5') }), rec('y', { name: 'y', m: EUR('100') }), rec('z', { name: 'z', m: GBP('50') }), rec('w', { name: 'w', m: GBP('50.00') })]))
      .toEqual(['w', 'z', 'x', 'y']);
  });

  it('checks the order against the view', () => {
    const gaps = (order: unknown) => defs.publishGaps(expiryDef(order)).map((g: { message: string }) => g.message);
    expect(gaps([{ column: 'Fin_de_validite' }, 'Matricule']).filter((m: string) => /order/.test(m))).toEqual([]);
    expect(gaps([])).toContain('The order of view “{view}” needs at least one column.');
    expect(gaps('Fin_de_validite')).toContain('The order of view “{view}” needs at least one column.');
    expect(gaps([{ column: 'valid_until' }])).toContain('View “{view}” is ordered by “{column}”, which is not a column of the view.');
    expect(gaps(['Matricule', { column: 'Matricule', desc: true }])).toContain('View “{view}” is ordered by “{column}” twice.');
    expect(gaps([{ column: 'Matricule', desc: 'yes' }])).toContain('The order of view “{view}” by “{column}” has a desc that is not true or false.');
    expect(expiryDef([{ column: 'Matricule', desc: false }]).views[0].order).toEqual([{ column: 'Matricule' }]);
  });

  it('takes the order through the definition tools', () => {
    const d = tools.applyDefinitionInput(defs.readDefinition({}), { views: [{ key: 'v', type: 'cert', columns: { a: 'x' }, order: [{ column: 'a', desc: true }] }] });
    expect(d.views[0].order).toEqual([{ column: 'a', desc: true }]);
    expect(() => tools.applyDefinitionInput(d, { views: [{ key: 'v', type: 'cert', columns: { a: 'x' }, order: 'a' }] })).toThrow(/order/);
    expect(() => tools.applyDefinitionInput(d, { views: [{ key: 'v', type: 'cert', columns: { a: 'x' }, order: [{ desc: true }] }] })).toThrow(/order/);
  });
});
