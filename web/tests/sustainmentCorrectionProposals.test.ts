import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { approvalRoute, claimReadsRecords, definitionErrors, readDefinition } from '@/Function/sustainment/definition';
import { claimViews, historyOf, type LedgerRow } from '@/Function/sustainment/ledger';
import { awaitsJudgment, refusalKey } from '@/ActivitySpace/sustainment/FunctionRecords';
import { SUSTAINMENT_TRANSLATIONS } from '@/Function/i18n/sustainmentMessages';

// A confirmed record is corrected by a proposal (ELE_GAP-044,
// supabase/migrations/…_sustainment_correction_proposals.sql): until the
// proposal is confirmed the confirmed record stays what the ledger says, and
// a step's condition reads whether the claim is such a correction.
const ledger = await import(new URL('../../supabase/functions/_shared/sustainment/sustainmentLedger.ts', import.meta.url).pathname);

const FN = '6f1d2c3b-4a59-4e68-8d7c-1b2a3f4e5d6c';
const S1104 = '0b7a6c5d-4e3f-4a2b-9c1d-0e9f8a7b6c51';
const PROPOSAL = '0b7a6c5d-4e3f-4a2b-9c1d-0e9f8a7b6c52';
const OWNER = '9a1c2e44-0d4b-4f53-9f7e-3b1c6a2d8e10';

// S007: a receivable in USD converted at the bank's rate of its day. The Agent
// confirms a conversion that keeps the rules; a correction of a confirmed
// one is the accountant's. The names and who decides are the company's.
const RAW = {
  intent: '外貨の売掛を、その日の銀行のレートで SGD に換算する',
  types: [
    { key: 'customer', kind: 'party', fields: [{ key: 'name', type: 'text' }] },
    { key: 'conversion', kind: 'fact', fields: [
      { key: 'invoice', type: 'text' }, { key: 'customer', type: 'ref', ref: 'customer' },
      { key: 'rate', type: 'number' }, { key: 'sgd', type: 'money', currency: 'SGD' },
    ] },
  ],
  approvals: [
    { key: 'conversion_confirm', type: 'conversion', steps: [
      { label: 'Agent', role: 'member', ai: true, when: '!corrects' },
      { label: '会計担当', role: 'owner', when: 'corrects' },
    ] },
  ],
};
const def = readDefinition(RAW);
const ctx = { day: '2026-11-13' };
const before = { invoice: 'S-1104', rate: '1.3010', sgd: { amount: '16061.72', currency: 'SGD' } };
const after = { invoice: 'S-1104', rate: '1.3100', sgd: { amount: '16172.83', currency: 'SGD' } };
const messages = (raw: unknown) => definitionErrors(readDefinition(raw)).map((g) => g.message);

