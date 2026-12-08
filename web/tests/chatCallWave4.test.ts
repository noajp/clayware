import { describe, expect, it } from 'vitest';

const chatReqMod = await import(new URL('../../supabase/functions/_shared/chatRequest.ts', import.meta.url).pathname);
const pricingMod = await import(new URL('../../supabase/functions/_shared/aiPricing.ts', import.meta.url).pathname);
const sessionMod = await import(new URL('../../supabase/functions/_shared/copilotSession.ts', import.meta.url).pathname);
const attachMod = await import(new URL('../../supabase/functions/_shared/attachments.ts', import.meta.url).pathname);
const loopMod = await import(new URL('../../supabase/functions/_shared/agentLoop.ts', import.meta.url).pathname);

describe('Wave 4.3 chat-call', () => {
  describe('chat-thinking-binding Stage B', () => {
    it('prefers drop_block when allowed, else strips from 0 if system/same-role exist or from error index', () => {
      const msgs = [
        { role: 'user', content: 'hi' },
        { role: 'assistant', content: [{ type: 'thinking', thinking: 'a', signature: 's1' }, { type: 'text', text: 'ok' }] },
        { role: 'user', content: 'next' },
        { role: 'assistant', content: [{ type: 'thinking', thinking: 'b', signature: 's2' }, { type: 'text', text: 'done' }] },
      ];
      const r1 = chatReqMod.recoverThinkingBinding(msgs, 'messages[3] bound to a different conversation', {
        hasSystemMsgs: false, hasSameRoleRuns: false, canUseDropBlock: true,
      });
      expect(r1.mode).toBe('drop_block');
      expect(r1.thinkingDrop).toBe(true);

      const r2 = chatReqMod.recoverThinkingBinding(msgs, 'messages[3] bound to a different conversation', {
        hasSystemMsgs: false, hasSameRoleRuns: false, canUseDropBlock: false,
      });
      expect(r2.mode).toBe('strip');
      expect(r2.thinkingStrippedFrom).toBe(3);
      expect(r2.messages[1].content.some((b: { type: string }) => b.type === 'thinking')).toBe(true);
      expect(r2.messages[3].content.some((b: { type: string }) => b.type === 'thinking')).toBe(false);

      const r3 = chatReqMod.recoverThinkingBinding(msgs, 'messages[3] mismatch', {
        hasSystemMsgs: true, hasSameRoleRuns: false, canUseDropBlock: false,
      });
      expect(r3.mode).toBe('strip');
      expect(r3.thinkingStrippedFrom).toBe(0);
      expect(r3.messages[1].content.some((b: { type: string }) => b.type === 'thinking')).toBe(false);
    });
  });

  describe('chat-media-file-ids', () => {
    it('emits file-id PDF document block when uploaded, keeping existing base64 fallback intact', () => {
      const uploaded = attachMod.requestContent(
        {
          role: 'user',
          content: 'PDF 読んで',
          attachments: [{ name: 'spec.pdf', mediaType: 'application/pdf', data: 'JVBERi0xLjQ=' }],
        },
        { 0: 'file_01ABCxyz' },
      );
      expect(Array.isArray(uploaded)).toBe(true);
      expect(uploaded[0]).toEqual({
        type: 'document',
        title: 'spec.pdf',
        source: { type: 'file', file_id: 'file_01ABCxyz' },
      });

      const fallback = attachMod.requestContent({
        role: 'user',
        content: 'PDF 読んで',
        attachments: [{ name: 'spec.pdf', mediaType: 'application/pdf', data: 'JVBERi0xLjQ=' }],
      });
      expect(fallback[0]).toEqual({
        type: 'document',
        title: 'spec.pdf',
        source: { type: 'base64', media_type: 'application/pdf', data: 'JVBERi0xLjQ=' },
      });
    });
  });

  describe('chat-compaction', () => {
    it('adds compact_20260112 at 150k and beta when enableCompaction is true', () => {
      const req = chatReqMod.buildChatRequest({
        model: 'claude-sonnet-5-5',
        maxTokens: 16000,
        systemText: 'sys',
        tools: [],
        messages: [{ role: 'user', content: 'hello' }],
        enableCompaction: true,
      });
      expect(req.betas).toContain(chatReqMod.CHAT_COMPACT_BETA);
      expect(req.context_management?.edits?.[0]).toMatchObject({
        type: 'compact_20260112',
        trigger: { type: 'input_tokens', value: 150_000 },
        pause_after_compaction: true,
      });
    });

    it('runLoop continues when stop_reason is compaction with no tool calls, preserving compaction block', async () => {
      const state = { messages: [{ role: 'user', content: 'long task' }], turns: 0, nudges: 0, revisions: 0 };
      let calls = 0;
      const out = await loopMod.runLoop(state, {
        callModel: async () => {
          calls += 1;
          if (calls === 1) {
            return {
              content: [{ type: 'compaction', content: 'summary of context', encrypted_content: 'enc123' }],
              stop_reason: 'compaction',
              usage: { input_tokens: 160000, output_tokens: 500 },
            };
          }
          return {
            content: [{ type: 'text', text: '続けます、完了しました。' }],
            stop_reason: 'end_turn',
            usage: { input_tokens: 2000, output_tokens: 50 },
          };
        },
        kindOf: () => 'read',
        execute: async () => ({ content: '{}' }),
        onUsage: async () => {},
        afterTurn: async () => {},
        budgetExceeded: () => false,
        cancelled: async () => false,
      }, { maxTurnsThisCall: 5, maxTotalTurns: 5 });
      expect(out.kind).toBe('finished');
      expect(calls).toBe(2);
      expect(state.messages[1].content[0]).toMatchObject({ type: 'compaction', encrypted_content: 'enc123' });
    });
  });

  describe('chat-progress-notes', () => {
    it('emits thinking.display=updates on Sonnet/Opus but omits it on Haiku 5.5', () => {
      expect(pricingMod.supportsThinkingUpdates('claude-sonnet-5-5')).toBe(true);
      expect(pricingMod.supportsThinkingUpdates('claude-opus-5-5')).toBe(true);
      expect(pricingMod.supportsThinkingUpdates('claude-haiku-5-5')).toBe(false);

      const sonnet = chatReqMod.buildChatRequest({
        model: 'claude-sonnet-5-5',
        maxTokens: 16000,
        systemText: 'sys',
        tools: [],
        messages: [{ role: 'user', content: 'hi' }],
        thinkingDisplay: 'updates',
      });
      expect(sonnet.thinking).toEqual({ type: 'adaptive', display: 'updates' });
      expect(sonnet.betas).toContain(chatReqMod.THINKING_UPDATES_BETA);

      const haiku = chatReqMod.buildChatRequest({
        model: 'claude-haiku-5-5',
        maxTokens: 16000,
        systemText: 'sys',
        tools: [],
        messages: [{ role: 'user', content: 'hi' }],
        thinkingDisplay: 'updates',
      });
      expect(haiku.thinking).toEqual({ type: 'adaptive' });
      expect(haiku.betas).not.toContain(chatReqMod.THINKING_UPDATES_BETA);
    });
  });

  describe('chat-effort-toggle', () => {
    it('emits an empty-content system output_config message only when effort changes and adds beta', () => {
      expect(chatReqMod.buildEffortChangeMessage(undefined, 'medium')).toBeNull();
      const toHigh = chatReqMod.buildEffortChangeMessage(undefined, 'high');
      expect(toHigh).toEqual({ role: 'system', content: [], output_config: { effort: 'high' } });
      expect(chatReqMod.buildEffortChangeMessage('high', 'high')).toBeNull();
      const backMed = chatReqMod.buildEffortChangeMessage('high', 'medium');
      expect(backMed).toEqual({ role: 'system', content: [], output_config: { effort: 'medium' } });

      const req = chatReqMod.buildChatRequest({
        model: 'claude-sonnet-5-5',
        maxTokens: 16000,
        systemText: 'sys',
        tools: [],
        messages: [toHigh, { role: 'user', content: 'deep analysis' }],
      });
      expect(req.betas).toContain(chatReqMod.MID_OUTPUT_CONFIG_BETA);
      expect(req.output_config).toEqual({ effort: 'medium' });
    });
  });

  describe('chat-model-choice & pricing', () => {
    it('prices claude-fable-5-2 and exposes 1M context window for all models', () => {
      expect(pricingMod.priceOfModel('claude-fable-5-2')).toEqual({ input: 8, output: 40, cacheRead: 0.2 });
      expect(pricingMod.contextWindowOf('claude-sonnet-5-5')).toBe(1_000_000);
      expect(pricingMod.contextWindowOf('claude-opus-5-5')).toBe(1_000_000);
      expect(pricingMod.contextWindowOf('claude-haiku-5-5')).toBe(1_000_000);
      expect(pricingMod.contextWindowOf('claude-fable-5-2')).toBe(1_000_000);
    });
  });

  describe('chat-rewind', () => {
    it('cuts transcript right before the Nth genuine person message and rejects cuts at/before compaction', () => {
      const msgs = [
        { role: 'user', content: 'first' },
        { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'listElements', input: {} }] },
        { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: '[]' }] },
        { role: 'assistant', content: [{ type: 'text', text: 'a1' }] },
        { role: 'system', content: [], output_config: { effort: 'high' } },
        { role: 'user', content: 'second' },
        { role: 'assistant', content: [{ type: 'text', text: 'a2' }] },
      ];
      const cut = sessionMod.cutTranscriptAtPersonMessage(msgs, 1);
      expect(cut).toHaveLength(4);
      expect(cut[3]).toEqual({ role: 'assistant', content: [{ type: 'text', text: 'a1' }] });

      const compacted = [
        { role: 'user', content: 'first' },
        { role: 'assistant', content: [{ type: 'compaction', content: 'sum' }] },
        { role: 'user', content: 'second' },
      ];
      expect(sessionMod.cutTranscriptAtPersonMessage(compacted, 0)).toBeNull();
      expect(sessionMod.cutTranscriptAtPersonMessage(compacted, 1)).toHaveLength(2);
    });
  });

  describe('chat-context-meter', () => {
    it('carries usage and effort on resumedAssistantMessage', () => {
      const m = sessionMod.resumedAssistantMessage({
        text: 'done',
        usage: { contextTokens: 42000, compactAt: 150000, costUsd: 0.03, compacted: true },
        effort: 'high',
      });
      expect(m.usage).toEqual({ contextTokens: 42000, compactAt: 150000, costUsd: 0.03, compacted: true });
      expect(m.effort).toBe('high');
    });
  });

  describe('chat-turn-reminder', () => {
    it('injects clear_at reminder via afterToolResults without breaking role ordering', async () => {
      expect(chatReqMod.canAppendAfter([{ role: 'user', content: 'x' }], 'system')).toBe(true);
      expect(chatReqMod.canAppendAfter([{ role: 'user', content: 'x' }, { role: 'assistant', content: 'y' }], 'system')).toBe(false);

      const rem = chatReqMod.buildTurnReminderMessage('残り3回です', true);
      expect(rem).toEqual({ role: 'system', clear_at: 'next_user_message', content: '残り3回です' });

      const req = chatReqMod.buildChatRequest({
        model: 'claude-sonnet-5-5',
        maxTokens: 16000,
        systemText: 'sys',
        tools: [],
        messages: [{ role: 'user', content: 'hi' }, rem],
      });
      expect(req.betas).toContain(chatReqMod.CLEAR_AT_SYSTEM_BETA);

      const state = { messages: [{ role: 'user', content: 'work' }], turns: 0, nudges: 0, revisions: 0 };
      let callCount = 0;
      const out = await loopMod.runLoop(state, {
        callModel: async () => {
          callCount += 1;
          if (callCount === 1) {
            return {
              content: [{ type: 'tool_use', id: 'c1', name: 'read', input: {} }],
              stop_reason: 'tool_use',
              usage: {},
            };
          }
          return { content: [{ type: 'text', text: 'finished' }], stop_reason: 'end_turn', usage: {} };
        },
        kindOf: () => 'read',
        execute: async () => ({ content: '{"ok":true}' }),
        onUsage: async () => {},
        afterTurn: async () => {},
        budgetExceeded: () => false,
        cancelled: async () => false,
        afterToolResults: ({ silentToolTurns }: { silentToolTurns: number }) =>
          silentToolTurns === 1 ? chatReqMod.buildTurnReminderMessage('一言伝えて', true) : null,
      }, { maxTurnsThisCall: 5, maxTotalTurns: 5 });
      expect(out.kind).toBe('finished');
      expect(state.messages.some((m: { role: string; clear_at?: string }) => m.role === 'system' && m.clear_at === 'next_user_message')).toBe(true);
    });
  });
});
