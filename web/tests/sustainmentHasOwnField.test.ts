import { describe, expect, it } from 'vitest';
import {
  approvalRoute, definitionErrors, evaluateNorms, gapText, readDefinition, viewRows,
} from '@/Function/sustainment/definition';
import { SUSTAINMENT_TRANSLATIONS } from '@/Function/i18n/sustainmentMessages';

// A record's own empty field (ELE_GAP-042): an intake leaves an empty cell
// out of the record, and reading a field by name that holds nothing cannot
// be worked out. `has(field)` asks whether the record's own field holds a
// value, as `has(x.field)` asks of another record, so a rule can say what
// an empty field stands for.
const shared = await import(new URL('../../supabase/functions/_shared/sustainment/sustainmentDefinition.ts', import.meta.url).pathname);

// S006: the fund of a donation is the company's: KITCHEN → KIT, empty or
// GENERAL → GEN, any other code waits for the treasurer.
const FUND = 'has(appeal) ? (appeal == "KITCHEN" ? "KIT" : appeal == "GENERAL" ? "GEN" : "?") : "GEN"';
const RAW = {
  intent: '寄付を資金に割り当てる',
  types: [
    { key: 'donation', label: 'Donation', kind: 'fact', fields: [
      { key: 'donor', type: 'text' }, { key: 'appeal', type: 'text' }, { key: 'fund', type: 'text' },
      { key: 'amount', type: 'money', currency: 'GBP' }, { key: 'date', type: 'date' },
    ] },
  ],
  norms: [{ key: 'donation_fund', on: 'donation', derive: 'fund', expr: FUND, version: 1 }],
  approvals: [{ key: 'fund_check', type: 'donation', steps: [{ label: 'Treasurer', role: 'owner', when: 'fund == "?"' }] }],
  views: [{ key: 'by_record', type: 'donation', columns: { GEN: 'has(appeal) ? appeal == "GENERAL" : true' } }],
};
const def = readDefinition(RAW);
const ctx = { day: '2026-03-31' };
const gift = (id: string, appeal?: string) => ({
  donor: id, amount: { amount: '25', currency: 'GBP' }, date: '2026-03-02', ...(appeal === undefined ? {} : { appeal }),
});

