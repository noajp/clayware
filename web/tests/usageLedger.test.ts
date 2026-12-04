import { describe, expect, it } from 'vitest';

const pricing = await import(new URL('../../supabase/functions/_shared/aiPricing.ts', import.meta.url).pathname);
const evidence = await import(new URL('../../supabase/functions/_shared/runEvidence.ts', import.meta.url).pathname);
const explain = await import(new URL('../../supabase/functions/_shared/runErrorExplain.ts', import.meta.url).pathname);
const voice = await import(new URL('../../supabase/functions/_shared/clayVoice.ts', import.meta.url).pathname);
const loop = await import(new URL('../../supabase/functions/_shared/agentLoop.ts', import.meta.url).pathname);

describe('pricing-usage-ledger & EVO-02', () => {
  it('prices 5m cache writes at 1.25x and 1h cache writes at 2x', () => {
    // Sonnet 5.5 input = $2/M: 5m write = $2.50/M, 1h write = $4.00/M
    const cost = pricing.costOf('claude-sonnet-5-5', {
      input_tokens: 0,
      cache_creation_input_tokens: 2_000_000,
      cache_creation: { ephemeral_5m_input_tokens: 1_000_000, ephemeral_1h_input_tokens: 1_000_000 },
    });
    expect(cost).toBe(6.5);
    const delta = pricing.usageDelta(
      {
        input_tokens: 500,
        cache_read_input_tokens: 1000,
        cache_creation_input_tokens: 300,
        cache_creation: { ephemeral_5m_input_tokens: 200, ephemeral_1h_input_tokens: 100 },
        output_tokens: 50,
      },
      pricing.AGENT_MODELS['claude-sonnet-5-5'],
      { model: 'claude-sonnet-5-5', stopReason: 'end_turn', messageId: 'msg_1' },
    );
    expect(delta.input).toBe(1800);
    expect(delta.cache_write_5m).toBe(200);
    expect(delta.cache_write_1h).toBe(100);
    expect(delta.model).toBe('claude-sonnet-5-5');
    expect(delta.stop_reason).toBe('end_turn');
    expect(delta.message_id).toBe('msg_1');
  });

  it('applies Haiku 5.5 long-context pricing above 100K input tokens', () => {
    const short = pricing.costOf('claude-haiku-5-5', { input_tokens: 50_000, output_tokens: 10_000 });
    expect(short).toBe(0.01); // 0.05*0.1 + 0.01*0.5 = 0.005 + 0.005
    const long = pricing.costOf('claude-haiku-5-5', { input_tokens: 200_000, output_tokens: 100_000 });
    expect(long).toBe(0.35); // 0.2*0.5 + 0.1*2.5 = 0.1 + 0.25
  });

  it('sums usage.iterations using each iteration model price when present', () => {
    const u = {
      input_tokens: 100,
      output_tokens: 100,
      server_tool_use: { web_search_requests: 1 },
      iterations: [
        { type: 'compaction', model: 'claude-sonnet-5-5', input_tokens: 500_000, output_tokens: 10_000 },
        { type: 'fallback_message', model: 'claude-opus-5-5', input_tokens: 250_000, output_tokens: 50_000 },
      ],
    };
    // Sonnet: 0.5*2 + 0.01*10 = 1.10; Opus: 0.25*4 + 0.05*20 = 2.00; web search = 0.01 -> 3.11
    expect(pricing.costOf('claude-sonnet-5-5', u)).toBe(3.11);
    const delta = pricing.usageDelta(u, pricing.AGENT_MODELS['claude-sonnet-5-5']);
    expect(delta.input).toBe(750_000);
    expect(delta.output).toBe(60_000);
    expect(delta.web_search_requests).toBe(1);
    expect(delta.cost_usd).toBe(3.11);
  });

  it('computes cache_read_share in runEvidence.usageTotalsFromEvents', () => {
    const totals = evidence.usageTotalsFromEvents([
      { kind: 'usage', payload: { usage_delta: { input: 10_000, cache_read: 8_000, cache_write: 1_000 } } },
      { kind: 'usage', payload: { usage_delta: { input: 10_000, cache_read: 9_000, cache_write: 500 } } },
      { kind: 'tool_call', payload: {} },
    ]);
    expect(totals).toEqual({ cache_read: 17_000, cache_write: 1_500, cache_read_share: 0.85 });
  });
});

describe('EVO-01 & chat-slice-deadline helpers', () => {
  it('explains SDK slice abort as timeout without breaking unknown non-provider errors', () => {
    expect(explain.explainRunError('Request was aborted.').cause).toBe('timeout');
    expect(explain.explainRunError('The signal has been aborted').cause).toBe('timeout');
  });

  it('ignores system messages and harness continuation prompts in spokenText', () => {
    expect(voice.spokenText({ role: 'system', content: 'context delta' })).toBeNull();
    expect(voice.spokenText({ role: 'user', content: `${voice.HARNESS_CONTINUE_MARK}続きを進めてください` })).toBeNull();
    expect(voice.spokenText({ role: 'user', content: '人の発言' })).toBe('人の発言');
  });

  it('invokes onSliceAbort with attempt count and uses injectable clock in runLoop', async () => {
    let now = 1000;
    const aborts: { sliceAborts: number; gaveUp: boolean }[] = [];
    const state = { messages: [{ role: 'user', content: 'go' }], turns: 0, nudges: 0 };
    const out = await loop.runLoop(
      state,
      {
        callModel: async () => {
          now = 2000;
          throw Object.assign(new Error('Request was aborted.'), { name: 'AbortError' });
        },
        kindOf: () => 'board',
        needsApproval: () => false,
        execute: async () => ({ content: 'ok' }),
        onUsage: async () => {},
        onSliceAbort: (info: { sliceAborts: number; gaveUp: boolean }) => { aborts.push(info); },
        budgetExceeded: () => false,
        cancelled: async () => false,
      },
      { maxTurnsThisCall: 5, maxTotalTurns: 24, deadline: 2000, now: () => now },
    );
    expect(out.kind).toBe('yield');
    expect(aborts).toEqual([{ sliceAborts: 1, gaveUp: false }]);
  });
});
