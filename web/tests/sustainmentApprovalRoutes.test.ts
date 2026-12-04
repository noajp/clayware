import { describe, expect, it } from 'vitest';
import { approvalRoute, claimReadsRecords, definitionErrors, readDefinition } from '@/Function/sustainment/definition';
import { SUSTAINMENT_TRANSLATIONS } from '@/Function/i18n/sustainmentMessages';

// Steps chosen by a claim's content (ELE_GAP-023): a step of an approval may
// carry a condition, and a claim goes through only the steps whose
// condition holds for it (supabase/migrations/…_sustainment_approval_routes.sql).
const ledger = await import(new URL('../../supabase/functions/_shared/sustainment/sustainmentLedger.ts', import.meta.url).pathname);
const tools = await import(new URL('../../supabase/functions/_shared/sustainment/sustainmentTools.ts', import.meta.url).pathname);

// S002: who settles a deposit's client depends on whether the payer's name
// is a client's alias (accounting) or not (the owner); a shortfall beyond
// what is allowed is the owner's to accept. The names, thresholds and who
// decides are the company's.
const KNOWN = 'client.exists(c, c.payer_alias == payer_name)';
const RAW = {
  intent: '入金の取引先を確定し、差額を認める',
  types: [
    { key: 'client', label: '取引先', kind: 'party', fields: [{ key: 'name', type: 'text' }, { key: 'payer_alias', type: 'text' }] },
    { key: 'deposit', label: '入金', kind: 'fact', fields: [
      { key: 'payer_name', type: 'text' }, { key: 'amount', type: 'money', currency: 'JPY' }, { key: 'customer', type: 'ref', ref: 'client' },
    ] },
    { key: 'shortfall', label: '差額', kind: 'fact', fields: [
      { key: 'amount', type: 'money', currency: 'JPY' }, { key: 'allowed', type: 'money', currency: 'JPY' },
    ] },
  ],
  approvals: [
    { key: 'deposit_client', type: 'deposit', steps: [
      { label: '経理', role: 'member', when: KNOWN },
      { label: '代表', role: 'owner', when: `!${KNOWN}` },
    ] },
    { key: 'shortfall_accept', type: 'shortfall', steps: [
      { label: '経理', role: 'member', when: 'amount <= allowed' },
      { label: '代表', role: 'owner', when: 'amount > allowed' },
    ] },
  ],
};
const def = readDefinition(RAW);

const CLIENTS = [
  { id: 'c1', fields: { name: 'ソラマメ書房', payer_alias: 'ｿﾗﾏﾒｼﾖﾎﾞｳ' } },
  { id: 'c2', fields: { name: 'ナギサ出版', payer_alias: 'ﾅｷﾞｻｼｭｯﾊﾟﾝ' } },
  { id: 'c3', fields: { name: 'ミドリ工房', payer_alias: 'ﾐﾄﾞﾘｺｳﾎﾞｳ' } },
];
const lookup = {
  record: (id: string) => {
    const c = CLIENTS.find((x) => x.id === id);
    return c ? { type: 'client', ...c } : null;
  },
  records: (type: string) => (type === 'client' ? CLIENTS : []),
};
const ctx = { day: '2026-11-30', ...lookup };
const yen = (amount: string) => ({ amount, currency: 'JPY' });
const deposit = (payer: string) => ({ payer_name: payer, amount: yen('110000') });

