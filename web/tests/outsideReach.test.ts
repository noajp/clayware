import { describe, expect, it } from 'vitest';
import { markdownToHtml as webMarkdownToHtml } from '@/Function/shared/markdownHtml';

// Notes an agent writes (supabase/functions/_shared/noteTools.ts) go through
// a copy of the app's Markdown → Note HTML. The copy must give what the app
// gives, or a Note written from outside opens differently in the editor.
const fnMd = await import(new URL('../../supabase/functions/_shared/noteMarkdown.ts', import.meta.url).pathname);
const noteTools = await import(new URL('../../supabase/functions/_shared/noteTools.ts', import.meta.url).pathname);

const SAMPLES = [
  '# シナリオ\n\n会社：**架空**の商社（従業員 40 名）。\n\n- C1 請求書を *月末* に締める\n- C2 `CSV` を取り込む\n  - 入れ子\n\n1. 一つ目\n2. 二つ目',
  '- [ ] 未着手\n- [x] 済み\n\n> 引用\n\n---\n\n```ts\nconst a = 1 < 2;\n```',
  '| 条件 | 結果 |\n|---|---|\n| C1 | ◎ |\n| C2 | △ <script> |\n\n[リンク](https://example.com) と ~~取り消し~~',
  '',
];

describe('the Note Markdown copy', () => {
  it('gives the same HTML as the app', () => {
    for (const md of SAMPLES) expect(fnMd.markdownToHtml(md)).toBe(webMarkdownToHtml(md));
  });

  it('replaces, or appends after what is there', () => {
    expect(noteTools.nextNoteHtml('<p>old</p>', 'new', 'replace')).toBe('<p>new</p>');
    expect(noteTools.nextNoteHtml('<p>old</p>', 'new', 'append')).toBe('<p>old</p><p>new</p>');
    expect(noteTools.nextNoteHtml('', 'new', 'append')).toBe('<p>new</p>');
  });
});

describe('Element progress from outside', async () => {
  const board = await import(new URL('../../supabase/functions/_shared/activity/boardTools.ts', import.meta.url).pathname);
  it('takes a whole percent 0–100, or null to clear', () => {
    expect(board.progressOf(42.4)).toEqual({ ok: true, value: 42 });
    expect(board.progressOf('70')).toEqual({ ok: true, value: 70 });
    expect(board.progressOf(null)).toEqual({ ok: true, value: null });
    expect(board.progressOf(101).ok).toBe(false);
    expect(board.progressOf('x').ok).toBe(false);
    expect(board.normalizeStatusPatch({ status: 'done', progress: 40 }).progress).toBe(100);
  });
});
