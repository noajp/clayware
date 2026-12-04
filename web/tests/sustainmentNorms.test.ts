import { describe, expect, it } from 'vitest';

import { definitionErrors, evaluateNorms, readDefinition, rulesReadRecords } from '@/Function/sustainment/definition';

const ledger = await import(new URL('../../supabase/functions/_shared/sustainment/sustainmentLedger.ts', import.meta.url).pathname);

// Vessel S002 (a design office in Japan, invoices to receipts), C2: an
// invoice claimed with only its net amount gets its consumption tax, its
// withholding and the amount billed from the office's own rules. The rates,
// the threshold and the rounding are the office's, written here as values
// and expressions; the evaluator knows none of them.
const S002 = readDefinition({
  intent: 'Issue invoices and match deposits',
  types: [
    {
      key: 'client', kind: 'party', fields: [
        { key: 'name', type: 'text' },
        { key: 'withholding_target', type: 'boolean' },
      ],
    },
    {
      key: 'invoice', kind: 'commitment', fields: [
        { key: 'number', type: 'text' },
        { key: 'client', type: 'ref', ref: 'client' },
        { key: 'net', type: 'money', currency: 'JPY' },
        { key: 'tax', type: 'money', currency: 'JPY' },
        { key: 'withholding', type: 'money', currency: 'JPY' },
        { key: 'billed', type: 'money', currency: 'JPY' },
      ],
    },
  ],
  norms: [
    { key: 'consumption_tax_rate', value: { amount: '0.10' }, valid_from: '2019-10-01', version: 1 },
    { key: 'withholding_rate_low', value: { amount: '0.1021' }, valid_from: '2013-01-01', valid_to: '2037-12-31', version: 1 },
    { key: 'withholding_rate_high', value: { amount: '0.2042' }, valid_from: '2013-01-01', valid_to: '2037-12-31', version: 1 },
    { key: 'withholding_threshold', value: { amount: '1000000', currency: 'JPY' }, valid_from: '2013-01-01', version: 1 },
    // Listed before the rules whose fields it reads: the order comes from the fields.
    { key: 'billed_amount', on: 'invoice', derive: 'billed', expr: 'net + tax - withholding', valid_from: '2013-01-01', version: 1 },
    { key: 'tax_amount', on: 'invoice', derive: 'tax', expr: 'floor(net * consumption_tax_rate)', valid_from: '2019-10-01', version: 1 },
    {
      key: 'withholding_amount', on: 'invoice', derive: 'withholding', valid_from: '2013-01-01', version: 1,
      expr: 'client.withholding_target'
        + ' ? floor(min(net, withholding_threshold) * withholding_rate_low + max(net - withholding_threshold, 0) * withholding_rate_high)'
        + ' : 0',
    },
  ],
});

const CLIENTS: Record<string, { type: string; id: string; fields: Record<string, unknown> }> = {
  soramame: { type: 'client', id: 'soramame', fields: { name: '【架空】株式会社ソラマメ食堂', withholding_target: true } },
  nagisa: { type: 'client', id: 'nagisa', fields: { name: '【架空】株式会社ナギサ出版', withholding_target: true } },
  kawasemi: { type: 'client', id: 'kawasemi', fields: { name: '【架空】カワセミ住建株式会社', withholding_target: true } },
  kirishima: { type: 'client', id: 'kirishima', fields: { name: '【架空】霧島 ゆう', withholding_target: false } },
};
const ctx = { day: '2026-10-31', record: (id: string) => CLIENTS[id] ?? null };
const yen = (amount: string) => ({ amount, currency: 'JPY' });

// The table of scenario.md: net → tax, withholding, billed.
const INVOICES: [string, string, string, string, string, string][] = [
  ['I1', 'soramame', '300000', '30000', '30630', '299370'],
  ['I2', 'soramame', '145000', '14500', '14804', '144696'],
  ['I3', 'soramame', '80000', '8000', '8168', '79832'],
  ['I4', 'nagisa', '1200000', '120000', '142940', '1177060'],
  ['I5', 'kawasemi', '400000', '40000', '40840', '399160'],
  ['I6', 'kirishima', '50000', '5000', '0', '55000'],
];

