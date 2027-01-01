import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { claimViews, type LedgerRow } from '@/Function/sustainment/ledger';
import { refusalKey } from '@/ActivitySpace/sustainment/FunctionRecords';
import { SUSTAINMENT_TRANSLATIONS } from '@/Function/i18n/sustainmentMessages';

// Rejecting a claim waiting in its approval is that step's judgment
// (ELE_GAP-037, supabase/migrations/…_sustainment_rejections.sql): only the
// step's people make it, with a reason, and the record keeps which step.
const ledger = await import(new URL('../../supabase/functions/_shared/sustainment/sustainmentLedger.ts', import.meta.url).pathname);

const FN = '6f1d2c3b-4a59-4e68-8d7c-1b2a3f4e5d6c';
const CLAIM = '0b7a6c5d-4e3f-4a2b-9c1d-0e9f8a7b6c5d';

const row = (over: Partial<LedgerRow>): LedgerRow => ({
  id: CLAIM, seq: 1, function_id: FN, function_published_at: '2026-11-01T00:00:00Z',
  action: 'assert', type_key: 'usage', kind: 'fact', fields: { account: 'acct_0042', units: 1200 },
  target_id: null, source: 'intake', intake_key: 'meter', row_key: '10-20', occurred_on: '2026-10-20',
  recorded_at: '2026-10-21T00:00:00Z', recorded_by: 'owner', agent: null, note: null, evidence: null,
  ...over,
});

describe('a rejection read back', () => {
  const claim = row({});
  const rejected = row({
    id: 'r1', seq: 2, action: 'reverse', type_key: null, kind: null, fields: null, target_id: CLAIM, source: 'person',
    intake_key: null, row_key: null, recorded_by: 'cs-lead', note: '社内の試験用',
    evidence: { rejection: { approval: 'usage_confirm', step: 2, at: 2, of: 2, label: 'カスタマーサクセスの責任者' } },
  });

  it('says which step rejected the claim and why, for the screen and the tools alike', () => {
    const [view] = claimViews([claim, rejected]);
    expect(view).toMatchObject({
      stage: 'reversed', current: false,
      reversed: { by: 'cs-lead', note: '社内の試験用', rejection: { approval: 'usage_confirm', step: 2, label: 'カスタマーサクセスの責任者' } },
    });
    expect(claimViews([claim, rejected])).toEqual(ledger.claimViews([claim, rejected]));
  });

  it('leaves a plain reversal as it was', () => {
    const [view] = claimViews([claim, { ...rejected, evidence: null }]);
    expect(view.reversed).not.toHaveProperty('rejection');
  });
});

describe('the ledger’s refusals of a rejection', () => {
  const ai = { code: '42501', message: 'Step 2 of approval "usage_confirm" is decided by a person, not an AI; the claim waiting there is rejected only by its people.' };
  const who = { code: '42501', message: 'You are not one of the people who decide step 2 of approval "usage_confirm"; the claim waiting there is rejected only by them.' };
  const why = { code: '23514', message: 'Rejecting the claim at step 2 of approval "usage_confirm" needs a reason (note).' };

  it('tell the Agent that step 2’s people are needed, naming the step', () => {
    expect(ledger.ledgerRefusal(ai.message, ai.code)).toMatch(/^この主張は確認の流れ「usage_confirm」の段階 2 で確定を待っています。.*AI は却下できません。段階 2 の人が要ります/);
    expect(ledger.ledgerRefusal(who.message, who.code)).toMatch(/却下（確定前の打ち消し）できるのは、段階 2 を確定できる人だけです/);
    expect(ledger.ledgerRefusal(why.message, why.code)).toMatch(/理由（note）が要ります/);
    expect(ledger.ledgerRefusal('A correction restates the claim it reverses; no new claim followed the reversal.', '23514')).toMatch(/訂正の印/);
  });

  it('tell a person on the screen, in every language the page speaks', () => {
    for (const e of [who, why]) {
      const key = refusalKey(e);
      expect(key).not.toBe('You cannot write to this Space’s ledger.');
      expect(SUSTAINMENT_TRANSLATIONS.ja[key], key).toBeDefined();
    }
  });
});