describe('a step’s condition reads whether the claim corrects a confirmed record', () => {
  it('passes corrects and was in a step’s condition, and nowhere else', () => {
    expect(messages(RAW).filter((m) => /condition|corrects|was/.test(m))).toEqual([]);
    expect(messages({ ...RAW, approvals: [{ ...RAW.approvals[0], steps: [{ role: 'owner', when: 'corrects && was.rate != rate' }] }] })
      .filter((m) => /condition/.test(m))).toEqual([]);
    expect(messages({ ...RAW, approvals: [{ ...RAW.approvals[0], steps: [{ role: 'owner', when: 'was.fee > 0' }] }] }))
      .toContain('The condition of step {step} of approval “{approval}” uses “{type}.{field}”, which is not a field of {type}.');
    // A rule does not read them: they are a claim's place in its approval.
    expect(messages({ ...RAW, norms: [{ key: 'fixed', on: 'conversion', version: 1, from: '2026-01-01', expr: '!corrects' }] }))
      .toContain('Rule “{rule}” uses “{name}”, which is not a type, a field or a rule.');
    // A field of the same name would be read two ways.
    const shadow = {
      ...RAW,
      types: [RAW.types[0], { ...RAW.types[1], fields: [...RAW.types[1].fields, { key: 'was', type: 'text' }] }],
    };
    expect(messages(shadow)).not.toContain('The condition of step {step} of approval “{approval}” reads “{name}” as what the claim corrects, and {type} has a field of that name; rename the field.');
    expect(messages({ ...shadow, approvals: [{ ...RAW.approvals[0], steps: [{ role: 'owner', when: 'corrects && was.rate != rate' }] }] }))
      .toContain('The condition of step {step} of approval “{approval}” reads “{name}” as what the claim corrects, and {type} has a field of that name; rename the field.');
  });

  it('S007 C3: sends a new conversion to the Agent and a correction of a confirmed one to the accountant', () => {
    expect(approvalRoute(def, 'conversion', before, ctx)).toMatchObject({ steps: [1] });
    expect(approvalRoute(def, 'conversion', after, ctx, before)).toMatchObject({
      steps: [2], conditions: [{ step: 1, holds: false }, { step: 2, holds: true }],
    });
    const changed = readDefinition({ ...RAW, approvals: [{ ...RAW.approvals[0], steps: [
      { role: 'member', ai: true, when: '!(corrects && was.rate != rate)' },
      { role: 'owner', when: 'corrects && was.rate != rate' },
    ] }] });
    expect(approvalRoute(changed, 'conversion', after, ctx, before)).toMatchObject({ steps: [2] });
    expect(approvalRoute(changed, 'conversion', after, ctx, after)).toMatchObject({ steps: [1] });
    // A claim that corrects nothing has no `was`; `corrects &&` settles it first.
    expect(approvalRoute(changed, 'conversion', after, ctx)).toMatchObject({ steps: [1] });
  });

  it('reads the ledger when a condition follows a reference of the record it corrects', () => {
    const viaWas = readDefinition({ ...RAW, approvals: [{ ...RAW.approvals[0], steps: [{ role: 'owner', when: 'corrects && was.customer.name != ""' }] }] });
    expect(claimReadsRecords(viaWas, 'conversion')).toBe(true);
    // Without a reference, `was` reads only the record it corrects, which the claim brings.
    const plain = { ...RAW, types: [RAW.types[0], { ...RAW.types[1], fields: RAW.types[1].fields.filter((f) => f.type !== 'ref') }] };
    expect(claimReadsRecords(readDefinition({ ...plain, approvals: [{ ...RAW.approvals[0], steps: [{ role: 'owner', when: 'corrects && was.rate != rate' }] }] }), 'conversion')).toBe(false);
  });
});

const row = (over: Partial<LedgerRow>): LedgerRow => ({
  id: S1104, seq: 1, function_id: FN, function_published_at: '2026-11-01T00:00:00Z',
  action: 'assert', type_key: 'conversion', kind: 'fact', fields: before,
  target_id: null, source: 'ai', intake_key: null, row_key: null, occurred_on: '2026-11-13',
  recorded_at: '2026-11-13T00:00:00Z', recorded_by: OWNER, agent: 'Agent', note: null, evidence: null,
  ...over,
});
const act = (id: string, seq: number, action: 'confirm' | 'reverse', target: string, over: Partial<LedgerRow> = {}) => row({
  id, seq, action, type_key: null, kind: null, fields: null, target_id: target, ...over,
});
const original = row({});
const confirmed = act('c1', 2, 'confirm', S1104, { step: 1, final: true });
const proposal = row({ id: PROPOSAL, seq: 3, fields: after, target_id: S1104, evidence: { proposes: true, route: { approval: 'conversion_confirm', steps: [2], conditions: [] } }, route: [2] });
const views = (rows: LedgerRow[]) => {
  const web = claimViews(rows);
  expect(web).toEqual(ledger.claimViews(rows));
  return new Map(web.map((v) => [v.id, v]));
};

