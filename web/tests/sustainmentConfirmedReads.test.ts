import { describe, expect, it } from 'vitest';

// Deno dependencies belong to the Edge runtime, not the web compiler graph.
const ledger = await import(new URL('../../supabase/functions/_shared/sustainment/sustainmentLedger.ts', import.meta.url).pathname);
const defs = await import(new URL('../../supabase/functions/_shared/sustainment/sustainmentDefinition.ts', import.meta.url).pathname);

// S005 (a 25-person SaaS in the US): a credit and a usage record go
// through approvals, and the views and rules that read them count only
// those confirmed. The names, amounts and steps are the company's.
const raw = {
  intent: 'Bill usage and spread prepaid revenue',
  types: [
    { key: 'contract', kind: 'commitment', fields: [
      { key: 'contract_no', type: 'text' }, { key: 'customer_id', type: 'text' }, { key: 'usage', type: 'money', currency: 'USD' },
    ] },
    { key: 'credit', kind: 'commitment', fields: [
      { key: 'credit_no', type: 'text' }, { key: 'contract_no', type: 'text' }, { key: 'amount', type: 'money', currency: 'USD' },
    ] },
    { key: 'usage', kind: 'fact', fields: [{ key: 'customer_id', type: 'text' }, { key: 'known', type: 'boolean' }] },
  ],
  norms: [
    { key: 'usage_known', on: 'usage', derive: 'known', expr: 'confirmed(contract).exists(k, k.customer_id == customer_id)', version: 1 },
  ],
  views: [{
    key: 'export', type: 'contract',
    columns: {
      REV_USAGE: 'usage - sum(confirmed(credit).filter(c, c.contract_no == contract_no).map(c, c.amount))',
      ALL_CREDITS: 'sum(credit.filter(c, c.contract_no == contract_no).map(c, c.amount))',
    },
  }],
};
const def = defs.readDefinition(raw);

const FN = '6f1d2c3b-4a59-4e8f-9b7c-1d2e3f4a5b6c';
type Row = Record<string, unknown>;
let seq = 0;
const row = (r: Row, at: string): Row => ({
  id: `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`, seq, function_id: FN, function_published_at: '2026-10-01T00:00:00Z',
  type_key: null, kind: null, fields: null, target_id: null, source: 'tool', intake_key: null, row_key: null,
  occurred_on: null, recorded_at: at, recorded_by: null, agent: null, note: null, evidence: null, ...r,
});
const assert = (type: string, fields: Row, at: string) => row({ action: 'assert', type_key: type, kind: 'commitment', fields }, at);
const confirm = (target: Row, at: string, step?: { step: number; final: boolean }) => row({ action: 'confirm', target_id: target.id, ...(step ?? {}) }, at);
const usd = (amount: string) => ({ amount, currency: 'USD' });

const K2 = assert('contract', { contract_no: 'K2', customer_id: 'acct_1002', usage: usd('1000.00') }, '2026-11-01T09:00:00Z');
const K2_CONFIRMED = confirm(K2, '2026-11-01T10:00:00Z');
const CR1 = assert('credit', { credit_no: 'CR1', contract_no: 'K2', amount: usd('300.00') }, '2026-11-20T09:00:00Z');
// Two steps: the customer success lead, then the CEO.
const CR1_STEP1 = confirm(CR1, '2026-11-21T09:00:00Z', { step: 1, final: false });
const CR1_STEP2 = confirm(CR1, '2026-11-24T09:00:00Z', { step: 2, final: true });

const exportRow = (rows: Row[], opts: Row = {}) => {
  const p = ledger.projectionOf(def, rows, { view: 'export', day: '2026-11-30', ...opts });
  return p.view.rows[0].columns as Record<string, Row>;
};

