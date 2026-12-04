import { describe, expect, it } from 'vitest';

// Three engine faults the production records showed:
// - a model call the 110 s slice deadline cut off ended the conversation
//   with "Request was aborted." instead of handing the turn on;
// - a chat's code execution container id was never kept (the non-beta
//   MessageStream drops message_delta's container), so every turn started
//   a fresh sandbox and lost the files the conversation had made;
// - Sonnet 5.5's cache reads were priced at twice the list price, and the
//   log kept only the sum of input tokens, so a cache regression was
//   invisible.

type Block = { type: string; id?: string; name?: string; input?: Record<string, unknown>; text?: string };

const loop = await import(new URL('../../supabase/functions/_shared/agentLoop.ts', import.meta.url).pathname) as unknown as {
  runLoop: (state: Record<string, unknown>, deps: Record<string, unknown>, limits: Record<string, unknown>) => Promise<{ kind: string }>;
  isSliceAbort: (e: unknown, deadline: number, now: number) => boolean;
  MAX_SLICE_ABORTS: number;
};
const web = await import(new URL('../../supabase/functions/_shared/webTools.ts', import.meta.url).pathname) as unknown as {
  streamContainerId: (event: unknown) => string | null;
};
const pricing = await import(new URL('../../supabase/functions/_shared/aiPricing.ts', import.meta.url).pathname) as unknown as {
  AGENT_MODELS: Record<string, { input: number; output: number; cacheRead: number }>;
  costOf: (model: string, usage: Record<string, unknown>) => number;
  usageDelta: (usage: Record<string, unknown>, price: { input: number; output: number; cacheRead: number }) => Record<string, number>;
};

const abortError = () => Object.assign(new Error('Request was aborted.'), { name: 'Error' });

function baseDeps(callModel: () => Promise<unknown>) {
  return {
    callModel,
    kindOf: () => 'board',
    needsApproval: () => false,
    execute: async (c: { name: string }) => ({ content: `${c.name} ok` }),
    onUsage: async () => {},
    budgetExceeded: () => false,
    cancelled: async () => false,
  };
}

describe('isSliceAbort', () => {
  const deadline = 1_000_000;
  it('reads an abort at the deadline as the slice cutting the call off', () => {
    expect(loop.isSliceAbort(abortError(), deadline, deadline)).toBe(true);
    expect(loop.isSliceAbort(Object.assign(new Error('signal timed out'), { name: 'TimeoutError' }), deadline, deadline + 5)).toBe(true);
  });

  it('never mistakes an early failure or a real API error for one', () => {
    expect(loop.isSliceAbort(abortError(), deadline, deadline - 60_000)).toBe(false);
    expect(loop.isSliceAbort(new Error('529 overloaded'), deadline, deadline)).toBe(false);
  });
});

describe('the cut-off call on the log', () => {
  it('files "Request was aborted." as a timeout, not an unknown failure', async () => {
    const ev = await import(new URL('../../supabase/functions/_shared/runEvents.ts', import.meta.url).pathname) as unknown as { errorClassOf: (t: string) => string };
    expect(ev.errorClassOf('Request was aborted.')).toBe('timeout');
  });
});

describe('runLoop at the slice deadline', () => {
  it('hands the turn on when the deadline cuts a call off, appending nothing', async () => {
    const state = { messages: [{ role: 'user', content: 'task' }], turns: 0, nudges: 0 };
    const deadline = Date.now() + 50;
    const out = await loop.runLoop(state, baseDeps(async () => {
      await new Promise((r) => setTimeout(r, 80));
      throw abortError();
    }), { maxTurnsThisCall: 5, maxTotalTurns: 50, deadline });
    expect(out.kind).toBe('yield');
    expect(state.messages).toHaveLength(1);
    expect((state as { sliceAborts?: number }).sliceAborts).toBe(1);
  });

  it('gives up after the cut repeats, so a call no slice can hold does not hand itself on forever', async () => {
    const state = { messages: [{ role: 'user', content: 'task' }], turns: 0, nudges: 0, sliceAborts: loop.MAX_SLICE_ABORTS };
    const deadline = Date.now() + 20;
    await expect(loop.runLoop(state, baseDeps(async () => {
      await new Promise((r) => setTimeout(r, 40));
      throw abortError();
    }), { maxTurnsThisCall: 5, maxTotalTurns: 50, deadline })).rejects.toThrow('Request was aborted.');
  });

  it('resets the count once a call lands', async () => {
    const state = { messages: [{ role: 'user', content: 'task' }], turns: 0, nudges: 0, sliceAborts: 1 };
    const out = await loop.runLoop(state, baseDeps(async () => ({ content: [{ type: 'text', text: 'done' }] as Block[], stop_reason: 'end_turn', usage: {} })),
      { maxTurnsThisCall: 5, maxTotalTurns: 50, deadline: Date.now() + 60_000 });
    expect(out.kind).toBe('finished');
    expect((state as { sliceAborts?: number }).sliceAborts).toBe(0);
  });

  it('does not start a call it has no time for, once the slice has taken a turn', async () => {
    let calls = 0;
    const state = { messages: [{ role: 'user', content: 'task' }], turns: 0, nudges: 0 };
    const out = await loop.runLoop(state, baseDeps(async () => {
      calls++;
      return { content: [{ type: 'tool_use', id: `t${calls}`, name: 'getElement', input: {} }] as Block[], stop_reason: 'tool_use', usage: {} };
    }), { maxTurnsThisCall: 5, maxTotalTurns: 50, deadline: Date.now() + 10_000, minCallMs: 30_000 });
    expect(out.kind).toBe('yield');
    // The first turn of a slice always runs; the second has no room.
    expect(calls).toBe(1);
  });
});

describe('streamContainerId', () => {
  it('takes the container from message_start and message_delta', () => {
    expect(web.streamContainerId({ type: 'message_start', message: { container: { id: 'container_a' } } })).toBe('container_a');
    expect(web.streamContainerId({ type: 'message_delta', delta: { stop_reason: 'end_turn', container: { id: 'container_b', expires_at: 'x' } } })).toBe('container_b');
  });

  it('answers null for every other event and for a missing container', () => {
    expect(web.streamContainerId({ type: 'content_block_delta', delta: { type: 'text_delta', text: 'x' } })).toBeNull();
    expect(web.streamContainerId({ type: 'message_delta', delta: { container: null } })).toBeNull();
    expect(web.streamContainerId(null)).toBeNull();
  });
});

describe('pricing and the usage log', () => {
  it('prices Sonnet 5.5 cache reads at the list price', () => {
    expect(pricing.AGENT_MODELS['claude-sonnet-5-5'].cacheRead).toBe(0.1);
    expect(pricing.costOf('claude-sonnet-5-5', { cache_read_input_tokens: 1_000_000 })).toBe(0.1);
  });

  it('splits a response\'s input into billed, read and written', () => {
    const delta = pricing.usageDelta(
      { input_tokens: 1_000, cache_read_input_tokens: 9_000, cache_creation_input_tokens: 500, output_tokens: 200, server_tool_use: { web_search_requests: 2 } },
      pricing.AGENT_MODELS['claude-sonnet-5-5'],
    );
    expect(delta).toMatchObject({ input: 10_500, uncached: 1_000, cache_read: 9_000, cache_write: 500, output: 200, web_search: 2 });
    expect(delta.cost_usd).toBe(pricing.costOf('claude-sonnet-5-5', { input_tokens: 1_000, cache_read_input_tokens: 9_000, cache_creation_input_tokens: 500, output_tokens: 200, server_tool_use: { web_search_requests: 2 } }));
  });
});
