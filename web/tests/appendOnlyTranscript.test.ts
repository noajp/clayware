import { describe, expect, it } from 'vitest';

const loop = await import(new URL('../../supabase/functions/_shared/agentLoop.ts', import.meta.url).pathname);
const prefix = await import(new URL('../../supabase/functions/_shared/requestPrefix.ts', import.meta.url).pathname);
const chatReq = await import(new URL('../../supabase/functions/_shared/chatRequest.ts', import.meta.url).pathname);
const chatCtx = await import(new URL('../../supabase/functions/_shared/chatContext.ts', import.meta.url).pathname);
const turnMod = await import(new URL('../../supabase/functions/_shared/copilotTurn.ts', import.meta.url).pathname);
const imgs = await import(new URL('../../supabase/functions/_shared/toolResultImages.ts', import.meta.url).pathname);

describe('append-only transcript invariants (EVO-03)', () => {
  it('runLoop strictly appends messages across tool calls, max_tokens, and replyCheck', async () => {
    const sent: unknown[][] = [];
    const responses = [
      { content: [{ type: 'thinking', thinking: 'step1', signature: 'sig1' }, { type: 'tool_use', id: 't1', name: 'getElement', input: { id: '1' } }], stop_reason: 'tool_use', usage: {} },
      { content: [{ type: 'text', text: 'partial...' }], stop_reason: 'max_tokens', usage: {} },
      { content: [{ type: 'text', text: 'Option A or Option B. Which one?' }], stop_reason: 'end_turn', usage: {} },
      { content: [{ type: 'text', text: 'I recommend Option A.' }], stop_reason: 'end_turn', usage: {} },
    ];
    let i = 0;
    const state = { messages: [{ role: 'user', content: 'start' }], turns: 0, nudges: 0 };
    const out = await loop.runLoop(state, {
      callModel: async (msgs: unknown[]) => {
        sent.push(structuredClone(msgs));
        return responses[i++];
      },
      kindOf: () => 'board',
      needsApproval: () => false,
      execute: async () => ({ content: '{"ok":true}' }),
      onUsage: async () => {},
      replyCheck: (text: string) => (text.includes('Which one?') ? 'Recommend one.' : null),
      budgetExceeded: () => false,
      cancelled: async () => false,
    }, { maxTurnsThisCall: 10, maxTotalTurns: 20, deadline: Date.now() + 60_000 });

    expect(out.kind).toBe('finished');
    expect(sent).toHaveLength(4);
    for (let k = 0; k < sent.length - 1; k++) {
      expect(prefix.bindingBreaks({ messages: sent[k] }, { messages: sent[k + 1] })).toEqual([]);
      expect(prefix.thinkingChainIntact(sent[k], sent[k + 1])).toBe(true);
    }
  });

  it('frozen chat prefix produces zero binding breaks across view/date/tone/memory/connector changes', async () => {
    const turn1 = await turnMod.buildCopilotTurn({
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      userDb: {} as any, admin: null,
      context: { viewLabel: 'ボード', spaceId: 'sp1', today: '2026-12-04' },
      supabaseUrl: null, actor: { agent: 'Clayware Copilot', userId: 'u1' },
      tone: 'polite', memories: '# 記憶\n- 税込表示',
    });
    const frozenSystem = turn1.staticSystem;
    const frozenTools = turn1.toolParams;

    let messages: { role: string; content: unknown }[] = [{ role: 'user', content: '質問1' }];
    const d1 = chatCtx.buildTurnContextDelta({
      context: { viewLabel: 'ボード', spaceId: 'sp1', today: '2026-12-04' },
      tone: 'polite', memoriesText: '# 記憶\n- 税込表示', memoryIndexIds: ['m1'],
    });
    messages = chatCtx.appendTurnSystemMessage(messages, d1.deltaText);
    const req1 = chatReq.buildChatRequest({
      model: 'claude-sonnet-5-5', systemText: frozenSystem, tools: frozenTools, messages,
    });

    // Simulate slice round-trip via messagesJson + new message with changed view, date, tone & new deferred tool
    const wire = chatCtx.serializeMessagesWire([
      ...messages,
      { role: 'assistant', content: [{ type: 'thinking', thinking: 't1', signature: 's1' }, { type: 'text', text: '回答1' }] },
    ]);
    let messages2 = chatCtx.deserializeMessagesWire({ messagesJson: wire });
    messages2.push({ role: 'user', content: '質問2' });
    const d2 = chatCtx.buildTurnContextDelta({
      context: { viewLabel: 'カレンダー', spaceId: 'sp1', today: '2026-12-05' },
      tone: 'casual', announced: d1.nextAnnounced,
    });
    messages2 = chatCtx.appendTurnSystemMessage(messages2, d2.deltaText);
    const merged = chatCtx.mergeFrozenTools(frozenTools, [
      ...frozenTools,
      { name: 'new_connector__search', description: 'new', input_schema: { type: 'object' } },
    ]);
    const req2 = chatReq.buildChatRequest({
      model: 'claude-sonnet-5-5', systemText: frozenSystem, tools: merged.toolParams, messages: messages2,
    });

    expect(prefix.bindingBreaks(req1, req2)).toEqual([]);
    expect(prefix.thinkingChainIntact(req1.messages, req2.messages)).toBe(true);
  });

  it('preserves exact byte equality across storage-externalized image round-trip (tools-15 + EVO-03)', async () => {
    const map = new Map<string, Uint8Array>();
    const store = {
      put: async (path: string, bytes: Uint8Array) => { map.set(path, new Uint8Array(bytes)); return true; },
      get: async (path: string) => map.get(path) ?? null,
    };
    const imgData = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==';
    const m1 = [
      { role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: imgData } }, { type: 'text', text: '見て' }] },
      { role: 'assistant', content: [{ type: 'thinking', thinking: 't', signature: 'sig' }, { type: 'text', text: '確認しました' }] },
    ];
    const saved = await imgs.externalizeTranscriptImages(m1, store, 'space-1');
    const hydrated = await imgs.hydrateTranscriptImages(saved, store);
    const req1 = { system: [{ type: 'text', text: 's' }], tools: [], messages: m1 };
    const req2 = { system: [{ type: 'text', text: 's' }], tools: [], messages: [...hydrated, { role: 'user', content: '続き' }] };
    expect(prefix.bindingBreaks(req1, req2)).toEqual([]);
    expect(prefix.cacheBreaks(req1, req2)).toEqual([]);
  });
});
