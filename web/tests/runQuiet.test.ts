import { describe, expect, it } from 'vitest';

const q = await import(new URL('../../supabase/functions/_shared/runQuiet.ts', import.meta.url).pathname);

const MIN = 60_000;
const at = (ms: number) => new Date(ms).toISOString();

describe('runQuiet', () => {
  const now = Date.parse('2026-12-10T11:32:10Z');

  it('a conversation a message just claimed is not quiet, though its last step is old', () => {
    // last step from the previous turn 45 minutes ago; the claim touched the row 1s ago
    expect(q.quietFor(now, at(now - 45 * MIN), at(now - 1000), 10 * MIN)).toBe(false);
  });

  it('a run silent in both its steps and its row is quiet', () => {
    expect(q.quietFor(now, at(now - 30 * MIN), at(now - 20 * MIN), 10 * MIN)).toBe(true);
  });

  it('a recent step keeps a run alive even when the row is old', () => {
    expect(q.quietFor(now, at(now - MIN), at(now - 60 * MIN), 10 * MIN)).toBe(false);
  });

  it('falls back to started_at when there is no step and no updated_at', () => {
    expect(q.quietFor(now, null, null, 10 * MIN, at(now - 2 * MIN))).toBe(false);
    expect(q.quietFor(now, null, null, 10 * MIN, at(now - 20 * MIN))).toBe(true);
  });

  it('with nothing to go by, the run counts as quiet', () => {
    expect(q.lastSignOfLife(null, undefined, null)).toBe(0);
    expect(q.quietFor(now, null, null, 10 * MIN)).toBe(true);
  });
});
