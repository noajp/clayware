import { describe, expect, it } from 'vitest';
import { claimViews, historyOf, type LedgerRow } from '@/Function/sustainment/ledger';
import { approvalProgress, needsCheck, refusalKey, typeForRecord, whoLine } from '@/ActivitySpace/sustainment/FunctionRecords';
import type { FunctionDefinition } from '@/Function/sustainment/definition';

// The screen reads the ledger with a copy of the tools' reading half
// (supabase/functions/_shared/sustainment/sustainmentLedger.ts). The two must agree, or
// the screen and the Agent would see different claims standing.
const fn = await import(new URL('../../supabase/functions/_shared/sustainment/sustainmentLedger.ts', import.meta.url).pathname);

let seq = 0;
const row = (over: Partial<LedgerRow>): LedgerRow => ({
  id: `r${++seq}`, seq, function_id: 'f', function_published_at: '2026-11-29T00:00:00Z', action: 'assert',
  type_key: 'customer', kind: null, fields: { name: '架空 太郎' }, target_id: null, source: 'intake',
  intake_key: 'pdf', row_key: `k${seq}`, occurred_on: null, recorded_at: `2026-11-29T00:00:${String(seq).padStart(2, '0')}Z`,
  recorded_by: 'u', agent: null, note: null, ...over,
});

describe('the ledger, read on the screen', () => {
  seq = 0;
  const a = row({});
  const b = row({});
  const aiDraft = row({ target_id: b.id, source: 'ai', intake_key: null, row_key: null, fields: { name: '架空 次郎' } });
  const c = row({});
  const rows: LedgerRow[] = [
    a, b, aiDraft, c,
    row({ action: 'confirm', target_id: a.id, type_key: null, fields: null, source: 'person', intake_key: null, row_key: null }),
    row({ action: 'reverse', target_id: c.id, type_key: null, fields: null, source: 'person', intake_key: null, row_key: null, note: '別人' }),
  ];

  it('agrees with the tools', () => {
    expect(claimViews(rows)).toEqual(fn.claimViews(rows));
    for (const r of rows) expect(historyOf(rows, r.id)).toEqual(fn.historyOf(rows, r.id));
  });

  it('tells which claims stand and at which stage', () => {
    const byId = new Map(claimViews(rows).map((v) => [v.id, v]));
    expect(byId.get(a.id)).toMatchObject({ stage: 'confirmed', current: true });
    expect(byId.get(b.id)).toMatchObject({ stage: 'claim', current: false });
    expect(byId.get(aiDraft.id)).toMatchObject({ stage: 'claim', current: true });
    expect(byId.get(c.id)).toMatchObject({ stage: 'reversed', current: false });
    expect(historyOf(rows, aiDraft.id).map((r) => r.id)).toEqual([b.id, aiDraft.id]);
  });
});

describe('a correction, read on the screen and by the tools', () => {
  seq = 100;
  const raw = row({});
  const draft = row({ target_id: raw.id, source: 'ai', intake_key: null, row_key: null });
  const rev = row({ action: 'reverse', target_id: raw.id, type_key: null, fields: null, source: 'person', intake_key: null, row_key: null });
  const fixed = row({ target_id: raw.id, source: 'person', intake_key: null, row_key: null, fields: { name: '架空 三郎' } });
  const fixedRev = row({ action: 'reverse', target_id: fixed.id, type_key: null, fields: null, source: 'person', intake_key: null, row_key: null });
  const fixedAgain = row({ target_id: fixed.id, source: 'person', intake_key: null, row_key: null, fields: { name: '架空 四郎' } });
  const ok = row({ action: 'confirm', target_id: fixedAgain.id, type_key: null, fields: null, source: 'person', intake_key: null, row_key: null });
  const okThenRev = row({ action: 'reverse', target_id: fixedAgain.id, type_key: null, fields: null, source: 'person', intake_key: null, row_key: null });
  const rows: LedgerRow[] = [raw, draft, rev, fixed, fixedRev, fixedAgain, ok, okThenRev];

  it('agrees with the tools at every step of it', () => {
    for (let n = 1; n <= rows.length; n++) {
      const part = rows.slice(0, n);
      expect(claimViews(part)).toEqual(fn.claimViews(part));
      for (const r of part) expect(historyOf(part, r.id)).toEqual(fn.historyOf(part, r.id));
    }
  });

  it('leaves the draft behind the reversal, and carries the correction on', () => {
    const at = (n: number) => new Map(claimViews(rows.slice(0, n)).map((v) => [v.id, v]));
    expect(at(4).get(draft.id)?.current).toBe(false);
    expect(at(4).get(fixed.id)?.current).toBe(true);
    expect(at(6).get(fixedAgain.id)?.current).toBe(true);
    expect(at(8).get(fixedAgain.id)).toMatchObject({ stage: 'reversed', current: false });
  });
});

