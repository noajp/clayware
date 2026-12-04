import { describe, expect, it } from 'vitest';

const fit = await import(new URL('../../supabase/functions/_shared/toolResultFit.ts', import.meta.url).pathname);
const files = await import(new URL('../../supabase/functions/_shared/fileTools.ts', import.meta.url).pathname);
const ctxTools = await import(new URL('../../supabase/functions/_shared/contextTools.ts', import.meta.url).pathname);
const boardTools = await import(new URL('../../supabase/functions/_shared/boardTools.ts', import.meta.url).pathname);

const FILE_ID = '11111111-1111-4111-8111-111111111111';
const NOTE_ID = '22222222-2222-4222-8222-222222222222';

describe('toolResultFit (tools-03)', () => {
  it('passes JSON under the cap through unchanged', () => {
    const out = fit.fitToolResult({ ok: true, items: [1, 2, 3] }, 1000);
    expect(JSON.parse(out)).toEqual({ ok: true, items: [1, 2, 3] });
  });

  it('always returns valid JSON <= cap for arbitrarily large inputs, escaping and emoji', () => {
    const cases = [
      { text: 'あ'.repeat(50_000) },
      { text: '"quoted\nline"\t\\'.repeat(10_000) },
      { text: '🚀'.repeat(30_000) },
      Array.from({ length: 2000 }, (_, i) => ({ id: i, body: 'x'.repeat(40) })),
    ];
    for (const cap of [120, 500, 4000, 40_000]) {
      for (const sample of cases) {
        const out = fit.fitToolResult(sample, cap);
        expect(out.length).toBeLessThanOrEqual(cap);
        const parsed = JSON.parse(out);
        expect(parsed.truncated).toBe(true);
        expect(parsed.totalChars).toBeGreaterThan(cap);
        expect(typeof parsed.head).toBe('string');
      }
    }
  });

  it('keeps panel, conversation and element caps at 40,000 and readChars below cap', () => {
    for (const entry of ['panel', 'conversation', 'element']) {
      expect(fit.resultCapFor(entry)).toBe(40_000);
      expect(fit.readCharsFor(entry)).toBeLessThan(fit.resultCapFor(entry));
    }
  });

  it('keeps nextOffset and total before text in readFile even for 60,001-char files under element cap', async () => {
    const bigText = 'a'.repeat(60_001);
    const db = {
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: { id: FILE_ID, name: 'big.txt', mime_type: 'text/plain', path: 'p/big.txt', size: bigText.length, deleted_at: null },
              error: null,
            }),
          }),
        }),
      }),
      storage: {
        from: () => ({
          download: async () => ({ data: new Blob([bigText]), error: null }),
        }),
      },
    };
    const r = await files.runFileTool(db, 'readFile', { id: FILE_ID }, { readChars: fit.readCharsFor('element') });
    expect(r.ok).toBe(true);
    const keys = Object.keys(r.data);
    expect(keys.indexOf('nextOffset')).toBeLessThan(keys.indexOf('text'));
    expect(keys.indexOf('total')).toBeLessThan(keys.indexOf('text'));
    const fitted = fit.fitToolResult(r.data, fit.resultCapFor('element'));
    expect(fitted.length).toBeLessThanOrEqual(fit.resultCapFor('element'));
    const parsed = JSON.parse(fitted);
    expect(parsed.truncated).toBeUndefined();
    expect(parsed.nextOffset).toBe(fit.readCharsFor('element'));
    expect(parsed.total).toBe(60_001);
  });

  it('paginates readNote with offset / nextOffset / total', async () => {
    const bigHtml = `<p>${'b'.repeat(60_001)}</p>`;
    const db = {
      from: (table: string) => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => {
              if (table === 'notes') {
                return { data: { id: NOTE_ID, type: 'file', name: 'Long Note', parent_id: null, linked_object_id: null, created_at: '2026-01-01', updated_at: '2026-01-01' }, error: null };
              }
              return { data: { html: bigHtml, updated_at: '2026-01-01' }, error: null };
            },
          }),
        }),
      }),
    };
    const readChars = fit.readCharsFor('panel');
    const page1 = await ctxTools.runContextTool(db, 'readNote', { id: NOTE_ID }, { agent: 'test', userId: 'u1' }, null, readChars);
    expect(page1.ok).toBe(true);
    expect(page1.data.nextOffset).toBe(readChars);
    expect(page1.data.total).toBe(60_001);
    const page2 = await ctxTools.runContextTool(db, 'readNote', { id: NOTE_ID, offset: readChars }, { agent: 'test', userId: 'u1' }, null, readChars);
    expect(page2.ok).toBe(true);
    expect(page2.data.nextOffset).toBeNull();
    expect(page2.data.markdown.length).toBe(60_001 - readChars);
  });

  it('returns { items, nextOffset, total } in listElements data on the 51st item', async () => {
    const fifty = Array.from({ length: 50 }, (_, i) => ({ id: `e-${i}`, title: `Item ${i}` }));
    const chain: Record<string, unknown> = {};
    for (const m of ['select', 'order', 'range', 'eq', 'in', 'contains', 'is', 'gte', 'lte', 'lt', 'not']) {
      chain[m] = () => chain;
    }
    chain.then = (resolve: (v: unknown) => void) => resolve({ data: fifty, error: null, count: 51 });
    const db = { from: () => chain };
    const r = await boardTools.runBoardTool(db, 'listElements', {}, { agent: 'test', userId: 'u1' }, null);
    expect(r.ok).toBe(true);
    expect(r.data).toEqual({ items: fifty, nextOffset: 50, total: 51 });
    expect(r.meta).toEqual({ rows: 50, nextOffset: 50, total: 51 });
  });
});
