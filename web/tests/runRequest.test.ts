import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const runReq = await import(new URL('../../supabase/functions/_shared/runRequest.ts', import.meta.url).pathname);
const loop = await import(new URL('../../supabase/functions/_shared/agentLoop.ts', import.meta.url).pathname);
const chatReq = await import(new URL('../../supabase/functions/_shared/chatRequest.ts', import.meta.url).pathname);

describe('runRequest (run-request-freeze + run-tail-cache)', () => {
  it('builds model-aware context editing triggers (Haiku 90K, Sonnet/Opus 300K) and excludes memory/harness tools', () => {
    const haiku = runReq.buildClearToolUsesConfig('claude-haiku-5-5');
    expect(haiku.edits[0].trigger.value).toBe(90_000);
    expect(haiku.edits[0].clear_at_least.value).toBe(20_000);
    expect(haiku.edits[0].exclude_tools).toContain('recall_memory');
    expect(haiku.edits[0].exclude_tools).toContain('readHarness');

    const sonnet = runReq.buildClearToolUsesConfig('claude-sonnet-5-5');
    expect(sonnet.edits[0].trigger.value).toBe(300_000);
    expect(sonnet.edits[0].clear_at_least.value).toBe(50_000);
  });

  it('includes top-level cache_control, system breakpoint, and explicit read point when assistant turn exceeds 20 blocks', () => {
    const snap = runReq.createRunRequestSnapshot({
      model: 'claude-sonnet-5-5',
      systemText: 'Element prompt',
      serverTools: [{ type: 'web_search_20260209', name: 'web_search', max_uses: 15 }],
      effort: 'medium',
      enableContextEditing: true,
    });
    const bigAssistantBlocks = Array.from({ length: 22 }, (_, i) => ({ type: 'text', text: `b${i}` }));
    const { body } = runReq.buildRunRequest(snap, {
      model: 'claude-sonnet-5-5',
      toolParams: [{ name: 'getElement', input_schema: { type: 'object' }, cache_control: { type: 'ephemeral' } }],
      messages: [
        { role: 'user', content: 'start' },
        { role: 'assistant', content: bigAssistantBlocks },
        { role: 'user', content: 'continue' },
      ],
      lastMessageId: 'msg_1',
      includeDiagnostics: true,
    });
    expect(body.cache_control).toEqual({ type: 'ephemeral' });
    expect(body.system[0].cache_control).toEqual({ type: 'ephemeral' });
    expect(body.tools[1].cache_control).toBeUndefined();
    // Explicit read point added on message 0 because assistant turn had >20 blocks
    expect(body.messages[0].content[0].cache_control).toEqual({ type: 'ephemeral' });
    expect(body.diagnostics).toEqual({ previous_message_id: 'msg_1' });
  });

  it('retries with baseline ONLY on turn 0 feature/beta 400 errors, never on turn>0 or balance/thinking errors', () => {
    const snap = runReq.createRunRequestSnapshot({
      model: 'claude-sonnet-5-5',
      systemText: 'sys',
      effort: 'medium',
      enableContextEditing: true,
    });
    expect(runReq.shouldRetryRunWithBaseline('400 Extra inputs are not permitted: cache_control', false, snap)).toBe(true);
    expect(runReq.shouldRetryRunWithBaseline('400 Extra inputs are not permitted: cache_control', true, snap)).toBe(false);
    expect(runReq.shouldRetryRunWithBaseline('400 Your credit balance is too low', false, snap)).toBe(false);
    expect(runReq.shouldRetryRunWithBaseline('400 thinking block is bound to a different conversation', false, snap)).toBe(false);
  });

  it('wires all 5 non-chat drivers through callRunModel with no inline beta.messages.create literals left', () => {
    const root = resolve(process.cwd(), '..');
    const files = [
      'supabase/functions/run-agent/index.ts',
      'supabase/functions/run-agent/clay/execute.ts',
      'supabase/functions/run-agent/clay/drivers/draft.ts',
      'supabase/functions/run-agent/clay/drivers/promote.ts',
      'supabase/functions/run-agent/clay/drivers/heartbeat.ts',
    ];
    for (const rel of files) {
      const src = readFileSync(resolve(root, rel), 'utf8');
      expect(src, `${rel} should use callRunModel`).toContain('callRunModel(');
      expect(src, `${rel} should not inline beta.messages.create`).not.toContain('beta.messages.create(');
    }
  });

  it('builds a zero-cost countTokens audit payload with strict block_binding (EVO-09)', () => {
    const audit = chatReq.buildCountTokensAuditRequest({
      model: 'claude-sonnet-5-5',
      systemText: 'static',
      tools: [],
      messages: [{ role: 'user', content: 'hello' }],
    });
    expect(audit.thinking.block_binding.prefix_mismatch_behavior).toBe('error');
    expect(audit.betas).toContain(chatReq.THINKING_BINDING_BETA);
  });
});

describe('run-slice-guard (verifier deadline protection)', () => {
  it('defers verification cleanly to next slice instead of skipping verify when remaining time < minVerifyMs', async () => {
    let verifyCalled = 0;
    const state = { messages: [{ role: 'user', content: 'do work' }], turns: 0, nudges: 0 };
    const out = await loop.runLoop(state, {
      callModel: async () => ({
        content: [{ type: 'tool_use', id: 'fin1', name: 'finish', input: { outcome: 'completed', summary: 'done', message: 'done' } }],
        stop_reason: 'tool_use',
        usage: {},
      }),
      kindOf: (n: string) => (n === 'finish' ? 'finish' : 'board'),
      needsApproval: () => false,
      execute: async () => ({ content: 'recorded', finish: { outcome: 'completed', summary: 'done', message: 'done' } }),
      verify: async () => { verifyCalled++; return { pass: true, gaps: [] }; },
      onUsage: async () => {},
      budgetExceeded: () => false,
      cancelled: async () => false,
    }, { maxTurnsThisCall: 5, maxTotalTurns: 20, deadline: 100_000, minVerifyMs: 30_000, now: () => 85_000 });

    expect(out.kind).toBe('yield');
    expect(verifyCalled).toBe(0);
    // Append-only: finish tool_use got a matching retryable tool_result so next slice is valid
    const last = state.messages[state.messages.length - 1] as unknown as { role: string; content: { tool_use_id: string; is_error: boolean }[] };
    expect(last.role).toBe('user');
    expect(last.content[0].tool_use_id).toBe('fin1');
    expect(last.content[0].is_error).toBe(true);
  });

  it('yields cleanly if verify itself throws a slice-deadline abort instead of silently passing', async () => {
    let now = 50_000;
    const state = { messages: [{ role: 'user', content: 'do work' }], turns: 0, nudges: 0 };
    const out = await loop.runLoop(state, {
      callModel: async () => ({
        content: [{ type: 'tool_use', id: 'fin2', name: 'finish', input: { outcome: 'completed', summary: 'done', message: 'done' } }],
        stop_reason: 'tool_use',
        usage: {},
      }),
      kindOf: (n: string) => (n === 'finish' ? 'finish' : 'board'),
      needsApproval: () => false,
      execute: async () => ({ content: 'recorded', finish: { outcome: 'completed', summary: 'done', message: 'done' } }),
      verify: async () => {
        now = 100_000;
        throw Object.assign(new Error('Request was aborted.'), { name: 'AbortError' });
      },
      onUsage: async () => {},
      budgetExceeded: () => false,
      cancelled: async () => false,
    }, { maxTurnsThisCall: 5, maxTotalTurns: 20, deadline: 100_000, minVerifyMs: 30_000, now: () => now });

    expect(out.kind).toBe('yield');
  });
});