describe('evaluateNorms on S002', () => {
  it('publishes: rules that fill fields pass the check', () => {
    expect(definitionErrors(S002)).toEqual([]);
  });

  it.each(INVOICES)('%s from its net amount alone matches the table to the yen', (_n, client, net, tax, withholding, billed) => {
    const ev = evaluateNorms(S002, 'invoice', { client, net: yen(net) }, ctx);
    expect(ev.fields).toMatchObject({ tax: yen(tax), withholding: yen(withholding), billed: yen(billed) });
    expect(ev.outcomes.map((o) => [o.rule, o.status])).toEqual([
      ['tax_amount', 'derived'], ['withholding_amount', 'derived'], ['billed_amount', 'derived'],
    ]);
  });

  it('reports a claimed amount the rule does not give, naming the rule, and keeps the claimed value', () => {
    const ev = evaluateNorms(S002, 'invoice', { client: 'soramame', net: yen('300000'), tax: yen('31000') }, ctx);
    expect(ev.fields.tax).toEqual(yen('31000'));
    expect(ev.outcomes.find((o) => o.rule === 'tax_amount')).toMatchObject({
      status: 'broken', field: 'tax', value: yen('30000'), given: yen('31000'), version: 1,
    });
    // The amount billed is worked out from the tax as claimed.
    expect(ev.fields.billed).toEqual(yen('300370'));
  });

  it('counts 30000 and 30000.00 as the same amount', () => {
    const ev = evaluateNorms(S002, 'invoice', { client: 'kirishima', net: yen('50000'), tax: yen('5000.00') }, ctx);
    expect(ev.outcomes.find((o) => o.rule === 'tax_amount')?.status).toBe('kept');
  });

  it('leaves a rule unevaluated, with the reason, when the record lacks what it reads', () => {
    const noClient = evaluateNorms(S002, 'invoice', { net: yen('300000') }, ctx);
    expect(noClient.outcomes.find((o) => o.rule === 'withholding_amount')).toMatchObject({ status: 'unevaluated' });
    expect(noClient.outcomes.find((o) => o.rule === 'withholding_amount')?.reason).toMatch(/client/);
    expect(noClient.fields.withholding).toBeUndefined();
    // The tax does not need the client.
    expect(noClient.fields.tax).toEqual(yen('30000'));
    const unknown = evaluateNorms(S002, 'invoice', { client: 'nobody', net: yen('300000') }, ctx);
    expect(unknown.outcomes.find((o) => o.rule === 'withholding_amount')?.reason).toMatch(/cannot be read/);
  });

  it('knows the rules on invoices read other records', () => {
    expect(rulesReadRecords(S002, 'invoice')).toBe(true);
    expect(rulesReadRecords(S002, 'client')).toBe(false);
  });
});

const rule = (norms: unknown[], fields: { key: string; type: string; currency?: string; unit?: string }[] = []) => readDefinition({
  intent: 'x',
  types: [{ key: 'item', kind: 'fact', fields: [
    { key: 'amount', type: 'money', currency: 'EUR' }, { key: 'other', type: 'money' }, { key: 'n', type: 'number' },
    { key: 'ok', type: 'boolean' }, ...fields,
  ] }],
  norms,
});

describe('evaluateNorms: versions', () => {
  const def = rule([
    { key: 'rate', value: { amount: '0.08' }, valid_to: '2019-09-30', version: 1 },
    { key: 'rate', value: { amount: '0.10' }, valid_from: '2019-10-01', version: 2 },
    { key: 'fee', on: 'item', derive: 'n', expr: 'n * 0 + rate', valid_to: '2020-12-31', version: 1 },
    { key: 'fee', on: 'item', derive: 'n', expr: 'n * 0 + rate * 2', valid_from: '2021-01-01', version: 2 },
  ]);

  it('uses the version in effect on the record’s day, for values and for rules', () => {
    const at = (day: string) => evaluateNorms(def, 'item', { n: '1' }, { day });
    // n is given, so the rule checks it.
    expect(at('2019-09-30').outcomes[0]).toMatchObject({ status: 'broken', version: 1, value: '0.08' });
    expect(at('2019-10-01').outcomes[0]).toMatchObject({ version: 1, value: '0.1' });
    expect(at('2021-01-01').outcomes[0]).toMatchObject({ version: 2, value: '0.2' });
  });

  it('applies no version on a day none covers', () => {
    const only = rule([{ key: 'positive', on: 'item', expr: 'n > 0', valid_from: '2026-01-01', version: 1 }]);
    expect(evaluateNorms(only, 'item', { n: '-1' }, { day: '2025-12-31' }).outcomes).toEqual([]);
    expect(evaluateNorms(only, 'item', { n: '-1' }, { day: '2026-01-01' }).outcomes[0].status).toBe('broken');
  });
});

