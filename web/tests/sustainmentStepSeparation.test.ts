import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { definitionErrors, readDefinition } from '@/Function/sustainment/definition';
import { refusalKey } from '@/ActivitySpace/sustainment/FunctionRecords';
import { SUSTAINMENT_TRANSLATIONS } from '@/Function/i18n/sustainmentMessages';

// Separating who states a claim from who approves it (ELE_GAP-045,
// supabase/migrations/…_sustainment_step_separation.sql): a step with
// not_by: ["claimant"] is not confirmed by whoever recorded the claim.
const ledger = await import(new URL('../../supabase/functions/_shared/sustainment/sustainmentLedger.ts', import.meta.url).pathname);
const tools = await import(new URL('../../supabase/functions/_shared/sustainment/sustainmentTools.ts', import.meta.url).pathname);

const DIRECTOR = '2c3d4e5f-6a7b-4c8d-9e0f-1a2b3c4d5e6f';
const DIRECTOR_2 = '3d4e5f6a-7b8c-4d9e-8f0a-2b3c4d5e6f7a';

// S007: the accountant puts a payment forward; the finance manager (any
// member, the accountant among them) confirms step 1, a director step 2
// above SGD 50,000; whoever put it forward confirms neither.
const RAW = {
  intent: '支払いを出す人と承認する人を分ける',
  types: [{ key: 'payment', label: '支払い', kind: 'fact', fields: [{ key: 'amount_sgd', type: 'number' }] }],
  approvals: [{
    key: 'payment_approval', type: 'payment', steps: [
      { label: '財務部長', role: 'member', not_by: ['claimant'] },
      { label: '取締役', workers: [DIRECTOR, DIRECTOR_2], when: 'amount_sgd > 50000', not_by: ['claimant'] },
    ],
  }],
};

const messages = (raw: unknown) => definitionErrors(readDefinition(raw)).map((g) => g.message);

describe('a step that keeps the claimant out', () => {
  it('reads not_by as a value of the step, and passes the check', () => {
    const def = readDefinition(RAW);
    expect(def.approvals[0].steps.map((s) => s.not_by)).toEqual([['claimant'], ['claimant']]);
    expect(readDefinition({ ...RAW, approvals: [{ key: 'a', type: 'payment', steps: [{ role: 'member' }] }] }).approvals[0].steps[0]).not.toHaveProperty('not_by');
    expect(messages(RAW)).toEqual([]);
  });

  it('reports a not_by that is not claimant, in words the page translates, instead of dropping it', () => {
    const bad = (not_by: unknown) => messages({ ...RAW, approvals: [{ key: 'a', type: 'payment', steps: [{ role: 'member', not_by }] }] });
    const m = 'Step {step} of approval “{approval}” keeps “{who}” from confirming it, which is not claimant.';
    expect(bad(['approver'])).toEqual([m]);
    // The ledger reads only a list holding the exact word.
    expect(bad('claimant')).toEqual([m]);
    expect(bad([' claimant'])).toEqual([m]);
    expect(bad(true)).toEqual([m]);
    expect(SUSTAINMENT_TRANSLATIONS.ja[m]).toBeDefined();
  });

  it('reports a step that keeps the claimant out of a step only one person confirms', () => {
    const sole = messages({ ...RAW, approvals: [{ key: 'a', type: 'payment', steps: [{ workers: [DIRECTOR], not_by: ['claimant'] }] }] });
    const m = 'Step {step} of approval “{approval}” keeps the claimant out but names only one person, so a claim they state could never be confirmed; name more people or a role.';
    expect(sole).toEqual([m]);
    // The same person written twice is still one person.
    expect(messages({ ...RAW, approvals: [{ key: 'a', type: 'payment', steps: [{ workers: [DIRECTOR, DIRECTOR.toUpperCase()], not_by: ['claimant'] }] }] })).toEqual([m]);
    expect(SUSTAINMENT_TRANSLATIONS.ja[m]).toBeDefined();
    expect(messages({ ...RAW, approvals: [{ key: 'a', type: 'payment', steps: [{ workers: [DIRECTOR] }] }] })).toEqual([]);
  });

  it('takes not_by through the definition tools, refusing anything but a list of words', () => {
    const next = tools.applyDefinitionInput(readDefinition({ types: RAW.types }), { approvals: RAW.approvals });
    expect(next.approvals[0].steps[0].not_by).toEqual(['claimant']);
    expect(() => tools.applyDefinitionInput(readDefinition({ types: RAW.types }), {
      approvals: [{ key: 'a', type: 'payment', steps: [{ role: 'member', not_by: 'claimant' }] }],
    })).toThrow(/not_by は文字列の配列/);
  });
});

describe('the ledger’s refusal', () => {
  const refusal = { code: '42501', message: 'You stated this claim; step 1 of approval "payment_approval" is confirmed by someone other than who stated it.' };

  it('tells the Agent that the claimant cannot confirm the step', () => {
    expect(ledger.ledgerRefusal(refusal.message, refusal.code)).toMatch(/この主張を出した人/);
  });

  it('tells a person on the screen, in every language the page speaks', () => {
    const key = refusalKey(refusal);
    expect(key).toBe('You stated this record, so this step is someone else’s to confirm.');
    for (const lang of Object.keys(SUSTAINMENT_TRANSLATIONS) as (keyof typeof SUSTAINMENT_TRANSLATIONS)[]) {
      expect(SUSTAINMENT_TRANSLATIONS[lang][key], `${lang}: ${key}`).toBeDefined();
    }
  });
});

describe('the migration', () => {
  const dir = new URL('../../supabase/migrations/', import.meta.url);
  const name = readdirSync(dir).find((f) => f.endsWith('_sustainment_step_separation.sql'))!;
  const sql = readFileSync(new URL(name, dir), 'utf8');

  it('replays on an empty database', () => {
    expect(sql).toMatch(/to_regclass\('public\.sustainment_records'\) is null/);
  });

  it('runs after the ledger’s checks, which set who records it and lock the claim', () => {
    const triggers = ['sustainment_records_0_lock', 'sustainment_records_check', 'sustainment_records_closed_guard',
      'sustainment_records_proposal_guard', 'sustainment_records_rejection_guard', 'sustainment_records_separation_guard'];
    expect([...triggers].sort()).toEqual(triggers);
    expect(sql).toContain('create trigger sustainment_records_separation_guard before insert');
  });

  it('keeps the words the tools and the screen read, and the shape the definition writes', () => {
    expect(sql).toContain('You stated this claim');
    expect(refusalKey({ message: 'You stated this claim; step 2 of approval "x" is confirmed by someone other than who stated it.' }))
      .toBe('You stated this record, so this step is someone else’s to confirm.');
    expect(sql).toContain(`v_step->'not_by' ? 'claimant'`);
    // A step without not_by reads null: the Inbox must still ask its people.
    expect(sql).toMatch(/and not coalesce\(jsonb_typeof\(v_step->'not_by'\) = 'array'[\s\S]*?, false\)/);
  });
});
