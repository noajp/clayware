import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { definitionErrors, readDefinition } from '@/Function/sustainment/definition';
import { claimViews, type LedgerRow } from '@/Function/sustainment/ledger';
import { refusalKey } from '@/ActivitySpace/sustainment/FunctionRecords';
import { SUSTAINMENT_TRANSLATIONS } from '@/Function/i18n/sustainmentMessages';

// Who may cancel a confirmed record (ELE_GAP-058,
// supabase/migrations/…_sustainment_reversal_policy.sql): an approval's
// `reversal` names them, says whether the Agent may and whether a reason is
// needed; the ledger refuses anyone else and keeps who it was done as.
const ledger = await import(new URL('../../supabase/functions/_shared/sustainment/sustainmentLedger.ts', import.meta.url).pathname);
const tools = await import(new URL('../../supabase/functions/_shared/sustainment/sustainmentTools.ts', import.meta.url).pathname);

const LEAD = '4e5f6a7b-8c9d-4e0f-9a1b-3c4d5e6f7a8b';

// S015: the MES rows of use are confirmed by the Agent; only the production lead
// cancels one once confirmed, with a reason.
const RAW = {
  intent: '確定した投入の打ち消しは生産の班長だけ',
  types: [{ key: 'use', label: '投入', kind: 'fact', fields: [{ key: 'weigh_no', type: 'text' }, { key: 'kg', type: 'number' }] }],
  approvals: [{
    key: 'use_confirm', type: 'use',
    steps: [{ label: '取り込み（Agent の規程）', role: 'member', ai: true }],
    reversal: { label: '생산 반장', workers: [LEAD.toUpperCase()], reason: true },
  }],
};

const messages = (raw: unknown) => definitionErrors(readDefinition(raw)).map((g) => g.message);
const withReversal = (reversal: unknown) => ({ ...RAW, approvals: [{ ...RAW.approvals[0], reversal }] });

describe('an approval’s reversal', () => {
  it('is read as who may cancel a confirmed claim, and passes the check', () => {
    const def = readDefinition(RAW);
    expect(def.approvals[0].reversal).toEqual({ label: '생산 반장', workers: [LEAD], reason: true });
    expect(messages(RAW)).toEqual([]);
    expect(readDefinition({ ...RAW, approvals: [{ ...RAW.approvals[0], reversal: undefined }] }).approvals[0]).not.toHaveProperty('reversal');
  });

  it('lets only a plain true allow the Agent or need a reason, as the ledger reads them', () => {
    expect(readDefinition(withReversal({ role: 'owner', ai: 'yes', reason: 1 })).approvals[0].reversal).toEqual({ role: 'owner' });
    expect(readDefinition(withReversal({ role: 'member', ai: true })).approvals[0].reversal).toEqual({ role: 'member', ai: true });
  });

  it('reports one that names nobody, a role that is not one, or a Worker that is not an id, in words the page translates', () => {
    const nobody = 'Approval “{approval}” limits who cancels a confirmed claim but names nobody: give it a role or Workers.';
    const role = 'Approval “{approval}” lets “{role}” cancel a confirmed claim, which is not owner or member.';
    const worker = 'Approval “{approval}” lets “{worker}” cancel a confirmed claim, which is not a Worker id.';
    expect(messages(withReversal({ reason: true }))).toEqual([nobody]);
    // Not an object reads as one naming nobody, instead of the limit going away.
    expect(messages(withReversal(true))).toEqual([nobody]);
    expect(messages(withReversal({ role: 'admin' }))).toEqual([role]);
    expect(messages(withReversal({ workers: ['lead'] }))).toEqual([worker]);
    for (const m of [nobody, role, worker]) expect(SUSTAINMENT_TRANSLATIONS.ja[m], m).toBeDefined();
  });

  it('is taken by the tool as written, and refused when it is not shaped as one', () => {
    const base = readDefinition({ ...RAW, approvals: [] });
    const set = (reversal: unknown) => tools.applyDefinitionInput(base, { approvals: withReversal(reversal).approvals });
    expect(set({ workers: [LEAD], reason: true }).approvals[0].reversal).toEqual({ workers: [LEAD], reason: true });
    expect(() => set('lead')).toThrow(/reversal は打ち消せる人/);
    expect(() => set({ role: 'owner', reason: 'yes' })).toThrow(/reversal\.reason は true か false/);
    expect(() => set({ workers: LEAD })).toThrow(/reversal\.workers は Worker の UUID の配列/);
  });
});

