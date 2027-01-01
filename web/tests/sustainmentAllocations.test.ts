import { describe, expect, it } from 'vitest';
// Deno dependencies belong to the Edge runtime, not the web compiler graph.
const ledger = await import(new URL('../../supabase/functions/_shared/sustainment/sustainmentLedger.ts', import.meta.url).pathname);
const defs = await import(new URL('../../supabase/functions/_shared/sustainment/sustainmentDefinition.ts', import.meta.url).pathname);

// Allocations (ELE_GAP-040), on a charity's books shaped like S006's: a
// payroll row is split between two restricted funds by shares whose version
// follows the pay day, a purchase goes to the fund its supplier is charged
// to, and the treasurer can split a purchase over a fund's balance by hand.
// The funds, shares and suppliers are the company's; the vessel keeps the shape.
const FN = '6f1d2c3b-4a59-4e8f-9b7c-1d2e3f4a5b6c';
const GBP = (amount: string) => ({ amount, currency: 'GBP' });
const PAY_LINES = 'employee == "Kemi Ashdown" '
  + '? [{"fund": "FC", "budget_line": "Staff", "share": share_kemi_fc, "date": paid}, {"fund": "AL", "budget_line": "Salaries", "share": share_kemi_al, "date": paid}] '
  + ': [{"fund": "AL", "budget_line": "Salaries", "share": 1, "date": paid}]';
const raw = {
  intent: '寄付と助成のお金を使途の制限ごとに分けて持つ',
  sections: { things: ['資金'], facts: ['給与', '購入'] },
  types: [
    { key: 'payroll', kind: 'fact', fields: [
      { key: 'employee', type: 'text' }, { key: 'month', type: 'text' }, { key: 'paid', type: 'date' }, { key: 'gross', type: 'money', currency: 'GBP' },
    ] },
    { key: 'purchase', kind: 'fact', fields: [
      { key: 'purchase_no', type: 'text' }, { key: 'date', type: 'date' }, { key: 'supplier', type: 'text' }, { key: 'amount', type: 'money', currency: 'GBP' },
    ] },
    { key: 'line', kind: 'fact', fields: [
      { key: 'payroll', type: 'ref', ref: 'payroll' }, { key: 'purchase', type: 'ref', ref: 'purchase' },
      { key: 'date', type: 'date' }, { key: 'fund', type: 'text' }, { key: 'budget_line', type: 'text' }, { key: 'account', type: 'text' },
      { key: 'share', type: 'number' }, { key: 'amount', type: 'money', currency: 'GBP' },
    ] },
  ],
  norms: [
    { key: 'share_kemi_fc', value: { amount: '0.60' }, valid_from: '2026-10-01', valid_to: '2026-11-30', version: 1 },
    { key: 'share_kemi_fc', value: { amount: '0.70' }, valid_from: '2026-12-01', version: 2 },
    { key: 'share_kemi_al', value: { amount: '0.40' }, valid_from: '2026-10-01', valid_to: '2026-11-30', version: 1 },
    { key: 'share_kemi_al', value: { amount: '0.30' }, valid_from: '2026-12-01', version: 2 },
    // The lines' own rules: the account of a payroll line, and no line without a fund.
    { key: 'line_account', on: 'line', derive: 'account', version: 1, expr: 'budget_line == "Staff" || budget_line == "Salaries" ? "5000" : "5100"' },
    { key: 'line_fund', on: 'line', refuse: true, version: 1, expr: 'fund != "?"' },
  ],
  intakes: [
    { key: 'payroll_csv', type: 'payroll', columns: { employee: 'Employee', month: 'Pay month', paid: 'Pay date', gross: 'Gross cost' }, row_key: ['employee', 'month'], occurred: 'paid', currency: 'GBP' },
  ],
  allocations: [
    { key: 'pay_split', label: '給与の按分', from: 'payroll', amount: 'gross', to: 'line', into: 'amount', share: 'share', ref: 'payroll', lines: PAY_LINES },
    { key: 'purchase_split', label: '購入の区分', from: 'purchase', amount: 'amount', to: 'line', into: 'amount', share: 'share', ref: 'purchase',
      lines: '[{"fund": supplier == "Oakhurst Catering Equipment" ? "KIT" : supplier == "Ryburn Wholesale Foods" ? "FC" : "?", "budget_line": "Food", "share": 1, "date": date}]' },
  ],
};
const def = defs.readDefinition(raw);

