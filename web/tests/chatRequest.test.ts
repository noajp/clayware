import { describe, expect, it } from 'vitest';

const reqMod = await import(new URL('../../supabase/functions/_shared/chatRequest.ts', import.meta.url).pathname);

describe('chatRequest (chat-request-v2 + Stage A)', () => {
  const sampleMessages = [
    { role: 'user', content: '最初の質問' },
    { role: 'system', content: '# 現在の文脈\nSpace: s1' },
    { role: 'assistant', content: [{ type: 'thinking', thinking: 'hmm', signature: 'sig1' }, { type: 'text', text: '回答1' }] },
    { role: 'user', content: '次の質問' },
  ];

  it('normalizes wire messages idempotently without mutating input', () => {
    const copy = structuredClone(sampleMessages);
    const once = reqMod.normalizeMessagesForWire(sampleMessages);
    const twice = reqMod.normalizeMessagesForWire(once);
    expect(sampleMessages).toEqual(copy);
    expect(JSON.stringify(twice)).toBe(JSON.stringify(once));
    expect(once[0].content).toEqual([{ type: 'text', text: '最初の質問' }]);
    expect(once[1].content).toEqual([{ type: 'text', text: '# 現在の文脈\nSpace: s1' }]);
  });

  it('places read point before last assistant message and keeps total breakpoints <= 4', () => {
    const req = reqMod.buildChatRequest({
      model: 'claude-sonnet-5-5',
      systemText: 'static prompt',
      tools: [{ name: 't1', input_schema: { type: 'object' }, cache_control: { type: 'ephemeral' } }],
      messages: sampleMessages,
      callState: { lastMessageId: 'msg_prev' },
    });
    expect(reqMod.countCacheBreakpoints(req)).toBeLessThanOrEqual(4);
    expect(reqMod.countCacheBreakpoints(req)).toBe(3); // system + readPoint + top-level auto
    // Per-tool breakpoint stripped so system covers tools
    expect(req.tools[0].cache_control).toBeUndefined();
    // Read point sits on message index 1 (right before last assistant at index 2)
    expect(req.messages[1].content[0].cache_control).toEqual({ type: 'ephemeral' });
    expect(req.output_config).toEqual({ effort: 'medium' });
    expect(req.thinking).toEqual({ type: 'adaptive' });
    expect(req.diagnostics).toEqual({ previous_message_id: 'msg_prev' });
    expect(req.betas).toContain(reqMod.THINKING_BINDING_BETA);
  });

  it('keeps the shared prefix (tools + system) for 1h and the history for 5m', () => {
    const req = reqMod.buildChatRequest({
      model: 'claude-sonnet-5-5',
      systemText: 'static prompt',
      tools: [{ name: 't1', input_schema: { type: 'object' } }],
      messages: sampleMessages,
    });
    // A turn that comes back after 5m still reads the prefix shared by every conversation.
    expect(req.system[0].cache_control).toEqual({ type: 'ephemeral', ttl: '1h' });
    // The history breakpoints stay on the default 5m, and come after the 1h one as the API requires.
    expect(req.messages[1].content[0].cache_control).toEqual({ type: 'ephemeral' });
    expect(req.cache_control).toEqual({ type: 'ephemeral' });
  });

  it('drops only the ttl when the API rejects it, keeping the prefix breakpoint', () => {
    expect(reqMod.classifyChatError('400 {"type":"invalid_request_error","message":"system.0.cache_control.ttl: Extra inputs are not permitted"}')).toEqual({
      kind: 'feature_rejected',
      feature: 'cache_ttl',
    });
    const req = reqMod.buildChatRequest({
      model: 'claude-sonnet-5-5',
      systemText: 'static prompt',
      tools: [],
      messages: sampleMessages,
      callState: { disabled: ['cache_ttl'] },
    });
    expect(req.system[0].cache_control).toEqual({ type: 'ephemeral' });
    expect(req.cache_control).toEqual({ type: 'ephemeral' });
  });

  it('disables only the specific 400-rejected feature while keeping requiredBetas', () => {
    const req = reqMod.buildChatRequest({
      model: 'claude-sonnet-5-5',
      systemText: 'static',
      tools: [],
      messages: sampleMessages,
      callState: {
        requiredBetas: ['compact-2026-01-12'],
        disabled: ['diagnostics', `beta:${reqMod.THINKING_BINDING_BETA}`],
      },
    });
    expect(req.diagnostics).toBeUndefined();
    expect(req.betas).toEqual(['compact-2026-01-12']);
    expect(req.cache_control).toEqual({ type: 'ephemeral' });
    expect(req.output_config).toEqual({ effort: 'medium' });
  });

  it('classifies 400 errors cleanly by category', () => {
    expect(reqMod.classifyChatError('400 thinking block is bound to a different conversation')).toEqual({ kind: 'thinking_binding' });
    expect(reqMod.classifyChatError('400 container expired or not found')).toEqual({ kind: 'container' });
    expect(reqMod.classifyChatError("400 role 'system' is not supported for this model")).toEqual({ kind: 'system_role' });
    expect(reqMod.classifyChatError('400 Unexpected value(s) `thinking-binding-controls-2026-08-01` for the `anthropic-beta` header')).toEqual({
      kind: 'feature_rejected',
      feature: 'beta:thinking-binding-controls-2026-08-01',
    });
    expect(reqMod.classifyChatError('400 {"type":"invalid_request_error","message":"Extra inputs are not permitted: diagnostics"}')).toEqual({
      kind: 'feature_rejected',
      feature: 'diagnostics',
    });
    expect(reqMod.classifyChatError('400 invalid base64 attachment')).toEqual({ kind: 'other' });
  });

  it('extracts cache_miss_reason and input_transformations from stream events', () => {
    const d1 = reqMod.extractStreamDiagnostics({
      type: 'message_start',
      message: {
        diagnostics: { cache_miss_reason: 'system_changed' },
        input_transformations: [{ type: 'thinking_mismatch_allowed', path: 'messages[2].content[0]', reason: 'system_rerendered' }],
      },
    });
    expect(d1.cacheMissReason).toBe('system_changed');
    expect(d1.inputTransformations).toEqual({
      count: 1,
      firstPath: 'messages[2].content[0]',
      reason: 'system_rerendered',
    });
  });

  it('maps refusal stop_details categories to actionable Japanese notes', () => {
    expect(reqMod.chatRefusalNote('reasoning_extraction')).toContain('推論');
    expect(reqMod.chatRefusalNote('general_harms')).toContain('言い換える');
    expect(reqMod.chatRefusalNote('cyber')).toContain('セキュリティ');
    expect(reqMod.chatRefusalNote(null)).toContain('断った');
  });
});