describe('a proposal read back', () => {
  it('S007 C3: leaves the confirmed record current while the proposal waits', () => {
    const v = views([original, confirmed, proposal]);
    expect(v.get(S1104)).toMatchObject({ stage: 'confirmed', current: true, proposes: null, restatedBy: [PROPOSAL] });
    expect(v.get(PROPOSAL)).toMatchObject({ stage: 'claim', current: false, proposes: S1104 });
    expect(awaitsJudgment(v.get(PROPOSAL)!)).toBe(true);
    const lookup = ledger.ledgerLookup([original, confirmed, proposal]);
    expect(lookup.record(S1104)).toMatchObject({ id: S1104, fields: before, stage: 'confirmed' });
    expect(lookup.records('conversion').map((r: { id: string }) => r.id)).toEqual([S1104]);
  });

  it('leaves the confirmed record as it is when the proposal is rejected', () => {
    const rejected = act('x1', 4, 'reverse', PROPOSAL, { source: 'person', note: '銀行の訂正は翌月分', evidence: { rejection: { approval: 'conversion_confirm', step: 2, at: 1, of: 1 } } });
    const v = views([original, confirmed, proposal, rejected]);
    expect(v.get(S1104)).toMatchObject({ stage: 'confirmed', current: true });
    expect(v.get(PROPOSAL)).toMatchObject({ stage: 'reversed', current: false, proposes: null });
    expect(awaitsJudgment(v.get(PROPOSAL)!)).toBe(false);
  });

  it('S007 C3: confirming the proposal reverses the original, and the history lists every step', () => {
    const accepted = act('c2', 4, 'confirm', PROPOSAL, { source: 'person', step: 2, final: true });
    const reversal = act('x2', 5, 'reverse', S1104, { source: 'person', evidence: { corrects: true, accepts: PROPOSAL } });
    const rows = [original, confirmed, proposal, accepted, reversal];
    const v = views(rows);
    expect(v.get(S1104)).toMatchObject({ stage: 'reversed', current: false });
    expect(v.get(PROPOSAL)).toMatchObject({ stage: 'confirmed', current: true, proposes: null });
    expect(ledger.ledgerLookup(rows).record(S1104)).toMatchObject({ id: PROPOSAL, fields: after });
    // 版 1 での確定・提案・会計担当の確定・打ち消し（版 2 の記録が今の記録）
    expect(historyOf(rows, S1104).map((r) => r.id)).toEqual([S1104, 'c1', PROPOSAL, 'c2', 'x2']);
    expect(historyOf(rows, PROPOSAL)).toEqual(historyOf(rows, S1104));
  });

  it('a second proposal left waiting when another one is confirmed no longer waits on anyone', () => {
    const other = row({ id: 'p2', seq: 4, fields: { ...after, rate: '1.3200' }, target_id: S1104, evidence: { proposes: true } });
    const accepted = act('c2', 5, 'confirm', PROPOSAL, { source: 'person', step: 2, final: true });
    const reversal = act('x2', 6, 'reverse', S1104, { source: 'person', evidence: { corrects: true, accepts: PROPOSAL } });
    const v = views([original, confirmed, proposal, other, accepted, reversal]);
    expect(v.get(PROPOSAL)).toMatchObject({ current: true });
    expect(v.get('p2')).toMatchObject({ stage: 'claim', current: false, proposes: null });
    expect(awaitsJudgment(v.get('p2')!)).toBe(false);
  });

  it('a correction of a record not yet confirmed is as before: reversed and restated at once', () => {
    const reversal = act('x1', 2, 'reverse', S1104, { evidence: { corrects: true } });
    const fresh = row({ id: 'n1', seq: 3, fields: after, target_id: S1104 });
    const v = views([original, reversal, fresh]);
    expect(v.get(S1104)).toMatchObject({ stage: 'reversed', current: false });
    expect(v.get('n1')).toMatchObject({ stage: 'claim', current: true, proposes: null });
  });
});

/** A ledger behind the tools: the rows it holds and the appends it was sent. */
function fakeDb(rows: LedgerRow[]) {
  const calls: Record<string, unknown>[][] = [];
  const from = (table: string) => {
    const filters: [string, unknown][] = [];
    let range: [number, number] | null = null;
    const out = () => {
      const src: Record<string, unknown>[] = table === 'sustainment_records' ? rows as unknown as Record<string, unknown>[]
        : table === 'sustainment_functions' ? [{ id: FN, status: 'published', activity_space_id: 'space', definition: RAW }]
        : [];
      const hit = src.filter((r) => filters.every(([k, v]) => r[k] === v));
      return range ? hit.slice(range[0], range[1] + 1) : hit;
    };
    const q = {
      select: () => q,
      eq: (k: string, v: unknown) => { filters.push([k, v]); return q; },
      order: () => q,
      range: (a: number, b: number) => { range = [a, b]; return q; },
      maybeSingle: async () => ({ data: out()[0] ?? null, error: null }),
      then: (resolve: (v: unknown) => void) => resolve({ data: out(), error: null }),
    };
    return q;
  };
  const rpc = async (_name: string, args: Record<string, unknown>) => {
    calls.push(args.p_records as Record<string, unknown>[]);
    return { data: { ids: ['n'], inserted: (args.p_records as unknown[]).length, skipped: 0 }, error: null };
  };
  return { db: { from, rpc }, calls };
}
const actor = { agent: 'Agent', userId: OWNER };