type Row = Record<string, unknown>;
let seq = 0;
const id = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;
/** A record as the kernel appends it. */
function row(rec: Row, recorded = '2026-12-31T09:00:00Z'): Row {
  return {
    id: id(), seq, function_id: FN, function_published_at: '2026-10-01T00:00:00Z', action: rec.action, type_key: rec.type_key ?? null, kind: null,
    fields: rec.fields ?? null, target_id: rec.target_id ?? null, source: rec.source ?? 'ai', intake_key: rec.intake_key ?? null, row_key: rec.row_key ?? null,
    occurred_on: rec.occurred_on ?? null, recorded_at: recorded, recorded_by: null, agent: 'Claude', note: rec.note ?? null,
    evidence: rec.evidence ?? null, step: rec.action === 'confirm' ? 1 : null, final: rec.action === 'confirm' ? true : null,
  };
}
const confirm = (target: Row) => row({ action: 'confirm', target_id: target.id });

const PAYROLL = [
  { Employee: 'Kemi Ashdown', 'Pay month': '2026-10', 'Pay date': '2026-10-28', 'Gross cost': '2412.37' },
  { Employee: 'Ruth Penhallow', 'Pay month': '2026-10', 'Pay date': '2026-10-28', 'Gross cost': '1830.00' },
  { Employee: 'Kemi Ashdown', 'Pay month': '2026-12', 'Pay date': '2026-12-23', 'Gross cost': '2412.37' },
];

/** The payroll taken in as the intake tool takes it, with nothing asserted by the Agent. */
function payrollLedger() {
  const read = ledger.intakeRecords(def, 'payroll_csv', PAYROLL, {});
  expect(read.errors).toEqual([]);
  const ruled = ledger.ruleIntake(def, read.records, ledger.ledgerLookup([], def), new Set());
  expect(ruled.refused).toEqual([]);
  return read.records.map((r: Row) => row(r));
}

const linesOf = (rows: Row[]) => ledger.ledgerLookup(rows, def).records('line');
const amounts = (lines: { fields: Row }[]) => lines.map((l) => [l.fields.fund, (l.fields.amount as { amount: string }).amount]);

describe('allocations in the definition', () => {
  it('reads an allocation and accepts it', () => {
    expect(def.allocations[0]).toEqual({ key: 'pay_split', label: '給与の按分', from: 'payroll', amount: 'gross', to: 'line', into: 'amount', share: 'share', ref: 'payroll', lines: PAY_LINES });
    expect(defs.definitionErrors(def)).toEqual([]);
  });

  it('refuses an allocation that does not fit the types it names', () => {
    const bad = defs.readDefinition({ ...raw, allocations: [
      { key: 'a', from: 'payroll', amount: 'employee', to: 'line', into: 'date', share: 'fund', ref: 'purchase', lines: '[{"cost_centre": "X"}]' },
      { key: 'a', from: 'line', amount: 'amount', to: 'payroll', into: 'gross', lines: '[' },
      { key: 'b', from: 'nothing', amount: 'x', to: 'line', into: 'amount', lines: '' },
    ] });
    const messages = defs.definitionErrors(bad).map((g: { message: string }) => g.message);
    expect(messages).toEqual(expect.arrayContaining([
      'Two allocations are named “{allocation}”.',
      'Allocation “{allocation}” splits “{field}”, which is not a money or quantity field of {type}.',
      'Allocation “{allocation}” puts each part into “{field}”, which is not a money or quantity field of {type}.',
      'Allocation “{allocation}” reads each line’s part of the whole from “{field}”, which is not a number field of {type}.',
      'Allocation “{allocation}” points each line at the record through “{field}”, which is not a reference of {type} to {from}.',
      'The lines of allocation “{allocation}” give “{field}”, which is not a field of {type}.',
      'Allocation “{allocation}” splits {type}, whose records are lines of allocation “{other}”.',
      'Allocation “{allocation}” splits “{type}”, which is not a type.',
      'Allocation “{allocation}” needs the expression that gives its lines.',
    ]));
    expect(messages.some((m: string) => m.startsWith('The lines of allocation “{allocation}” cannot be read'))).toBe(true);
  });
});

