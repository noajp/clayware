import { describe, expect, it } from 'vitest';
// Deno dependencies belong to the Edge runtime, not the web compiler graph.
const ledger = await import(new URL('../../supabase/functions/_shared/sustainment/sustainmentLedger.ts', import.meta.url).pathname);
const defs = await import(new URL('../../supabase/functions/_shared/sustainment/sustainmentDefinition.ts', import.meta.url).pathname);

// Which versions of the values a record was worked out from (ELE_GAP-050),
// on books shaped like S009's (a lender whose rate is revised from
// 2026-11-01, a schedule split from each disbursement) and S006's (a
// payroll line whose share follows the pay day). The rates and shares are
// the company's; the vessel keeps which version each record read.
const KES = (amount: string) => ({ amount, currency: 'KES' });
const raw = {
  intent: '貸し出しと返済の予定を持つ',
  sections: { facts: ['貸し出し', '予定表の回', '給与の行'] },
  types: [
    { key: 'disbursement', kind: 'fact', fields: [
      { key: 'loan_no', type: 'text' }, { key: 'product', type: 'text' }, { key: 'date', type: 'date' },
      { key: 'principal', type: 'money', currency: 'KES' }, { key: 'interest', type: 'money', currency: 'KES' },
      { key: 'repayable', type: 'money', currency: 'KES' },
    ] },
    { key: 'installment', kind: 'commitment', fields: [
      { key: 'disb', type: 'ref', ref: 'disbursement' }, { key: 'k', type: 'number' }, { key: 'due', type: 'money', currency: 'KES' },
      { key: 'grace', type: 'number' },
    ] },
    { key: 'pay_line', kind: 'fact', fields: [
      { key: 'employee', type: 'text' }, { key: 'gross', type: 'money', currency: 'KES' }, { key: 'share', type: 'number' },
    ] },
  ],
  norms: [
    { key: 'kik_rate', value: { amount: '0.10' }, valid_from: '2026-01-01', valid_to: '2026-10-31', version: 1 },
    { key: 'kik_rate', value: { amount: '0.09' }, valid_from: '2026-11-01', version: 2 },
    { key: 'bia_rate', value: { amount: '0.015' }, valid_from: '2026-01-01', version: 1 },
    { key: 'bia_count', value: { amount: '12' }, valid_from: '2026-01-01', version: 1 },
    // Each line of the schedule reads the grace days; the last line reads the late grace instead.
    { key: 'grace_days', value: { amount: '3' }, valid_from: '2026-01-01', version: 1 },
    { key: 'late_grace', value: { amount: '7' }, valid_from: '2026-01-01', version: 1 },
    { key: 'inst_grace', on: 'installment', derive: 'grace', version: 1, expr: 'k == 24 ? late_grace.amount : grace_days.amount' },
    { key: 'disb_interest', on: 'disbursement', derive: 'interest', version: 1,
      expr: 'product == "KIK" ? principal * kik_rate.amount : principal * bia_rate.amount * bia_count.amount' },
    { key: 'disb_repayable', on: 'disbursement', derive: 'repayable', version: 1, expr: 'principal + interest' },
    { key: 'share_kemi', value: { amount: '0.60' }, valid_from: '2026-10-01', valid_to: '2026-11-30', version: 1 },
    { key: 'share_kemi', value: { amount: '0.70' }, valid_from: '2026-12-01', version: 2 },
    { key: 'line_share', on: 'pay_line', derive: 'share', version: 1, expr: 'employee == "Kemi Ashdown" ? share_kemi : 1' },
  ],
  allocations: [
    { key: 'schedule', from: 'disbursement', amount: 'repayable', to: 'installment', into: 'due', ref: 'disb',
      lines: 'product == "KIK" ? [1, 2].map(k, {"k": k, "due": k == 1 ? round(repayable / 2) : repayable - round(repayable / 2)}) : '
        + '[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24].map(k, {"k": k, "due": k < 24 ? round(repayable / 24) : repayable - round(repayable / 24) * 23})' },
  ],
  views: [
    { key: 'loans', type: 'disbursement', columns: { Loan: 'loan_no', Rate_Now: 'kik_rate.amount' } },
  ],
};
const def = defs.readDefinition(raw);
const typeOf = (k: string) => def.types.find((t: { key: string }) => k === t.key);