describe('the tools', () => {
  it('S007 C3: correct a confirmed record with a proposal routed to the accountant, without reversing it', async () => {
    const { db, calls } = fakeDb([original, confirmed]);
    const done = await ledger.runLedgerTool(db, 'correctSustainmentRecord', { id: S1104, fields: { rate: '1.3100', sgd: after.sgd }, note: '銀行のレート訂正' }, actor);
    expect(done.error).toBeUndefined();
    expect(done).toMatchObject({ ok: true, data: { proposes: S1104 } });
    expect(calls[0]).toHaveLength(1);
    expect(calls[0][0]).toMatchObject({ action: 'assert', target_id: S1104, route: [2], evidence: { route: { steps: [2] } } });
  });

  it('restating a confirmed record through assert is a proposal too', async () => {
    const { db, calls } = fakeDb([original, confirmed]);
    const done = await ledger.runLedgerTool(db, 'assertSustainmentRecord', { functionId: FN, typeKey: 'conversion', fields: after, restates: S1104 }, actor);
    expect(done).toMatchObject({ ok: true, data: { proposes: S1104 } });
    expect(calls[0][0]).toMatchObject({ route: [2] });
  });

  it('correct a record not yet confirmed as before, routed as a new claim', async () => {
    const { db, calls } = fakeDb([original]);
    const done = await ledger.runLedgerTool(db, 'correctSustainmentRecord', { id: S1104, fields: { rate: '1.3100', sgd: after.sgd } }, actor);
    expect(done.ok).toBe(true);
    expect(done.data.proposes).toBeUndefined();
    expect(calls[0].map((r) => r.action)).toEqual(['reverse', 'assert']);
    expect(calls[0][1]).toMatchObject({ route: [1] });
  });

  it('say what the kernel refused, in the tools’ and the screen’s words', () => {
    for (const message of [
      'The record this proposal corrects has been reversed; the proposal is no longer confirmed. Reject it.',
      'The claim is a proposed correction that was not confirmed; it is not restated. Reject it and propose the correction of the record again.',
      'A confirmed record is not reversed to correct it: its correction is proposed (a claim restating it) and takes effect when that is confirmed.',
    ]) expect(ledger.ledgerRefusal(message)).not.toBe(message);
    expect(ledger.ledgerRefusal('The record this proposal corrects has been reversed; the proposal is no longer confirmed. Reject it.')).toMatch(/却下/);
    const key = refusalKey({ message: 'The record this proposal corrects has been reversed; the proposal is no longer confirmed. Reject it.' });
    expect(key).not.toBe('This record was already cancelled.');
    expect(SUSTAINMENT_TRANSLATIONS.ja[key], key).toBeDefined();
    expect(SUSTAINMENT_TRANSLATIONS.ja['This corrects a confirmed record, which stands until this is confirmed; confirming it replaces that record.']).toBeDefined();
  });
});