describe('splitting a record as it comes in', () => {
  it('splits each payroll row by the shares of its pay day, the last line taking what is left', () => {
    const rows = payrollLedger();
    const kemiOct = rows[0].evidence as { allocations: { key: string; rules: unknown; lines: { fields: Row }[] }[] };
    expect(kemiOct.allocations[0].key).toBe('pay_split');
    // The versions of the shares it read, so each line can be traced to them.
    expect(kemiOct.allocations[0].rules).toEqual(expect.arrayContaining([{ rule: 'share_kemi_fc', version: 1 }, { rule: 'share_kemi_al', version: 1 }]));
    expect(amounts(kemiOct.allocations[0].lines)).toEqual([['FC', '1447.42'], ['AL', '964.95']]);
    const kemiDec = rows[2].evidence as typeof kemiOct;
    expect(kemiDec.allocations[0].rules).toEqual(expect.arrayContaining([{ rule: 'share_kemi_fc', version: 2 }]));
    expect(amounts(kemiDec.allocations[0].lines)).toEqual([['FC', '1688.66'], ['AL', '723.71']]);
    // The lines' own rules filled what they fill.
    expect(kemiOct.allocations[0].lines[0].fields.account).toBe('5000');
  });

  it('reads the lines as records of their type, pointing at the record, in its stage', () => {
    const rows = payrollLedger();
    const lines = linesOf(rows);
    expect(lines).toHaveLength(5);
    expect(lines.map((l: { id: string }) => l.id)).toContain(`${rows[0].id}:pay_split:1`);
    expect(lines[0].fields.payroll).toBe(rows[0].id);
    expect(lines.every((l: { stage: string }) => l.stage === 'claim')).toBe(true);
    // Confirming the payroll row confirms its lines; reversing it takes them away.
    const confirmed = linesOf([...rows, confirm(rows[0])]);
    expect(confirmed.filter((l: { stage: string }) => l.stage === 'confirmed').map((l: { id: string }) => l.id)).toEqual([`${rows[0].id}:pay_split:1`, `${rows[0].id}:pay_split:2`]);
    const reversed = linesOf([...rows, row({ action: 'reverse', target_id: rows[0].id })]);
    expect(reversed).toHaveLength(3);
  });

  it('counts the lines in totals and in rules over their type', () => {
    const rows = payrollLedger();
    const p = ledger.projectionOf(def, rows, { totals: { type: 'line', sum: 'amount', by: ['fund'] } });
    const byFund = Object.fromEntries(p.totals.groups.map((g: { by: Row; sum: { amount: string }[] }) => [g.by.fund, g.sum[0].amount]));
    expect(byFund).toEqual({ FC: '3136.08', AL: '3518.66' });
    expect(ledger.reevaluate(def, rows).exceptions).toEqual([]);
  });

  it('refuses a split whose shares do not add up to 1, and a line breaking a refusing rule', () => {
    const broken = defs.readDefinition({ ...raw, norms: raw.norms.map((n) => (n.key === 'share_kemi_al' && n.version === 1 ? { ...n, value: { amount: '0.30' } } : n)) });
    const read = ledger.intakeRecords(broken, 'payroll_csv', PAYROLL.slice(0, 1), {});
    const ruled = ledger.ruleIntake(broken, read.records, ledger.ledgerLookup([], broken), new Set());
    expect(ruled.refused).toEqual(['取り込んだ 1 件目：配分「給与の按分」で分けられません：The shares add up to 0.9, not 1.']);
    const type = def.types.find((t: { key: string }) => t.key === 'purchase');
    const out = ledger.allocateClaim(def, type, { purchase_no: 'P13', date: '2026-12-20', supplier: 'Unknown Ltd', amount: GBP('40.00') }, '2026-12-20', ledger.ledgerLookup([], def));
    expect(out.problems).toEqual(['配分「購入の区分」の 1 行目：「line_fund」（line_fund 版 1）を満たしません']);
  });
});