describe('a cancellation read back', () => {
  const FN = '6f1d2c3b-4a59-4e68-8d7c-1b2a3f4e5d6c';
  const CLAIM = '0b7a6c5d-4e3f-4a2b-9c1d-0e9f8a7b6c5d';
  const row = (over: Partial<LedgerRow>): LedgerRow => ({
    id: CLAIM, seq: 1, function_id: FN, function_published_at: '2026-11-01T00:00:00Z',
    action: 'assert', type_key: 'use', kind: 'fact', fields: { weigh_no: 'W-025', kg: 100 },
    target_id: null, source: 'intake', intake_key: 'mes_use', row_key: 'W-025', occurred_on: '2026-12-03',
    recorded_at: '2026-12-03T00:00:00Z', recorded_by: 'qc', agent: null, note: null, evidence: null, ...over,
  });
  const claim = row({});
  const confirmed = row({ id: 'c1', seq: 2, action: 'confirm', type_key: null, kind: null, fields: null, target_id: CLAIM, source: 'ai', intake_key: null, row_key: null, step: 1, final: true });
  const cancelled = row({
    id: 'r1', seq: 3, action: 'reverse', type_key: null, kind: null, fields: null, target_id: CLAIM, source: 'person',
    intake_key: null, row_key: null, recorded_by: 'lead', note: '계량 오독',
    evidence: { reversal: { approval: 'use_confirm', label: '생산 반장' } },
  });

  it('says who the cancellation was made as, for the screen and the tools alike', () => {
    const [view] = claimViews([claim, confirmed, cancelled]);
    expect(view).toMatchObject({ stage: 'reversed', reversed: { by: 'lead', note: '계량 오독', reversal: { approval: 'use_confirm', label: '생산 반장' } } });
    expect(view.reversed).not.toHaveProperty('rejection');
    expect(claimViews([claim, confirmed, cancelled])).toEqual(ledger.claimViews([claim, confirmed, cancelled]));
  });
});

describe('the ledger’s refusals of a cancellation', () => {
  const ai = { code: '42501', message: 'A confirmed claim of approval "use_confirm" is cancelled by a person, not an AI.' };
  const who = { code: '42501', message: 'You are not one of the people who may cancel a confirmed claim of approval "use_confirm".' };
  const why = { code: '23514', message: 'Cancelling a confirmed claim of approval "use_confirm" needs a reason (note).' };

  it('tell the Agent who cancels it and how to correct it instead', () => {
    expect(ledger.ledgerRefusal(ai.message, ai.code)).toMatch(/^この記録は確定済みです。確認の流れ「use_confirm」.*AI は打ち消せません.*correctSustainmentRecord/);
    expect(ledger.ledgerRefusal(who.message, who.code)).toMatch(/reversal に書かれた人だけ/);
    expect(ledger.ledgerRefusal(why.message, why.code)).toMatch(/「use_confirm」の確定した記録の打ち消しには、理由（note）が要ります/);
  });

  it('tell a person on the screen, apart from a rejection’s, in every language the page speaks', () => {
    expect(refusalKey(who)).toBe('The definition does not name you among the people who may cancel this confirmed record.');
    expect(refusalKey(why)).toBe('Cancelling this confirmed record needs a reason.');
    for (const e of [who, why]) {
      const key = refusalKey(e);
      for (const lang of Object.keys(SUSTAINMENT_TRANSLATIONS)) {
        expect(SUSTAINMENT_TRANSLATIONS[lang as keyof typeof SUSTAINMENT_TRANSLATIONS][key], `${lang}: ${key}`).toBeDefined();
      }
    }
  });
});

describe('the migration', () => {
  const dir = new URL('../../supabase/migrations/', import.meta.url);
  const name = readdirSync(dir).find((f) => f.endsWith('_sustainment_reversal_policy.sql'))!;
  const sql = readFileSync(new URL(name, dir), 'utf8');

  it('replays on an empty database', () => {
    expect(sql).toMatch(/to_regclass\('public\.sustainment_records'\) is null/);
  });

  it('runs after the guards that lock the claim and check a proposal’s acceptance, and before the separation guard', () => {
    const triggers = ['sustainment_records_check', 'sustainment_records_closed_guard', 'sustainment_records_proposal_guard', 'sustainment_records_rejection_guard', 'sustainment_records_reversal_guard', 'sustainment_records_separation_guard'];
    expect([...triggers].sort()).toEqual(triggers);
    expect(sql).toContain('create trigger sustainment_records_reversal_guard before insert');
  });

  it('keeps the words the tools and the screen read', () => {
    for (const words of ['is cancelled by a person, not an AI', 'You are not one of the people who may cancel a confirmed claim', 'Cancelling a confirmed claim of approval "%" needs a reason (note)']) {
      expect(sql).toContain(words);
    }
  });
});