describe('an intake’s row sent again over a confirmed record', () => {
  const usage = {
    types: [{ key: 'usage', kind: 'fact', fields: [{ key: 'account', type: 'text' }, { key: 'calls', type: 'number' }] }],
    intakes: [{ key: 'meter', type: 'usage', columns: { account: 'account', calls: 'calls' }, row_key: ['account'], on_change: 'restate' }],
    approvals: [{ key: 'usage_confirm', type: 'usage', steps: [
      { role: 'member', ai: true, when: '!corrects' }, { role: 'owner', when: 'corrects' },
    ] }],
  };
  const udef = readDefinition(usage);
  const first = ledger.intakeRecords(udef, 'meter', [{ account: 'a1', calls: '100' }]).records[0];
  const sent = row({ id: S1104, type_key: 'usage', fields: first.fields, source: 'intake', intake_key: 'meter', row_key: first.row_key, occurred_on: null });

  it('goes in as a proposal of the confirmed record, the claim alone, routed as a correction', () => {
    const incoming = ledger.intakeRecords(udef, 'meter', [{ account: 'a1', calls: '120' }]).records;
    const out = ledger.intakeChanges(udef, 'meter', incoming, [sent, confirmed]);
    expect(out.records).toHaveLength(1);
    expect(out.records[0]).toMatchObject({ action: 'assert', target_id: S1104, row_key: `${first.row_key}@2` });
    expect(out.changed[0]).toMatchObject({ restatedAs: `${first.row_key}@2`, proposed: true });
  });

  it('leaves the other rows counting the confirmed record, not the proposal', () => {
    // The others' calls may not pass 100: the confirmed a1 has 100, its proposal 120.
    const capped = readDefinition({ ...usage, norms: [{ key: 'cap', on: 'usage', version: 1, from: '2026-01-01', expr: 'sum(usage.map(u, u.calls)) <= 100' }] });
    const incoming = ledger.intakeRecords(capped, 'meter', [{ account: 'a1', calls: '120' }, { account: 'a2', calls: '5' }]).records;
    const rows = [sent, confirmed];
    const out = ledger.intakeChanges(capped, 'meter', incoming, rows);
    expect(out.changed[0]).toMatchObject({ proposed: true });
    const ruled = ledger.ruleIntake(capped, out.records, ledger.ledgerLookup(rows, capped), new Set(), new Date('2026-11-30T00:00:00Z'), out.proposals);
    // a2 sees a1 as confirmed (100), so it keeps the rule; the proposal itself sees a2 alone.
    expect(ruled.norms.broken).toEqual([]);
    expect(out.proposals.get(out.records[0])).toEqual(sent.fields);
    ledger.ruleIntake(udef, out.records, {}, new Set(), new Date('2026-11-30T00:00:00Z'), out.proposals);
    expect(out.records[0].route).toEqual([2]);
  });

  it('is reversed and restated at once when the standing record is not confirmed', () => {
    const incoming = ledger.intakeRecords(udef, 'meter', [{ account: 'a1', calls: '120' }]).records;
    const out = ledger.intakeChanges(udef, 'meter', incoming, [sent]);
    expect(out.records.map((r: { action: string }) => r.action)).toEqual(['reverse', 'assert']);
    expect(out.changed[0].proposed).toBeUndefined();
    ledger.ruleIntake(udef, out.records, {}, new Set(), new Date('2026-11-30T00:00:00Z'), out.proposals);
    expect(out.records[1].route).toEqual([1]);
  });
});