describe('changing how a record is split', () => {
  const type = () => def.types.find((t: { key: string }) => t.key === 'purchase');
  function p11() {
    const fields = { purchase_no: 'P11', date: '2026-12-09', supplier: 'Oakhurst Catering Equipment', amount: GBP('3180.00') };
    const split = ledger.allocateClaim(def, type(), fields, '2026-12-09', ledger.ledgerLookup([], def));
    expect(split.problems).toEqual([]);
    return row({ action: 'assert', type_key: 'purchase', fields, occurred_on: '2026-12-09', evidence: { allocations: split.allocations } });
  }

  it('takes a split given by hand as a correction of the record, which keeps its history', () => {
    const original = p11();
    const given = { purchase_split: [
      { fund: 'KIT', budget_line: '-', amount: GBP('2862.50'), date: '2026-12-09' },
      { fund: 'GEN', budget_line: '-', amount: GBP('317.50'), date: '2026-12-09' },
    ] };
    const split = ledger.allocateClaim(def, type(), original.fields, '2026-12-09', ledger.ledgerLookup([original], def), given);
    expect(split.problems).toEqual([]);
    expect(split.allocations[0].given).toBe(true);
    const reversal = row({ action: 'reverse', target_id: original.id, evidence: { corrects: true } });
    const corrected = row({ action: 'assert', type_key: 'purchase', fields: original.fields, target_id: original.id, occurred_on: '2026-12-09', evidence: { allocations: split.allocations } });
    const rows = [original, reversal, corrected];
    expect(amounts(linesOf(rows))).toEqual([['KIT', '2862.50'], ['GEN', '317.50']]);
    // The split goes through the record's approval: its lines are confirmed with the correction.
    expect(linesOf([...rows, confirm(corrected)]).every((l: { stage: string }) => l.stage === 'confirmed')).toBe(true);
    // The record's history has the split and the correction; a line's history is the record's.
    expect(ledger.historyOf(rows, corrected.id).map((r: Row) => r.id)).toEqual([original.id, reversal.id, corrected.id]);
    expect(ledger.splitOf(`${corrected.id}:purchase_split:2`)).toEqual({ id: corrected.id, allocation: 'purchase_split', line: 2 });
    // The same place in the same allocation is the same line across the correction.
    const again = ledger.reevaluate(def, rows);
    expect(again.records.filter((r: { type: string }) => r.type === 'line').map((r: { line: string }) => r.line)).toEqual([`${original.id}:purchase_split:1`, `${original.id}:purchase_split:2`]);
  });

  it('moves part of a record to another fund on a later day, leaving its first line as it was', () => {
    const fields = { purchase_no: 'P09', date: '2026-12-02', supplier: 'Ryburn Wholesale Foods', amount: GBP('213.40') };
    const lines = [
      { fund: 'FC', budget_line: 'Food', amount: GBP('213.40'), date: '2026-12-02' },
      { fund: 'FC', budget_line: 'Food', amount: GBP('-213.40'), date: '2027-01-20' },
      { fund: 'GEN', budget_line: '5600', amount: GBP('213.40'), date: '2027-01-20' },
    ];
    const split = ledger.allocateClaim(def, type(), fields, '2026-12-02', ledger.ledgerLookup([], def), { purchase_split: lines });
    expect(split.problems).toEqual([]);
    const rows = [row({ action: 'assert', type_key: 'purchase', fields, occurred_on: '2026-12-02', evidence: { allocations: split.allocations } })];
    const p = ledger.projectionOf(def, rows, { totals: { type: 'line', sum: 'amount', by: ['fund', 'date'] } });
    expect(p.totals.groups.map((g: { by: Row; sum: { amount: string }[] }) => [g.by.fund, g.by.date, g.sum[0].amount])).toEqual([
      ['FC', '2026-12-02', '213.4'], ['FC', '2027-01-20', '-213.4'], ['GEN', '2027-01-20', '213.4'],
    ]);
  });

  it('refuses lines that do not add up to the record, and does not read such lines written past the tools', () => {
    const original = p11();
    const short = ledger.allocateClaim(def, type(), original.fields, '2026-12-09', ledger.ledgerLookup([], def), { purchase_split: [
      { fund: 'KIT', amount: GBP('2862.50') }, { fund: 'GEN', amount: GBP('300.00') },
    ] });
    expect(short.problems).toEqual(['配分「購入の区分」で分けられません：The lines add up to 3162.5, not the whole 3180.']);
    const forged = row({ action: 'assert', type_key: 'purchase', fields: original.fields, evidence: { allocations: [
      { key: 'purchase_split', to: 'line', ref: 'purchase', rules: [], lines: [{ fields: { fund: 'KIT', amount: GBP('99.00') } }] },
    ] } });
    expect(linesOf([forged])).toEqual([]);
  });

  it('keeps a split given by hand when the source sends the row again, changed', () => {
    const restating = defs.readDefinition({ ...raw, intakes: [{ ...raw.intakes[0], on_change: 'restate' }] });
    const read = ledger.intakeRecords(restating, 'payroll_csv', PAYROLL.slice(1, 2), {});
    ledger.ruleIntake(restating, read.records, ledger.ledgerLookup([], restating), new Set());
    const original = row(read.records[0]);
    // The treasurer splits Ruth's pay between two funds by hand.
    const payroll = restating.types.find((t: { key: string }) => t.key === 'payroll');
    const byHand = ledger.allocateClaim(restating, payroll, original.fields, '2026-10-28', ledger.ledgerLookup([original], restating), { pay_split: [
      { fund: 'AL', budget_line: 'Salaries', share: '0.5', date: '2026-10-28' }, { fund: 'GEN', budget_line: 'Salaries', share: '0.5', date: '2026-10-28' },
    ] });
    expect(byHand.problems).toEqual([]);
    const reversal = row({ action: 'reverse', target_id: original.id, evidence: { corrects: true } });
    const corrected = row({ action: 'assert', type_key: 'payroll', fields: original.fields, target_id: original.id, occurred_on: '2026-10-28', evidence: { allocations: byHand.allocations } });
    const rows = [original, reversal, corrected];
    expect(amounts(linesOf(rows))).toEqual([['AL', '915.00'], ['GEN', '915.00']]);
    // The payroll company sends the row again with another gross: split the same way, by the same shares.
    const again = ledger.intakeRecords(restating, 'payroll_csv', [{ ...PAYROLL[1], 'Gross cost': '1900.00' }], {});
    const changes = ledger.intakeChanges(restating, 'payroll_csv', again.records, rows);
    const ruled = ledger.ruleIntake(restating, changes.records, ledger.ledgerLookup(rows, restating), new Set());
    expect(ruled.refused).toEqual([]);
    const restated = changes.records.find((r: Row) => r.action === 'assert') as Row;
    const kept = (restated.evidence as { allocations: { given: boolean; lines: { fields: Row }[] }[] }).allocations[0];
    expect(kept.given).toBe(true);
    expect(amounts(kept.lines)).toEqual([['AL', '950.00'], ['GEN', '950.00']]);
  });

  it('rounds the parts to the places the allocation gives, whatever the whole is written with', () => {
    const pence = defs.readDefinition({ ...raw, allocations: raw.allocations.map((a) => ({ ...a, places: 2 })) });
    const payroll = pence.types.find((t: { key: string }) => t.key === 'payroll');
    const out = ledger.allocateClaim(pence, payroll, { employee: 'Kemi Ashdown', month: '2026-10', paid: '2026-10-28', gross: GBP('1000.1') }, '2026-10-28');
    expect(amounts(out.allocations[0].lines)).toEqual([['FC', '600.06'], ['AL', '400.04']]);
    expect(defs.definitionErrors(defs.readDefinition({ ...raw, allocations: [{ ...raw.allocations[0], places: 1.5 }] })).map((g: { message: string }) => g.message))
      .toContain('Allocation “{allocation}” rounds to {places} places; use a whole number from 0 to 12.');
  });

  it('reads a reference to a line of a corrected record as the same line of the correction', () => {
    const original = p11();
    const reversal = row({ action: 'reverse', target_id: original.id, evidence: { corrects: true } });
    const corrected = row({ action: 'assert', type_key: 'purchase', fields: original.fields, target_id: original.id, occurred_on: '2026-12-09', evidence: original.evidence });
    const found = ledger.ledgerLookup([original, reversal, corrected], def).record(`${original.id}:purchase_split:1`);
    expect(found?.id).toBe(`${corrected.id}:purchase_split:1`);
    expect(ledger.ledgerLookup([original, reversal], def).record(`${original.id}:purchase_split:1`)).toBeNull();
  });

  it('refuses a closing that freezes the lines without the record they are part of', () => {
    const messages = defs.definitionErrors(defs.readDefinition({ ...raw, closings: [{ key: 'quarter', types: ['line', 'payroll'], role: 'member' }] }))
      .map((g: { message: string }) => g.message);
    expect(messages).toEqual(['Closing “{closing}” freezes {type}, the lines of allocation “{allocation}”; freeze {from} too, which they are part of.']);
  });

  it('reads lines given in a call as the lines’ type takes them, and refuses the reference', () => {
    expect(() => ledger.givenLines(def, type(), { purchase_split: [{ fund: 'KIT', purchase: 'x' }] })).toThrow('「purchase」は元の記録を指す項目で、台帳が埋めます');
    expect(() => ledger.givenLines(def, type(), { pay_split: [{ fund: 'KIT' }] })).toThrow('配分「pay_split」は型「purchase」の配分ではありません');
    expect(ledger.givenLines(def, type(), { purchase_split: [{ fund: 'KIT', amount: { amount: '1', currency: 'GBP' } }] }))
      .toEqual({ purchase_split: [{ fund: 'KIT', amount: GBP('1') }] });
  });
});
