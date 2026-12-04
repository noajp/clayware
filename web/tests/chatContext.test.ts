import { describe, expect, it } from 'vitest';

const ctxMod = await import(new URL('../../supabase/functions/_shared/chatContext.ts', import.meta.url).pathname);
const turnMod = await import(new URL('../../supabase/functions/_shared/copilotTurn.ts', import.meta.url).pathname);

describe('chatContext (chat-prefix-freeze + CUX-00 + chat-wire-stable)', () => {
  it('announces full context on first turn, nothing when unchanged, and only delta on change', () => {
    const first = ctxMod.buildTurnContextDelta({
      context: { viewLabel: 'ボード', spaceId: 'sp1', today: '2026-12-04' },
      tone: 'polite',
      connectorsSection: '# この Space の連携\n- Gmail',
      connectorsIndex: 'gmail_search(q)',
      memoriesText: '# 記憶\n- 税込表示',
      memoryIndexIds: ['m1'],
      memoryBodyIds: ['m1'],
    });
    expect(first.deltaText).toContain('現在のビュー: ボード');
    expect(first.deltaText).toContain('ユーザーの業務日付: 2026-12-04');
    expect(first.deltaText).toContain('敬語');
    expect(first.deltaText).toContain('Gmail');
    expect(first.deltaText).toContain('税込表示');

    // Same turn inputs → empty delta
    const second = ctxMod.buildTurnContextDelta({
      context: { viewLabel: 'ボード', spaceId: 'sp1', today: '2026-12-04' },
      tone: 'polite',
      connectorsSection: '# この Space の連携\n- Gmail',
      connectorsIndex: 'gmail_search(q)',
      memoriesText: '# 記憶\n- 税込表示',
      memoryIndexIds: ['m1'],
      memoryBodyIds: ['m1'],
      announced: first.nextAnnounced,
    });
    expect(second.deltaText).toBeNull();

    // Tone changes only → emits only tone section
    const third = ctxMod.buildTurnContextDelta({
      context: { viewLabel: 'ボード', spaceId: 'sp1', today: '2026-12-04' },
      tone: 'casual',
      connectorsSection: '# この Space の連携\n- Gmail',
      connectorsIndex: 'gmail_search(q)',
      announced: second.nextAnnounced,
    });
    expect(third.deltaText).toContain('ためぐち');
    expect(third.deltaText).not.toContain('現在のビュー');
    expect(third.deltaText).not.toContain('Gmail');
  });

  it('merges frozen tools keeping original entries untouched, deferring new ones, and flagging removed ones', () => {
    const frozen = [
      { type: 'tool_search_tool_bm25_20251119', name: 'tool_search' },
      { name: 'listElements', description: 'v1 desc', input_schema: { type: 'object' } },
      { name: 'gmail__search', description: 'old', input_schema: { type: 'object' }, defer_loading: true },
    ];
    const live = [
      { type: 'tool_search_tool_bm25_20251119', name: 'tool_search' },
      { name: 'listElements', description: 'v2 changed desc', input_schema: { type: 'object' } },
      { name: 'slack__post', description: 'new tool', input_schema: { type: 'object' } },
    ];
    const merged = ctxMod.mergeFrozenTools(frozen, live);
    // Original frozen entry description preserved unchanged
    expect(merged.toolParams[1].description).toBe('v1 desc');
    // Removed tool stays in frozen prefix and is reported unavailable
    expect(merged.toolParams[2].name).toBe('gmail__search');
    expect(merged.unavailableNames.has('gmail__search')).toBe(true);
    // New tool appended with defer_loading: true
    expect(merged.addedNames).toEqual(['slack__post']);
    expect(merged.toolParams[3]).toMatchObject({ name: 'slack__post', defer_loading: true });
  });

  it('refuses unavailable frozen tools in buildCopilotTurn before approval or catalog dispatch', async () => {
    const turn = await turnMod.buildCopilotTurn({
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      userDb: {} as any,
      admin: null,
      context: { today: '2026-12-04' },
      supabaseUrl: null,
      actor: { agent: 'Clayware Copilot', userId: 'u1' },
      unavailableTools: new Set(['gmail__send']),
    });
    expect(turn.kindOf('gmail__send')).toBe('board');
    expect(turn.needsApproval({ id: 'c1', name: 'gmail__send', input: {} })).toBe(false);
    const res = await turn.execute({ id: 'c1', name: 'gmail__send', input: {} });
    expect(res.is_error).toBe(true);
    expect(res.content).toContain('今は使えません');
  });

  it('preserves exact wire JSON key ordering across messagesJson round-trip (chat-wire-stable)', () => {
    const msgs = [
      { role: 'user', content: 'hi' },
      { role: 'assistant', content: [{ type: 'tool_use', id: 'tu1', name: 'createElement', input: { z: 1, a: 2, m: 3 } }] },
    ];
    const raw = ctxMod.serializeMessagesWire(msgs);
    const back = ctxMod.deserializeMessagesWire({ messagesJson: raw, messages: [] });
    expect(JSON.stringify(back)).toBe(raw);
    expect(Object.keys((back[1].content as { input: Record<string, unknown> }[])[0].input)).toEqual(['z', 'a', 'm']);
  });

  it('strips NUL bytes at ingestion time without touching clean strings', () => {
    expect(ctxMod.stripNulText('hello\u0000world')).toBe('helloworld');
    expect(ctxMod.stripNulText('clean')).toBe('clean');
  });

  it('flags idle runs frozen on older toolsetVersion for retirement', () => {
    expect(ctxMod.shouldRetireFrozenRun(0, 1)).toBe(true);
    expect(ctxMod.shouldRetireFrozenRun(1, 1)).toBe(false);
    expect(ctxMod.shouldRetireFrozenRun(undefined, 1)).toBe(false);
  });
});
