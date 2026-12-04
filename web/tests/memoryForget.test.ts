import { describe, expect, it } from 'vitest';

// forget_memory (A5): the target and its supersede descendants are
// scrubbed and tombstoned in one operation; the content is gone, the
// rows stay as 'forgotten'. Recall reads only 'active', so a forgotten
// line never surfaces again.
const tools = await import(new URL('../../supabase/functions/_shared/memoryTools.ts', import.meta.url).pathname);

interface Row { id: string; status: string; title: string; gist: string; body: string; topic_key: string | null; fingerprint: string | null; pinned: boolean; supersedes_id: string | null }

function fakeDb(seed: Row[]) {
  const rows = seed.map((r) => ({ ...r }));
  const matches = (filters: [string, string, unknown][]) => (r: Row) =>
    filters.every(([op, col, v]) => {
      const cell = (r as unknown as Record<string, unknown>)[col];
      if (op === 'eq') return cell === v;
      if (op === 'neq') return cell !== v;
      if (op === 'in') return (v as unknown[]).includes(cell);
      return true;
    });
  const db = {
    from: () => {
      const filters: [string, string, unknown][] = [];
      let update: Record<string, unknown> | null = null;
      const run = () => {
        if (update) {
          const hit = rows.filter(matches(filters));
          for (const r of hit) Object.assign(r, update);
          return { data: hit.map((r) => ({ id: r.id })), error: null };
        }
        return { data: rows.filter(matches(filters)), error: null };
      };
      const b: Record<string, unknown> = {
        select: () => b,
        update: (v: Record<string, unknown>) => { update = v; return b; },
        eq: (c: string, v: unknown) => { filters.push(['eq', c, v]); return b; },
        neq: (c: string, v: unknown) => { filters.push(['neq', c, v]); return b; },
        in: (c: string, v: unknown) => { filters.push(['in', c, v]); return b; },
        maybeSingle: () => {
          const { data } = run();
          return Promise.resolve({ data: (data as Row[])[0] ?? null, error: null });
        },
        then: (ok: (r: unknown) => unknown, no?: (e: unknown) => unknown) =>
          Promise.resolve(run()).then(ok, no),
      };
      return b;
    },
  };
  return { db, rows };
}

const actor = { agent: 'Test (MCP)', userId: 'user-1' };
const base = (over: Partial<Row>): Row => ({
  id: 'm1', status: 'active', title: '題', gist: '一行', body: '本文',
  topic_key: 'topic', fingerprint: 'fp', pinned: false, supersedes_id: null, ...over,
});

describe('forget_memory (A5)', () => {
  it('scrubs and tombstones the target and its supersede descendants', async () => {
    const { db, rows } = fakeDb([
      base({ id: 'm1' }),
      base({ id: 'm2', supersedes_id: 'm1', title: '題2' }),
      base({ id: 'm3', supersedes_id: 'm2', title: '題3' }),
      base({ id: 'other', title: '無関係' }),
    ]);
    const r = await tools.runMemoryTool(db, 'forget_memory', { memoryId: 'm1' }, actor);
    expect(r.ok).toBe(true);
    expect(r.data.forgotten).toBe(3);
    for (const id of ['m1', 'm2', 'm3']) {
      const row = rows.find((x) => x.id === id)!;
      expect(row.status).toBe('forgotten');
      expect(row.body).toBe('');
      expect(row.topic_key).toBeNull();
      expect(row.fingerprint).toBeNull();
    }
    expect(rows.find((x) => x.id === 'other')!.status).toBe('active');
  });

  it('is idempotent on an already-forgotten memory', async () => {
    const { db } = fakeDb([base({ id: 'm1', status: 'forgotten', body: '' })]);
    const r = await tools.runMemoryTool(db, 'forget_memory', { memoryId: 'm1' }, actor);
    expect(r).toMatchObject({ ok: true, data: { forgotten: 0, already: true } });
  });

  it('refuses a memory the caller cannot see', async () => {
    const { db } = fakeDb([]);
    const r = await tools.runMemoryTool(db, 'forget_memory', { memoryId: 'nope' }, actor);
    expect(r.ok).toBe(false);
  });
});