describe('evaluateNorms: checks', () => {
  it('reports true as kept, false as broken (refusing when the rule says), anything else as unevaluated', () => {
    const def = rule([
      { key: 'positive', on: 'item', expr: 'amount > 0', version: 1 },
      { key: 'small', on: 'item', expr: 'amount < 100', refuse: true, version: 1 },
      { key: 'not_bool', on: 'item', expr: 'amount', version: 1 },
    ]);
    const ev = evaluateNorms(def, 'item', { amount: { amount: '150', currency: 'EUR' } }, { day: '2026-01-01' });
    expect(ev.outcomes.map((o) => [o.rule, o.status, o.refuse ?? false])).toEqual([
      ['positive', 'kept', false], ['small', 'broken', true], ['not_bool', 'unevaluated', false],
    ]);
  });

  it('never adds or compares amounts in different currencies', () => {
    const def = rule([{ key: 'same', on: 'item', expr: 'amount == other', version: 1 }]);
    const ev = evaluateNorms(def, 'item', { amount: { amount: '1', currency: 'EUR' }, other: { amount: '1', currency: 'USD' } }, { day: '2026-01-01' });
    expect(ev.outcomes[0]).toMatchObject({ status: 'unevaluated' });
    expect(ev.outcomes[0].reason).toMatch(/EUR and USD/);
  });

  it('lets a side of && or || that settles it win over one that cannot be worked out', () => {
    const def = rule([
      { key: 'or_rule', on: 'item', expr: 'n > 0 || ok', version: 1 },
      { key: 'and_rule', on: 'item', expr: 'ok && n > 0', version: 1 },
    ]);
    const ev = evaluateNorms(def, 'item', { n: '5' }, { day: '2026-01-01' });
    expect(ev.outcomes.map((o) => o.status)).toEqual(['kept', 'unevaluated']);
    const no = evaluateNorms(def, 'item', { n: '-5' }, { day: '2026-01-01' });
    expect(no.outcomes.map((o) => o.status)).toEqual(['unevaluated', 'broken']);
  });
});

describe('evaluateNorms: arithmetic', () => {
  const value = (expr: string, fields: Record<string, unknown> = {}) => {
    const def = rule([{ key: 'x', on: 'item', derive: 'n', expr, version: 1 }]);
    const o = evaluateNorms(def, 'item', fields, { day: '2026-01-01' }).outcomes[0];
    return o.status === 'derived' ? o.value : o.reason;
  };

  it('keeps decimals exact', () => {
    expect(value('0.1 + 0.2')).toBe('0.3');
    expect(value('145000 * 0.1021')).toBe('14804.5');
    expect(value('1 / 3')).toBe('0.33333333333333333333');
    expect(value('7 % 3')).toBe('1');
    expect(value('-7 % 3')).toBe('-1');
  });

  it('rounds only where the expression says, to the places given', () => {
    expect(value('floor(14804.5)')).toBe('14804');
    expect(value('floor(-1.5)')).toBe('-2');
    expect(value('ceil(1.01)')).toBe('2');
    expect(value('round(2.5)')).toBe('3');
    expect(value('round(-2.5)')).toBe('-3');
    expect(value('round(1.2345, 2)')).toBe('1.23');
    expect(value('floor(1999, -3)')).toBe('1000');
  });

  it('works out min, max, abs, sum, count and conditions', () => {
    expect(value('max(3, 1, 2) - min([4, 5])')).toBe('-1');
    expect(value('abs(-2.5)')).toBe('2.5');
    expect(value('sum([1, 2, 3.5]) + count([1, 2])')).toBe('8.5');
    expect(value('[1, 2, 3].filter(v, v > 1).map(v, v * 10)[1]')).toBe('30');
    expect(value('2 in [1, 2] ? 1 : 0')).toBe('1');
  });

  it('gives an amount the field’s currency only when the field fixes one', () => {
    const def = rule([
      { key: 'fixed', on: 'item', derive: 'amount', expr: '5', version: 1 },
      { key: 'loose', on: 'item', derive: 'other', expr: '5', version: 1 },
    ]);
    const ev = evaluateNorms(def, 'item', {}, { day: '2026-01-01' });
    expect(ev.fields.amount).toEqual({ amount: '5', currency: 'EUR' });
    expect(ev.outcomes[1]).toMatchObject({ status: 'unevaluated' });
  });

  it('does not let a plain number be added to an amount', () => {
    const def = rule([{ key: 'x', on: 'item', derive: 'amount', expr: 'other + 1', version: 1 }]);
    const ev = evaluateNorms(def, 'item', { other: { amount: '1', currency: 'EUR' } }, { day: '2026-01-01' });
    expect(ev.outcomes[0].status).toBe('unevaluated');
  });

  it('adds the sum of no amounts to an amount', () => {
    const def = rule([{ key: 'x', on: 'item', derive: 'amount', expr: 'sum(item.map(i, i.other)) + other', version: 1 }]);
    const ev = evaluateNorms(def, 'item', { other: { amount: '7', currency: 'EUR' } }, { day: '2026-01-01', records: () => [] });
    expect(ev.fields.amount).toEqual({ amount: '7', currency: 'EUR' });
  });

  it('orders a filling rule after the fields a rule it names reads', () => {
    const def = rule([
      { key: 'total', on: 'item', derive: 'n', expr: 'gross', version: 1 },
      { key: 'gross', on: 'item', expr: 'amount.amount + 1', version: 1 },
      { key: 'fill_amount', on: 'item', derive: 'amount', expr: '10', version: 1 },
    ]);
    expect(definitionErrors(def)).toEqual([]);
    const ev = evaluateNorms(def, 'item', {}, { day: '2026-01-01' });
    expect(ev.fields.n).toBe('11');
    expect(ev.outcomes.map((o) => o.rule)).toEqual(['fill_amount', 'total', 'gross']);
  });

  it('reads the records of a whole type when the ledger offers them', () => {
    const def = rule([{ key: 'x', on: 'item', derive: 'n', expr: "sum(item.map(i, i.n)) + count(item.filter(i, i.ok))", version: 1 }]);
    const records = () => [{ id: 'a', fields: { n: '2', ok: true } }, { id: 'b', fields: { n: '3', ok: false } }];
    expect(evaluateNorms(def, 'item', {}, { day: '2026-01-01', records }).fields.n).toBe('6');
    expect(evaluateNorms(def, 'item', {}, { day: '2026-01-01' }).outcomes[0].status).toBe('unevaluated');
  });
});