describe('a step’s condition in the definition', () => {
  it('reads the condition as text and passes one that names fields, rules and types', () => {
    expect(def.approvals[0].steps[0]).toEqual({ label: '経理', role: 'member', when: KNOWN });
    expect(readDefinition({ approvals: [{ key: 'a', type: 't', steps: [{ role: 'member', when: 3 }, { role: 'member', when: '  ' }] }] }).approvals[0].steps)
      .toEqual([{ role: 'member' }, { role: 'member' }]);
    expect(definitionErrors(def)).toEqual([]);
  });

  it('refuses a condition it cannot read or that names what is not there, in words the page translates', () => {
    const gaps = definitionErrors(readDefinition({
      ...RAW,
      approvals: [{ key: 'bad', type: 'deposit', steps: [
        { role: 'member', when: 'amount >' },
        { role: 'owner', when: 'payer == "x" && client.nickname == "y"' },
        { role: 'owner', when: 'payer_name.shout()' },
      ] }],
    }));
    const messages = gaps.map((g) => g.message);
    expect(messages).toEqual([
      expect.stringMatching(/^The condition of step \{step\} of approval “\{approval\}” cannot be read at character \{at\}/),
      'The condition of step {step} of approval “{approval}” uses “{name}”, which is not a type, a field or a rule.',
      'The condition of step {step} of approval “{approval}” uses “{type}.{field}”, which is not a field of {type}.',
      'The condition of step {step} of approval “{approval}” calls “{fn}”, which is not a function rules can use.',
    ]);
    expect(gaps.map((g) => g.values?.step)).toEqual([1, 2, 2, 3]);
    for (const m of messages) expect(SUSTAINMENT_TRANSLATIONS.ja[m], m).toBeDefined();
  });

  it('takes a condition through the definition tools, refusing one that is not text', () => {
    const next = tools.applyDefinitionInput(def, { approvals: [{ key: 'a', type: 'shortfall', steps: [{ role: 'owner', when: 'amount > allowed' }] }] });
    expect(next.approvals[0].steps[0].when).toBe('amount > allowed');
    expect(() => tools.applyDefinitionInput(def, { approvals: [{ key: 'a', type: 'shortfall', steps: [{ role: 'owner', when: true }] }] })).toThrow(/when/);
  });

  it('reads the ledger when a condition reads other records', () => {
    expect(claimReadsRecords(def, 'shortfall')).toBe(false);
    const noRef = readDefinition({ ...RAW, types: RAW.types.map((t) => (t.key === 'deposit' ? { ...t, fields: t.fields.filter((f) => f.type !== 'ref') } : t)) });
    expect(claimReadsRecords(noRef, 'deposit')).toBe(true);
  });
});

describe('the steps a claim goes through', () => {
  it('S002 C3: a payer known by an alias is for accounting, an unknown one for the owner', () => {
    for (const payer of ['ｿﾗﾏﾒｼﾖﾎﾞｳ', 'ﾅｷﾞｻｼｭｯﾊﾟﾝ', 'ﾐﾄﾞﾘｺｳﾎﾞｳ']) {
      expect(approvalRoute(def, 'deposit', deposit(payer), ctx)?.steps, payer).toEqual([1]);
    }
    const d4 = approvalRoute(def, 'deposit', deposit('ｶﾜｾﾐｼﾞﾕｳｹﾝ'), ctx);
    expect(d4).toEqual({
      approval: 'deposit_client', steps: [2],
      conditions: [
        { step: 1, label: '経理', when: KNOWN, holds: false },
        { step: 2, label: '代表', when: `!${KNOWN}`, holds: true },
      ],
    });
  });

  it('S002 C5: only a shortfall beyond what is allowed goes to the owner', () => {
    expect(approvalRoute(def, 'shortfall', { amount: yen('660'), allowed: yen('880') }, ctx)?.steps).toEqual([1]);
    expect(approvalRoute(def, 'shortfall', { amount: yen('440'), allowed: yen('0') }, ctx)?.steps).toEqual([2]);
  });

  it('keeps a step whose condition cannot be worked out, and every step when none is left', () => {
    const unknown = approvalRoute(def, 'shortfall', { amount: yen('440') }, ctx);
    expect(unknown?.steps).toEqual([1, 2]);
    expect(unknown?.conditions.every((c) => c.holds === null && c.reason)).toBe(true);
    const none = readDefinition({ ...RAW, approvals: [{ key: 'x', type: 'shortfall', steps: [
      { role: 'member', when: 'amount > allowed' }, { role: 'owner', when: 'amount > allowed' }] }] });
    expect(approvalRoute(none, 'shortfall', { amount: yen('1'), allowed: yen('5') }, ctx)).toMatchObject({ steps: [1, 2], every: true });
  });

  it('always goes through a step without a condition, and has no route when no step has one', () => {
    const mixed = readDefinition({ ...RAW, approvals: [{ key: 'x', type: 'shortfall', steps: [
      { role: 'member' }, { role: 'owner', when: 'amount > allowed' }] }] });
    expect(approvalRoute(mixed, 'shortfall', { amount: yen('1'), allowed: yen('5') }, ctx)?.steps).toEqual([1]);
    const plain = readDefinition({ ...RAW, approvals: [{ key: 'x', type: 'shortfall', steps: [{ role: 'member' }, { role: 'owner' }] }] });
    expect(approvalRoute(plain, 'shortfall', { amount: yen('1'), allowed: yen('5') }, ctx)).toBeNull();
    expect(approvalRoute(def, 'client', { name: 'x' }, ctx)).toBeNull();
  });
});

