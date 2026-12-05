import { describe, expect, it } from 'vitest';

// callRunModel's tool-JSON retry: when the provider refuses the model's
// own tool call as unparseable JSON (long free-text arguments are the
// usual cause — the B3 proof run finished its research and died on the
// completion report), the seam retries the same turn once with a
// shorten-your-arguments nudge appended for that call only, instead of
// pausing the run. Any other error keeps propagating untouched.
const mr = await import(new URL('../../supabase/functions/run-agent/clay/modelRequest.ts', import.meta.url).pathname);
const runReq = await import(new URL('../../supabase/functions/_shared/runRequest.ts', import.meta.url).pathname);

const PARSE_ERROR = 'Unable to parse tool parameter JSON from model. Please retry your request or adjust your prompt. Error: SyntaxError: Unexpected token \',\'';

function snapshot() {
  return runReq.createRunRequestSnapshot({
    model: 'claude-sonnet-5-5',
    systemText: 'sys',
    effort: 'medium',
    enableContextEditing: false,
  });
}

function okMessage() {
  return {
    id: 'msg_ok',
    type: 'message',
    role: 'assistant',
    content: [{ type: 'text', text: 'done' }],
    stop_reason: 'end_turn',
    usage: { input_tokens: 10, output_tokens: 5 },
  };
}

describe('callRunModel tool-JSON retry', () => {
  it('retries once with the nudge appended when the tool call JSON does not parse', async () => {
    const bodies: any[] = [];
    let calls = 0;
    const client = {
      beta: {
        messages: {
          create: async (body: any) => {
            calls++;
            bodies.push(body);
            if (calls === 1) throw new Error(PARSE_ERROR);
            return okMessage();
          },
        },
      },
      messages: { create: async () => { throw new Error('unused'); } },
    };
    let retries = 0;
    const out = await mr.callRunModel({
      client,
      model: 'claude-sonnet-5-5',
      snapshot: snapshot(),
      toolParams: [],
      messages: [{ role: 'user', content: '調べて' }],
      signal: new AbortController().signal,
      onToolJsonRetry: () => { retries++; },
    });
    expect(calls).toBe(2);
    expect(retries).toBe(1);
    expect(out.turn.content[0].text).toBe('done');
    const retryMessages = bodies[1].messages as { role: string; content: unknown }[];
    const last = retryMessages[retryMessages.length - 1];
    expect(last.role).toBe('user');
    expect(JSON.stringify(last.content)).toContain('JSON として解釈できず');
    // The nudge rides only on the retry call: the first call's messages
    // are the caller's own, untouched.
    expect((bodies[0].messages as unknown[]).length).toBe(retryMessages.length - 1);
  });

  it('does not retry a second time, and does not retry other errors at all', async () => {
    let parseCalls = 0;
    const alwaysParse = {
      beta: { messages: { create: async () => { parseCalls++; throw new Error(PARSE_ERROR); } } },
      messages: { create: async () => { throw new Error('unused'); } },
    };
    await expect(mr.callRunModel({
      client: alwaysParse, model: 'claude-sonnet-5-5', snapshot: snapshot(),
      toolParams: [], messages: [{ role: 'user', content: 'x' }], signal: new AbortController().signal,
    })).rejects.toThrow('Unable to parse tool parameter JSON');
    expect(parseCalls).toBe(2);

    let otherCalls = 0;
    const alwaysOther = {
      beta: { messages: { create: async () => { otherCalls++; throw new Error('500 Internal error'); } } },
      messages: { create: async () => { throw new Error('unused'); } },
    };
    await expect(mr.callRunModel({
      client: alwaysOther, model: 'claude-sonnet-5-5', snapshot: snapshot(),
      toolParams: [], messages: [{ role: 'user', content: 'x' }], signal: new AbortController().signal,
    })).rejects.toThrow('500 Internal error');
    expect(otherCalls).toBe(1);
  });
});