describe('confirmed(…) in a view (S005 C6)', () => {
  it('leaves out a credit until its last step confirms it', () => {
    const claimed = exportRow([K2, K2_CONFIRMED, CR1]);
    expect(claimed.REV_USAGE).toEqual(usd('1000'));
    // Without confirmed(…), the claim is counted: what C6 saw.
    expect(claimed.ALL_CREDITS).toEqual(usd('300'));
    expect(exportRow([K2, K2_CONFIRMED, CR1, CR1_STEP1]).REV_USAGE).toEqual(usd('1000'));
    expect(exportRow([K2, K2_CONFIRMED, CR1, CR1_STEP1, CR1_STEP2]).REV_USAGE).toEqual(usd('700'));
  });

  it('as of a day, counts only what was confirmed by its end', () => {
    const all = [K2, K2_CONFIRMED, CR1, CR1_STEP1, CR1_STEP2];
    expect(exportRow(all, { asOf: '2026-11-23' }).REV_USAGE).toEqual(usd('1000'));
    expect(exportRow(all, { asOf: '2026-11-24' }).REV_USAGE).toEqual(usd('700'));
  });

  it('stops counting a credit once it is reversed', () => {
    const reversed = row({ action: 'reverse', target_id: CR1.id }, '2026-11-25T09:00:00Z');
    expect(exportRow([K2, K2_CONFIRMED, CR1, CR1_STEP1, CR1_STEP2, reversed]).REV_USAGE).toEqual(usd('1000'));
  });
});

describe('confirmed(…) in a rule (S005 C3)', () => {
  const known = (rows: Row[], alongside: Row[] = []) => {
    const lookup = ledger.lookupAround(ledger.ledgerLookup(rows), { alongside });
    return defs.evaluateNorms(def, 'usage', { customer_id: 'acct_1002' }, { day: '2026-10-20', ...lookup }).fields.known;
  };

  it('does not take a contract nobody has confirmed for a known customer', () => {
    expect(known([K2])).toBe(false);
    expect(known([K2, K2_CONFIRMED])).toBe(true);
  });

  it('takes the other new records of the same append as claims', () => {
    expect(known([], [{ type: 'contract', id: 'new', fields: { contract_no: 'K9', customer_id: 'acct_1002' } }])).toBe(false);
  });

  it('cannot be worked out where the records carry no stage', () => {
    const ev = defs.evaluateNorms(def, 'usage', { customer_id: 'acct_1002' }, {
      day: '2026-10-20', records: () => [{ id: 'k', fields: { customer_id: 'acct_1002' } }],
    });
    expect(ev.outcomes[0].status).toBe('unevaluated');
    expect(ev.outcomes[0].reason).toMatch(/confirmed/);
  });
});

describe('confirmed(…) when the definition is checked', () => {
  const messages = (patch: Row) => defs.definitionErrors(defs.readDefinition({ ...raw, ...patch })).map((g: { message: string }) => g.message);

  it('passes the records of a type and checks the fields read from them', () => {
    expect(defs.definitionErrors(def)).toEqual([]);
    const typo = messages({ views: [{ key: 'export', type: 'contract', columns: { x: 'sum(confirmed(credit).map(c, c.amont))' } }] });
    expect(typo.some((m: string) => m.includes('which is not a field of'))).toBe(true);
  });

  it('refuses one record and a wrong number of values', () => {
    const contractRef = { types: [...raw.types, { key: 'note', kind: 'fact', fields: [{ key: 'contract', type: 'ref', ref: 'contract' }] }] };
    // On a note, `contract` is its own field: the one record it points at.
    const single = messages({ ...contractRef, norms: [{ key: 'n', on: 'note', expr: 'size(confirmed(contract)) > 0', version: 1 }] });
    expect(single).toContain('Rule “{rule}” gives “{fn}” one record; it takes the records of a type.');
    const two = messages({ norms: [{ key: 'n', on: 'usage', expr: 'size(confirmed(contract, credit)) > 0', version: 1 }] });
    expect(two).toContain('Rule “{rule}” calls “{fn}” with {count} values; it takes {takes}.');
  });
});