describe('definitionErrors: derive and refuse', () => {
  it('asks a filling rule for its type, an expression and a field of that type', () => {
    const msgs = (norms: unknown[]) => definitionErrors(rule(norms)).map((g) => g.message);
    expect(msgs([{ key: 'a', derive: 'n', expr: '1', version: 1 }])).toContain('Rule “{rule}” fills “{field}”, so it needs the type it is checked on (on) and an expression.');
    expect(msgs([{ key: 'a', on: 'item', derive: 'nope', expr: '1', version: 1 }])).toContain('Rule “{rule}” fills “{field}”, which is not a field of {type}.');
    expect(msgs([{ key: 'a', on: 'item', derive: 'n', expr: '1', version: 1 }, { key: 'b', on: 'item', derive: 'n', expr: '2', version: 1 }]))
      .toContain('Rules “{a}” and “{b}” both fill “{field}”.');
    expect(msgs([{ key: 'a', expr: 'true', refuse: true, version: 1 }])).toContain('Rule “{rule}” refuses claims, so it needs the type it is checked on (on).');
  });

  it('finds a circle through filled fields', () => {
    const errors = definitionErrors(rule([
      { key: 'a', on: 'item', derive: 'n', expr: 'amount.amount', version: 1 },
      { key: 'b', on: 'item', derive: 'amount', expr: 'n', version: 1 },
    ]));
    expect(errors.map((g) => g.message)).toContain('Rules {rules} refer to each other in a circle, so they never finish.');
  });

  it('keeps refuse only when it is a plain true', () => {
    expect(rule([{ key: 'a', on: 'item', expr: 'true', refuse: 'yes', version: 1 }]).norms[0].refuse).toBeUndefined();
    expect(rule([{ key: 'a', on: 'item', expr: 'true', refuse: true, version: 1 }]).norms[0].refuse).toBe(true);
  });
});

