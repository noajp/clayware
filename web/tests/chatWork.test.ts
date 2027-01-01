import { describe, expect, it } from 'vitest';
import { chatDisplayOf, groupRows } from '@/ActivitySpace/action/chat/chatModel';
import { workOfChat } from '@/hooks/useAiConversations';

const { chatWorkSection } = await import(new URL('../../supabase/functions/_shared/chatWork.ts', import.meta.url).pathname);

describe('what a chat is about', () => {
  it('is its Portfolio, its Object or nothing', () => {
    expect(workOfChat({ portfolio_id: 'p', object_id: null })).toEqual({ kind: 'portfolio', id: 'p' });
    expect(workOfChat({ portfolio_id: null, object_id: 'o' })).toEqual({ kind: 'object', id: 'o' });
    expect(workOfChat({})).toBeNull();
  });

  it('the Agent is told which one, and told when it was taken away', () => {
    const told = chatWorkSection({ kind: 'object', id: 'o-1', name: '試作\n機' });
    expect(told).toContain('Object');
    expect(told).toContain('「試作 機」（id: o-1）');
    expect(chatWorkSection(null)).toBe('');
    const gone = chatWorkSection(null, `# いまのAI\n\n${told}`);
    expect(gone).toContain('引き継がない');
    // Said once: the same words stand at every later turn.
    expect(chatWorkSection(null, gone)).toBe(gone);
  });
});

describe('how the chat list stands', () => {
  it('a kept display is read, and anything else is the default', () => {
    const plain = { grouping: 'none', ordering: 'recent', preview: true, time: true };
    expect(chatDisplayOf(null)).toEqual(plain);
    expect(chatDisplayOf({ grouping: 'nonsense', ordering: 3, preview: 'x' })).toEqual(plain);
    expect(chatDisplayOf({ grouping: 'work', ordering: 'name', time: false })).toEqual({ grouping: 'work', ordering: 'name', preview: true, time: false });
  });

  it('groups stand where their first row does, and the rest comes last', () => {
    const rows = [{ k: null, n: 1 }, { k: 'b', n: 2 }, { k: 'a', n: 3 }, { k: 'b', n: 4 }];
    expect(groupRows(rows, (r) => r.k).map((g) => [g.key, g.rows.map((r) => r.n)])).toEqual([['b', [2, 4]], ['a', [3]], [null, [1]]]);
  });
});