describe('what the screen says', () => {
  it('turns the ledger\'s refusals into the page\'s words', () => {
    expect(refusalKey({ code: '23505', message: 'duplicate key value violates unique constraint "sustainment_records_confirm_once"' }))
      .toBe('Someone already confirmed or cancelled this record.');
    expect(refusalKey({ message: 'The claim has been reversed.' })).toBe('This record was already cancelled.');
    expect(refusalKey({ message: 'The function is a draft; publish it first.' })).toBe('This function is a draft again, so its records cannot change now.');
    expect(refusalKey(new Error('fetch failed'))).toBe("Couldn't save");
  });

  it('reads a record of a type no longer defined by its own values', () => {
    const type = typeForRecord([], 'old', { name: 'x', city: 'y' });
    expect(type.fields.map((f) => f.key)).toEqual(['name', 'city']);
    expect(typeForRecord([{ key: 'c', kind: 'party', fields: [] }], 'c', {}).kind).toBe('party');
  });
});

describe('a record\'s approval and its check, on the screen', () => {
  const def = {
    types: [{ key: 'overtime', kind: 'fact', fields: [] }],
    approvals: [{ key: 'ot', type: 'overtime', steps: [{ label: '上長', role: 'member' }, { label: '人事', workers: ['w1', 'w2'], ai: true }] }],
  } as unknown as FunctionDefinition;

  it('lists the steps, what is done and the next one', () => {
    const none = approvalProgress(def, { type: 'overtime', steps: [] })!;
    expect(none.next).toBe(1);
    expect(none.lines.map((l) => [l.label, l.role, l.workers, l.ai])).toEqual([['上長', 'member', 0, false], ['人事', null, 2, true]]);
    const first = approvalProgress(def, { type: 'overtime', steps: [{ step: 1, at: '2026-11-29T00:00:00Z', source: 'person', agent: null, note: null }] })!;
    expect(first.next).toBe(2);
    expect(first.lines[0].done?.source).toBe('person');
    expect(approvalProgress(def, { type: 'other', steps: [] })).toBeNull();
    // A record already definite waits on no step, even with steps undone.
    expect(approvalProgress(def, { type: 'overtime', stage: 'confirmed', steps: [{ step: 1, at: 'x', source: 'person', agent: null, note: null }] })!.next).toBeNull();
  });

  it('follows the steps the record goes through, as the ledger does', () => {
    const routed = {
      types: [{ key: 'deposit', kind: 'fact', fields: [] }],
      approvals: [{ key: 'd', type: 'deposit', steps: [
        { label: '経理', role: 'member', when: 'known' }, { label: '代表', role: 'owner', when: '!known' }, { label: '監査', role: 'owner' },
      ] }],
    } as unknown as FunctionDefinition;
    // Route [2]: step 1 is not gone through, step 3 has no condition and always is.
    const d4 = approvalProgress(routed, { type: 'deposit', stage: 'claim', steps: [], evidence: { route: { steps: [2] } } })!;
    expect(d4.lines.map((l) => l.skipped)).toEqual([true, false, false]);
    expect([d4.next, d4.at, d4.total]).toEqual([2, 1, 2]);
    const after = approvalProgress(routed, { type: 'deposit', stage: 'claim', steps: [{ step: 2, at: 'x', source: 'person', agent: null, note: null }], evidence: { route: { steps: [2] } } })!;
    expect([after.next, after.at, after.total]).toEqual([3, 2, 2]);
    // No route kept: every step; a route that leaves nothing: every step too.
    expect(approvalProgress(routed, { type: 'deposit', stage: 'claim', steps: [] })!.total).toBe(3);
    const twoConds = { ...routed, approvals: [{ ...routed.approvals[0], steps: routed.approvals[0].steps.slice(0, 2) }] } as FunctionDefinition;
    expect(approvalProgress(twoConds, { type: 'deposit', stage: 'claim', steps: [], evidence: { route: { steps: [] } } })!.total).toBe(2);
  });

  it('names everyone a step lets confirm: the role and the named people', () => {
    const t = (s: string, v?: Record<string, string>) => s.replace('{count}', v?.count ?? '');
    expect(whoLine({ role: 'member', workers: 2, ai: false }, t)).toBe('Space members, 2 named people');
    expect(whoLine({ role: null, workers: 0, ai: true }, t)).toBe('Anyone who may confirm (the Agent when sure)');
  });

  it('marks a reading that left fields to check', () => {
    expect(needsCheck({ evidence: { needs_check: true } })).toBe(true);
    expect(needsCheck({ evidence: { unsure: [{ field: 'name' }] } })).toBe(true);
    expect(needsCheck({ evidence: { needs_check: false, unsure: [] } })).toBe(false);
    expect(needsCheck({ evidence: null })).toBe(false);
  });
});