describe('the versions of the values a rule read', () => {
  it('keeps the version of the rate in effect on the day of each disbursement', () => {
    const before = ledger.applyRules(def, typeOf('disbursement'), { loan_no: 'L-1003', product: 'KIK', date: '2026-10-15', principal: KES('22000') }, '2026-10-15');
    expect(before.fields.interest).toEqual(KES('2200'));
    expect(before.norms.read).toEqual([{ rule: 'kik_rate', version: 1 }]);
    const after = ledger.applyRules(def, typeOf('disbursement'), { loan_no: 'L-1004', product: 'KIK', date: '2026-11-05', principal: KES('30000') }, '2026-11-05');
    expect(after.fields.interest).toEqual(KES('2700'));
    expect(after.norms.read).toEqual([{ rule: 'kik_rate', version: 2 }]);
  });

  it('keeps only the values the expression reached, not every value it names', () => {
    const bia = ledger.applyRules(def, typeOf('disbursement'), { loan_no: 'L-1006', product: 'BIA', date: '2026-11-05', principal: KES('10000') }, '2026-11-05');
    expect(bia.norms.read).toEqual([{ rule: 'bia_count', version: 1 }, { rule: 'bia_rate', version: 1 }]);
  });

  it('keeps once on a split the versions the record it splits was worked out from, and reads them back on each line', () => {
    const fields = { loan_no: 'L-1003', product: 'KIK', date: '2026-10-15', principal: KES('22000') };
    const ruled = ledger.applyRules(def, typeOf('disbursement'), fields, '2026-10-15');
    const split = ledger.allocateClaim(def, typeOf('disbursement'), ruled.fields, '2026-10-15', {}, {}, ruled.norms.read);
    expect(split.problems).toEqual([]);
    const [allocation] = split.allocations;
    // What every line read alike is kept once, not on every line: a long schedule stays within what evidence may hold.
    expect(allocation.read).toEqual([{ rule: 'grace_days', version: 1 }, { rule: 'kik_rate', version: 1 }]);
    for (const line of allocation.lines) expect(line.norms.read).toBeUndefined();
    const claim = {
      id: '00000000-0000-4000-8000-000000000001', type: 'disbursement', kind: 'fact', fields: ruled.fields, occurredOn: '2026-10-15',
      recordedAt: '2026-10-15T09:00:00Z', evidence: ledger.claimExtras({ ...ruled, allocations: split.allocations }).evidence,
    };
    const lines = ledger.allocatedViews(def, [claim]);
    expect(lines).toHaveLength(2);
    for (const line of lines) {
      expect(line.evidence.norms).toMatchObject({ day: '2026-10-15', read: [{ rule: 'grace_days', version: 1 }, { rule: 'kik_rate', version: 1 }] });
    }
  });

  it('keeps on a line only what it read otherwise than the other lines', () => {
    const ruled = ledger.applyRules(def, typeOf('disbursement'), { loan_no: 'L-1006', product: 'BIA', date: '2026-11-05', principal: KES('10000') }, '2026-11-05');
    const split = ledger.allocateClaim(def, typeOf('disbursement'), ruled.fields, '2026-11-05', {}, {}, ruled.norms.read);
    expect(split.problems).toEqual([]);
    const [allocation] = split.allocations;
    expect(allocation.lines).toHaveLength(24);
    // grace_days is read by 23 lines, late_grace by one: neither is alike on every line.
    expect(allocation.read).toEqual([{ rule: 'bia_count', version: 1 }, { rule: 'bia_rate', version: 1 }]);
    expect(allocation.lines[0].norms.read).toEqual([{ rule: 'grace_days', version: 1 }]);
    expect(allocation.lines[23].norms.read).toEqual([{ rule: 'late_grace', version: 1 }]);
    const claim = {
      id: '00000000-0000-4000-8000-000000000002', type: 'disbursement', kind: 'fact', fields: ruled.fields, occurredOn: '2026-11-05',
      recordedAt: '2026-11-05T09:00:00Z', evidence: ledger.claimExtras({ ...ruled, allocations: split.allocations }).evidence,
    };
    const lines = ledger.allocatedViews(def, [claim]);
    expect(lines[23].evidence.norms.read).toEqual([{ rule: 'bia_count', version: 1 }, { rule: 'bia_rate', version: 1 }, { rule: 'late_grace', version: 1 }]);
  });

  it('keeps the version of a share read by the rules of the line itself', () => {
    const oct = ledger.applyRules(def, typeOf('pay_line'), { employee: 'Kemi Ashdown', gross: KES('2412.37') }, '2026-10-28');
    expect(oct.fields.share).toBe('0.6');
    expect(oct.norms.read).toEqual([{ rule: 'share_kemi', version: 1 }]);
    const dec = ledger.applyRules(def, typeOf('pay_line'), { employee: 'Kemi Ashdown', gross: KES('2412.37') }, '2026-12-23');
    expect(dec.norms.read).toEqual([{ rule: 'share_kemi', version: 2 }]);
    const other = ledger.applyRules(def, typeOf('pay_line'), { employee: 'Ruth Penhallow', gross: KES('1830') }, '2026-12-23');
    expect(other.norms.read).toBeUndefined();
  });

  it('carries the versions into the evidence a claim is appended with', () => {
    const ruled = ledger.applyRules(def, typeOf('disbursement'), { loan_no: 'L-1004', product: 'KIK', date: '2026-11-05', principal: KES('30000') }, '2026-11-05');
    const split = ledger.allocateClaim(def, typeOf('disbursement'), ruled.fields, '2026-11-05', {}, {}, ruled.norms.read);
    const extras = ledger.claimExtras({ ...ruled, allocations: split.allocations });
    expect(extras.evidence.norms.read).toEqual([{ rule: 'kik_rate', version: 2 }]);
    expect(extras.evidence.allocations[0].read).toEqual([{ rule: 'grace_days', version: 1 }, { rule: 'kik_rate', version: 2 }]);
  });

  it('gives a view the versions its columns read on the day it is read for', () => {
    const records = [{ id: 'a', type: 'disbursement', stage: 'confirmed', fields: { loan_no: 'L-1003', product: 'KIK', date: '2026-10-15', principal: KES('22000') } }];
    expect(defs.viewRows(def, 'loans', records, { day: '2026-10-31' }).read).toEqual([{ rule: 'kik_rate', version: 1 }]);
    expect(defs.viewRows(def, 'loans', records, { day: '2026-11-01' }).read).toEqual([{ rule: 'kik_rate', version: 2 }]);
  });

  it('merges lists of versions, each rule once, in key order', () => {
    expect(defs.mergeReads([{ rule: 'b', version: 1 }], undefined, [{ rule: 'a', version: 2 }, { rule: 'b', version: 1 }]))
      .toEqual([{ rule: 'a', version: 2 }, { rule: 'b', version: 1 }]);
  });
});