describe('the ledger keeps the route on the claim', () => {
  const deposits = def.types.find((t: { key: string }) => t.key === 'deposit')!;

  it('works it out with the rules, as evidence and as the steps the kernel holds confirmations to', () => {
    const ruled = ledger.applyRules(def, deposits, deposit('ｶﾜｾﾐｼﾞﾕｳｹﾝ'), '2026-11-30', lookup);
    expect(ruled.route.steps).toEqual([2]);
    const extras = ledger.claimExtras(ruled, { file: { name: 'a.pdf' } });
    expect(extras.route).toEqual([2]);
    expect(extras.evidence).toEqual({ file: { name: 'a.pdf' }, route: ruled.route });
    expect(ledger.claimExtras({})).toEqual({});
  });

  it('works it out from the fields as the rules filled them', () => {
    const filled = readDefinition({ ...RAW, norms: [{ key: 'allowance', on: 'shortfall', derive: 'allowed', expr: 'amount * 0' }] });
    const type = filled.types.find((t) => t.key === 'shortfall')!;
    const ruled = ledger.applyRules(filled, type, { amount: yen('440') }, '2026-11-30');
    expect(ruled.fields.allowed).toEqual(yen('0'));
    expect(ruled.route.steps).toEqual([2]);
  });

  it('puts the route on each row an intake takes in', () => {
    const records: { route?: number[]; evidence?: Record<string, unknown>; [k: string]: unknown }[] = [
      { action: 'assert', source: 'intake', type_key: 'deposit', fields: deposit('ｿﾗﾏﾒｼﾖﾎﾞｳ'), intake_key: 'bank', row_key: 'r1' },
      { action: 'assert', source: 'intake', type_key: 'deposit', fields: deposit('ｶﾜｾﾐｼﾞﾕｳｹﾝ'), intake_key: 'bank', row_key: 'r2' },
    ];
    const out = ledger.ruleIntake(def, records, lookup, new Set());
    expect(out.refused).toEqual([]);
    expect(records.map((r) => r.route)).toEqual([[1], [2]]);
    expect((records[1].evidence?.route as { steps: number[] } | undefined)?.steps).toEqual([2]);
  });

  it('says which steps a claim goes through and why when a step refuses a confirmation', () => {
    const route = approvalRoute(def, 'deposit', deposit('ｶﾜｾﾐｼﾞﾕｳｹﾝ'), ctx);
    const text = ledger.routeText({ route });
    expect(text).toContain('この主張が通る段階は 2（確認の流れ「deposit_client」）');
    expect(text).toContain('段階 1（経理）：条件');
    expect(text).toContain('偽なので通らない');
    expect(text).toContain('段階 2（代表）：条件');
    expect(ledger.routeText(null)).toBe('');
    expect(ledger.routeText({ norms: {} })).toBe('');
  });
});
