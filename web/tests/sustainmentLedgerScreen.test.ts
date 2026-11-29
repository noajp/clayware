import { describe, expect, it } from 'vitest';
import { claimViews, historyOf, type LedgerRow } from '@/Function/sustainment/ledger';

// The screen reads the ledger with a copy of the tools' reading half
// (supabase/functions/_shared/sustainmentLedger.ts). The two must agree, or
// the screen and Clay would see different claims standing.
const fn = await import(new URL('../../supabase/functions/_shared/sustainmentLedger.ts', import.meta.url).pathname);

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