describe('what the ledger checks while a proposal waits', () => {
  // S002's shape: deposits matched against invoices. The names are the company's.
  const MATCHES = {
    types: [
      { key: 'invoice', kind: 'commitment', fields: [{ key: 'billed', type: 'money', currency: 'JPY' }] },
      { key: 'deposit', kind: 'fact', fields: [{ key: 'amount', type: 'money', currency: 'JPY' }] },
      { key: 'allocation', kind: 'match', fields: [
        { key: 'invoice', type: 'ref', ref: 'invoice' }, { key: 'deposit', type: 'ref', ref: 'deposit' }, { key: 'amount', type: 'money', currency: 'JPY' },
      ] },
    ],
    matches: [{ key: 'settle', type: 'allocation', amount: 'amount',
      commitment: { field: 'invoice', amount: 'billed' }, fact: { field: 'deposit', amount: 'amount' } }],
  };
  const mdef = readDefinition(MATCHES);
  const yen = (amount: string) => ({ amount, currency: 'JPY' });
  const I = 'aaaaaaaa-0000-4000-8000-000000000001';
  const D = 'aaaaaaaa-0000-4000-8000-000000000002';
  const base = [
    row({ id: I, seq: 1, type_key: 'invoice', fields: { billed: yen('100000') } }),
    act('ci', 2, 'confirm', I, { final: true }),
    row({ id: D, seq: 3, type_key: 'deposit', fields: { amount: yen('80000') } }),
    // The invoice's correction to 50,000, waiting for the accountant.
    row({ id: 'pi', seq: 4, type_key: 'invoice', fields: { billed: yen('50000') }, target_id: I, evidence: { proposes: true } }),
  ];

  it('a match must fit the side as a waiting proposal would leave it', () => {
    const lookup = ledger.ledgerLookup(base, mdef);
    expect(lookup.proposals(I)).toEqual([{ id: 'pi', fields: { billed: yen('50000') } }]);
    const problems = ledger.claimProblems(mdef, 'allocation', { invoice: I, deposit: D, amount: yen('80000') }, lookup);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/確定を待っている訂正の提案（pi/);
    expect(ledger.claimProblems(mdef, 'allocation', { invoice: I, deposit: D, amount: yen('50000') }, lookup)).toEqual([]);
  });

  it('a proposal of a match counts at the most it would settle', () => {
    const rows = [
      ...base.slice(0, 3),
      row({ id: 'm1', seq: 4, type_key: 'allocation', fields: { invoice: I, deposit: D, amount: yen('30000') } }),
      act('cm', 5, 'confirm', 'm1', { final: true }),
      row({ id: 'pm', seq: 6, type_key: 'allocation', fields: { invoice: I, deposit: D, amount: yen('60000') }, target_id: 'm1', evidence: { proposes: true } }),
    ];
    const lookup = ledger.ledgerLookup(rows, mdef);
    // 60,000 (as proposed) + 50,000 is over the invoice's 100,000.
    expect(ledger.claimProblems(mdef, 'allocation', { invoice: I, amount: yen('50000') }, lookup)).toHaveLength(1);
    expect(ledger.claimProblems(mdef, 'allocation', { invoice: I, amount: yen('40000') }, lookup)).toEqual([]);
    // The side's own correction counts the match as proposed too: 60,000 does not fit in 50,000.
    const around = ledger.lookupAround(lookup, { restates: I });
    expect(ledger.claimProblems(mdef, 'invoice', { billed: yen('50000') }, around, I)).toHaveLength(1);
    expect(ledger.claimProblems(mdef, 'invoice', { billed: yen('60000') }, around, I)).toEqual([]);
  });

  it('a closing that asks for confirmed records waits for a proposal of a record in its period', () => {
    const closed = readDefinition({ ...MATCHES, closings: [{ key: 'month', types: ['invoice'], requires: ['confirmed'], role: 'owner' }] });
    const check = ledger.closingCheck(closed, base, [], 'month', '2026-11-01', '2026-11-30', new Date('2026-12-01T00:00:00Z'));
    expect(check.problems).toEqual([]);
    expect(check.outstanding).toEqual([expect.objectContaining({ id: 'pi', why: expect.stringMatching(/訂正の提案/) })]);
  });
});

describe('the migration', () => {
  const dir = new URL('../../supabase/migrations/', import.meta.url);
  const name = readdirSync(dir).find((f) => f.endsWith('_sustainment_correction_proposals.sql'))!;
  const sql = readFileSync(new URL(name, dir), 'utf8');

  it('replays on an empty database', () => {
    expect(sql).toMatch(/to_regclass\('public\.sustainment_records'\) is null/);
  });

  it('runs after the ledger’s checks and the closed-period guard, and before the rejection guard', () => {
    const triggers = ['sustainment_records_0_lock', 'sustainment_records_check', 'sustainment_records_closed_guard', 'sustainment_records_proposal_guard', 'sustainment_records_rejection_guard'];
    expect([...triggers].sort()).toEqual(triggers);
    expect(sql).toContain('create trigger sustainment_records_proposal_guard before insert');
    // The acceptance runs after the Inbox's notify, which reads the confirmation first.
    expect(['sustainment_records_notify', 'sustainment_records_proposal_accept'].sort()[0]).toBe('sustainment_records_notify');
  });

  it('takes a proposal’s mark off whatever a client sends, before anything else', () => {
    const guard = sql.slice(sql.indexOf('sustainment_record_proposal_guard()'));
    expect(guard.indexOf("new.evidence - 'proposes'")).toBeGreaterThan(-1);
    expect(guard.indexOf("new.evidence - 'proposes'")).toBeLessThan(guard.indexOf('if new.target_id is null then'));
  });

  it('keeps the words the tools and the screen read', () => {
    for (const words of ['this proposal corrects has been reversed', 'proposed correction that was not confirmed', 'confirmed record is not reversed to correct it']) {
      expect(sql).toContain(words);
    }
  });
});