describe('has(field) on the record itself', () => {
  it('passes the check as a field of the type, in rules, conditions and views', () => {
    expect(definitionErrors(def)).toEqual([]);
  });

  it('S006 C2: a donation without an appeal code is GEN, and only an unknown code waits for the treasurer', () => {
    for (const id of ['D1001', 'D1004', 'D1006', 'D1009']) {
      const filled = evaluateNorms(def, 'donation', gift(id), ctx);
      expect(filled.outcomes, id).toEqual([{ rule: 'donation_fund', version: 1, field: 'fund', status: 'derived', value: 'GEN' }]);
      // No step is left for it, so it goes through every step — unless its condition is false.
      expect(approvalRoute(def, 'donation', filled.fields, ctx)?.conditions[0].holds, id).toBe(false);
    }
    expect(evaluateNorms(def, 'donation', gift('D1002', 'KITCHEN'), ctx).fields.fund).toBe('KIT');
    expect(evaluateNorms(def, 'donation', gift('D1003', ''), ctx).fields.fund).toBe('GEN');
    const d1008 = evaluateNorms(def, 'donation', gift('D1008', 'KITCHN'), ctx);
    expect(d1008.fields.fund).toBe('?');
    expect(approvalRoute(def, 'donation', d1008.fields, ctx)?.conditions[0].holds).toBe(true);
  });

  it('reads the same in a view', () => {
    const rows = viewRows(def, 'by_record', [
      { id: 'a', fields: gift('D1001'), stage: 'confirmed' },
      { id: 'b', fields: gift('D1002', 'KITCHEN'), stage: 'confirmed' },
    ], ctx);
    expect(rows.rows.map((r) => r.columns.GEN)).toEqual([true, false]);
  });

  it('S002 C3: a deposit without a client goes to the owner, one with a client to accounting', () => {
    const s002 = readDefinition({
      intent: '入金の取引先を確定する',
      types: [
        { key: 'client', kind: 'party', fields: [{ key: 'name', type: 'text' }] },
        { key: 'deposit', kind: 'fact', fields: [{ key: 'payer_name', type: 'text' }, { key: 'client', type: 'ref', ref: 'client' }] },
      ],
      approvals: [{ key: 'deposit_client', type: 'deposit', steps: [
        { label: '経理', role: 'member', when: 'has(client)' },
        { label: '代表', role: 'owner', when: '!has(client)' },
      ] }],
    });
    expect(definitionErrors(s002)).toEqual([]);
    expect(approvalRoute(s002, 'deposit', { payer_name: 'ｶﾜｾﾐｼﾞﾕｳｹﾝ' }, ctx)?.steps).toEqual([2]);
    // A reference is told present without reading the record it points at.
    expect(approvalRoute(s002, 'deposit', { payer_name: 'ｿﾗﾏﾒｼﾖﾎﾞｳ', client: 'c1' }, ctx)?.steps).toEqual([1]);
  });

  it('still cannot work out an empty field read by name', () => {
    const plain = readDefinition({ ...RAW, norms: [{ key: 'donation_fund', on: 'donation', derive: 'fund', expr: 'appeal == "KITCHEN" ? "KIT" : "GEN"', version: 1 }] });
    expect(evaluateNorms(plain, 'donation', gift('D1001'), ctx).outcomes[0]).toMatchObject({ status: 'unevaluated' });
  });

  it('refuses has of something that is not a field of the record', () => {
    const bad = (expr: string) => definitionErrors(readDefinition({ ...RAW, norms: [{ key: 'chk', on: 'donation', expr, version: 1 }], approvals: [], views: [] })).map(gapText);
    expect(bad('has(colour)')).toEqual(['Rule “chk” asks “has” of “colour”, which is not a field of the record; write has(field) or has(x.field).']);
    expect(bad('has(donation)')).toEqual(['Rule “chk” asks “has” of “donation”, which is not a field of the record; write has(field) or has(x.field).']);
    expect(bad('donation.all(d, has(d))')).toEqual(['Rule “chk” asks “has” of “d”, which is not a field of the record; write has(field) or has(x.field).']);
    expect(bad('has(donor, appeal)')).toEqual(['Rule “chk” calls “has” with something other than one field; write has(field) or has(x.field).']);
    expect(bad('has("appeal")')).toEqual(['Rule “chk” calls “has” with something other than one field; write has(field) or has(x.field).']);
    expect(bad('has(donation.filter(d, true))')).toEqual(['Rule “chk” calls “has” with something other than one field; write has(field) or has(x.field).']);
    // A rule on no type has no fields of its own.
    const free = definitionErrors(readDefinition({ ...RAW, norms: [{ key: 'chk', expr: 'has(appeal)', version: 1 }], approvals: [], views: [] })).map(gapText);
    expect(free).toEqual(['Rule “chk” asks “has” of “appeal”, which is not a field of the record; write has(field) or has(x.field).']);
    const step = definitionErrors(readDefinition({ ...RAW, approvals: [{ key: 'a', type: 'donation', steps: [{ role: 'owner', when: '!has(colour)' }] }] }));
    expect(step.map(gapText)).toEqual(['The condition of step 1 of approval “a” asks “has” of “colour”, which is not a field of the record; write has(field) or has(x.field).']);
    for (const g of [...step, ...definitionErrors(readDefinition({ ...RAW, norms: [{ key: 'chk', on: 'donation', expr: 'has(1)', version: 1 }] }))]) {
      expect(SUSTAINMENT_TRANSLATIONS.ja[g.message], g.message).toBeDefined();
    }
  });

  it('works the same in the copy the ledger runs', () => {
    expect(shared.evaluateNorms(shared.readDefinition(RAW), 'donation', gift('D1001'), ctx).fields.fund).toBe('GEN');
  });
});
