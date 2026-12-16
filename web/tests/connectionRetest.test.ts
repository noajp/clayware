import { describe, expect, it } from 'vitest';

const mod = await import(new URL('../../supabase/functions/_shared/connectionRetest.ts', import.meta.url).pathname);
const { dueRetests, retestClaimFilters } = mod;

const now = new Date('2026-12-04T00:00:00Z');
const settings = new Map([
  ['s1', { activity_space_id: 's1', enabled: true, intervalDays: 7 }],
  ['s2', { activity_space_id: 's2', enabled: false, intervalDays: 7 }],
]);
const row = (over: Record<string, unknown> = {}) => ({
  id: 'i1', activity_space_id: 's1', kind: 'mcp', auth_type: 'bearer', enabled: true,
  last_test: { at: '2026-11-20T00:00:00Z' }, ...over,
});

describe('dueRetests (P-05)', () => {
  it('picks a secret-based mcp connection whose test is older than the interval', () => {
    expect(dueRetests([row()], settings, now, 5).map((r: { id: string }) => r.id)).toEqual(['i1']);
  });
  it('leaves a fresh test alone', () => {
    expect(dueRetests([row({ last_test: { at: '2026-12-02T00:00:00Z' } })], settings, now, 5)).toEqual([]);
  });
  it('never tested is due immediately', () => {
    expect(dueRetests([row({ last_test: null })], settings, now, 5)).toHaveLength(1);
  });
  it('excludes oauth, model-kind, disabled spaces and disabled rows', () => {
    const rows = [
      row({ id: 'a', auth_type: 'oauth' }),
      row({ id: 'b', kind: 'model' }),
      row({ id: 'c', activity_space_id: 's2' }),
      row({ id: 'd', enabled: false }),
    ];
    expect(dueRetests(rows, settings, now, 5)).toEqual([]);
  });
  it('respects a fresh claim stamp but not a stale one', () => {
    const fresh = row({ last_test: { at: '2026-11-20T00:00:00Z', retest_claimed_at: '2026-12-03T23:55:00Z' } });
    const stale = row({ id: 'i2', last_test: { at: '2026-11-20T00:00:00Z', retest_claimed_at: '2026-12-03T23:00:00Z' } });
    expect(dueRetests([fresh, stale], settings, now, 5).map((r: { id: string }) => r.id)).toEqual(['i2']);
  });
  it('orders oldest first and honors the limit', () => {
    const rows = [
      row({ id: 'newer', last_test: { at: '2026-11-25T00:00:00Z' } }),
      row({ id: 'older', last_test: { at: '2026-11-10T00:00:00Z' } }),
    ];
    expect(dueRetests(rows, settings, now, 1).map((r: { id: string }) => r.id)).toEqual(['older']);
  });
});

describe('retestClaimFilters', () => {
  it('filters on JSON paths, never the whole last_test object', () => {
    expect(retestClaimFilters({ at: '2026-11-20T00:00:00Z', ok: false })).toEqual([
      { column: 'last_test->>at', value: '2026-11-20T00:00:00Z' },
      { column: 'last_test->>retest_claimed_at', value: null },
    ]);
    expect(retestClaimFilters(null)).toEqual([
      { column: 'last_test->>at', value: null },
      { column: 'last_test->>retest_claimed_at', value: null },
    ]);
    expect(retestClaimFilters({ at: 'a', retest_claimed_at: 'b' }).map((f: { value: string }) => f.value)).toEqual(['a', 'b']);
  });
});