describe('the ledger applies the rules', () => {
  const invoice = S002.types.find((t) => t.key === 'invoice')!;
  const row = (over: Record<string, unknown>) => ({
    id: 'r', seq: 1, function_id: 'f', function_published_at: '2026-01-01', action: 'assert', type_key: 'client', kind: 'party',
    fields: {}, target_id: null, source: 'ai', intake_key: null, row_key: null, occurred_on: null, recorded_at: '2026-01-01',
    recorded_by: null, agent: null, note: null, ...over,
  });

  it('resolves a reference to the claim now standing in its line', () => {
    const rows = [
      row({ id: 'c1', seq: 1, fields: { withholding_target: false } }),
      row({ id: 'x', seq: 2, action: 'reverse', type_key: null, target_id: 'c1' }),
      row({ id: 'c2', seq: 3, fields: { withholding_target: true }, target_id: 'c1' }),
    ];
    const lookup = ledger.ledgerLookup(rows);
    expect(lookup.record('c1')).toMatchObject({ id: 'c2', fields: { withholding_target: true } });
    expect(lookup.records('client').map((r: { id: string }) => r.id)).toEqual(['c2']);
    const ruled = ledger.applyRules(S002, invoice, { client: 'c1', net: yen('300000') }, '2026-10-31', lookup);
    expect(ruled.fields.withholding).toEqual(yen('30630'));
    expect(ruled.norms.derived.map((d: { field: string }) => d.field)).toEqual(['tax', 'withholding', 'billed']);
    expect(ruled.refused).toEqual([]);
  });

  it('returns no evidence when no rule is on the type', () => {
    expect(ledger.applyRules(S002, S002.types[0], { name: 'x' }, '2026-10-31').norms).toBeUndefined();
  });

  it('says which rule a claim broke', () => {
    const ruled = ledger.applyRules(S002, invoice, { client: 'k', net: yen('50000'), tax: yen('5001') }, '2026-10-31', { record: () => CLIENTS.kirishima });
    expect(ruled.norms.broken).toEqual([{ rule: 'tax_amount', version: 1, field: 'tax', value: yen('5000'), given: yen('5001') }]);
    expect(ledger.brokenText(ruled.norms.broken[0])).toBe('「tax_amount」（tax_amount 版 1）：tax は規範では 5000 JPY、渡された値は 5001 JPY');
  });

  it('works filled fields out again on a correction', () => {
    const target = { fields: { net: yen('300000'), tax: yen('30000'), number: 'I1' }, evidence: { norms: { derived: [{ field: 'tax' }] } } };
    expect(ledger.correctedFields(target, { net: yen('400000') })).toEqual({ net: yen('400000'), number: 'I1' });
    expect(ledger.correctedFields(target, { tax: yen('1') })).toEqual({ net: yen('300000'), tax: yen('1'), number: 'I1' });
  });

  // A budget the whole type is held to, refusing a claim that passes it.
  const budget = rule([{ key: 'within', on: 'item', expr: 'sum(item.map(i, i.n)) + n <= 10', refuse: true, version: 1 }]);
  const item = budget.types[0];

  it('leaves the claim a correction restates out of what a whole-type rule counts', () => {
    const rows = [row({ id: 'a', type_key: 'item', fields: { n: '6' } }), row({ id: 'b', seq: 2, type_key: 'item', fields: { n: '3' } })];
    const lookup = ledger.ledgerLookup(rows);
    // Correcting b from 3 to 4: 6 + 4 is within 10, not 6 + 3 + 4.
    expect(ledger.applyRules(budget, item, { n: '4' }, '2026-01-01', ledger.lookupAround(lookup, { restates: 'b' })).refused).toEqual([]);
    expect(ledger.applyRules(budget, item, { n: '4' }, '2026-01-01', lookup).refused).toHaveLength(1);
  });

  it('counts an intake’s other new rows, and leaves rows the ledger already has alone', () => {
    const lookup = ledger.ledgerLookup([row({ id: 'a', type_key: 'item', fields: { n: '2' } })]);
    const records = () => [
      { action: 'assert', source: 'intake', type_key: 'item', fields: { n: '4' }, intake_key: 'csv', row_key: 'r1' },
      { action: 'assert', source: 'intake', type_key: 'item', fields: { n: '5' }, intake_key: 'csv', row_key: 'r2' },
    ];
    // 2 in the ledger + 4 + 5 passes 10, though each row alone would not.
    expect(ledger.ruleIntake(budget, records(), lookup, new Set()).refused).toHaveLength(2);
    // r1 is already in: it is skipped, so only r2 is checked (2 + 5).
    const again = records();
    const out = ledger.ruleIntake(budget, again, lookup, new Set(['csv\u0000r1']));
    expect(out.refused).toEqual([]);
    expect(out.norms.kept).toBe(1);
    expect(again[0]).not.toHaveProperty('evidence');
  });

  it('takes the day a claim happened, or today', () => {
    expect(ledger.recordDay('2026-10-31')).toBe('2026-10-31');
    expect(ledger.recordDay(null, new Date('2026-11-29T23:00:00Z'))).toBe('2026-11-29');
  });
});