describe('the tools', () => {
  function fakeDb(target: LedgerRow, refuse?: { message: string; code: string }) {
    const calls: { name: string; args: Record<string, unknown> }[] = [];
    const from = (table: string) => {
      const filters: [string, unknown][] = [];
      const rows = () => {
        const src: Record<string, unknown>[] = table === 'sustainment_records' ? [target as unknown as Record<string, unknown>]
          : table === 'sustainment_functions' ? [{ id: FN, status: 'published', activity_space_id: 'space', definition: { types: [{ key: 'usage', kind: 'fact', fields: [{ key: 'account', type: 'text' }, { key: 'units', type: 'number' }] }] } }]
          : [];
        return src.filter((r) => filters.every(([k, v]) => r[k] === v));
      };
      const q = {
        select: () => q,
        eq: (k: string, v: unknown) => { filters.push([k, v]); return q; },
        order: () => q,
        range: () => q,
        maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
        then: (resolve: (v: unknown) => void) => resolve({ data: rows(), error: null }),
      };
      return q;
    };
    const rpc = async (name: string, args: Record<string, unknown>) => {
      calls.push({ name, args });
      return refuse ? { data: null, error: refuse } : { data: { ids: ['x'], inserted: 1, skipped: 0 }, error: null };
    };
    return { db: { from, rpc }, calls };
  }
  const actor = { agent: 'Agent', userId: 'owner' };

  it('mark a correction’s reversal, so the kernel does not take it for a rejection', async () => {
    const { db, calls } = fakeDb(row({}));
    const done = await ledger.runLedgerTool(db, 'correctSustainmentRecord', { id: CLAIM, fields: { units: 0 }, note: '計測の誤り' }, actor);
    expect(done.ok).toBe(true);
    const records = calls[0].args.p_records as Record<string, unknown>[];
    expect(records.map((r) => r.action)).toEqual(['reverse', 'assert']);
    expect(records[0].evidence).toEqual({ corrects: true });
  });

  it('return the claim’s steps when a rejection is refused', async () => {
    const target = row({ evidence: { route: { steps: [1, 2], checked: [] } } });
    const { db } = fakeDb(target, { code: '42501', message: 'Step 2 of approval "usage_confirm" is decided by a person, not an AI; the claim waiting there is rejected only by its people.' });
    const done = await ledger.runLedgerTool(db, 'reverseSustainmentRecord', { id: CLAIM }, actor);
    expect(done.ok).toBe(false);
    expect(done.error).toMatch(/^この主張は確認の流れ「usage_confirm」の段階 2/);
  });
});

describe('the migration', () => {
  const dir = new URL('../../supabase/migrations/', import.meta.url);
  const name = readdirSync(dir).find((f) => f.endsWith('_sustainment_rejections.sql'))!;
  const sql = readFileSync(new URL(name, dir), 'utf8');

  it('replays on an empty database', () => {
    expect(sql).toMatch(/to_regclass\('public\.sustainment_records'\) is null/);
  });

  it('runs after the ledger’s checks and the closed-period guard, which name the claim and lock it', () => {
    const triggers = ['sustainment_records_0_lock', 'sustainment_records_check', 'sustainment_records_closed_guard', 'sustainment_records_rejection_guard'];
    expect([...triggers].sort()).toEqual(triggers);
    expect(sql).toContain('create trigger sustainment_records_rejection_guard before insert');
  });

  it('keeps the words the tools and the screen read', () => {
    for (const words of ['is decided by a person, not an AI', 'You are not one of the people who decide step', 'needs a reason (note)', 'A correction restates the claim it reverses']) {
      expect(sql).toContain(words);
    }
  });
});
