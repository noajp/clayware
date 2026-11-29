import { describe, expect, it } from 'vitest';

const loop = await import(new URL('../../supabase/functions/_shared/agentLoop.ts', import.meta.url).pathname);
const chain = await import(new URL('../../supabase/functions/_shared/chainScope.ts', import.meta.url).pathname);

describe('jsonbSafe', () => {
  it('drops real NUL characters inside strings', () => {
    expect(loop.jsonbSafe({ a: 'x\u0000y', n: [1, 'p\u0000'] })).toEqual({ a: 'xy', n: [1, 'p'] });
  });

  it('keeps the six characters \\u0000 written as text, so a stored call still hashes the same', () => {
    const calls = [{ id: 't1', name: 'commit', input: { code: 's.replace(/\\u0000/g, "")', path: 'a\\u0000b' } }];
    const stored = loop.jsonbSafe(calls);
    expect(stored).toEqual(calls);
    expect(loop.canonicalCalls(stored)).toBe(loop.canonicalCalls(calls));
  });
});

describe('withConversationCache', () => {
  it('marks the last block of the last user message, on a copy', () => {
    const messages = [
      { role: 'user', content: 'hello' },
      { role: 'assistant', content: [{ type: 'text', text: 'hi' }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'a', content: 'ok' }, { type: 'tool_result', tool_use_id: 'b', content: 'ok' }] },
    ];
    const sent = loop.withConversationCache(messages);
    expect(sent[2].content[1].cache_control).toEqual({ type: 'ephemeral' });
    expect(sent[2].content[0].cache_control).toBeUndefined();
    expect(messages[2].content[1]).not.toHaveProperty('cache_control');
    expect(sent.slice(0, 2)).toEqual(messages.slice(0, 2));
  });

  it('turns a plain user string into one marked text block', () => {
    expect(loop.withConversationCache([{ role: 'user', content: 'q' }])).toEqual([
      { role: 'user', content: [{ type: 'text', text: 'q', cache_control: { type: 'ephemeral' } }] },
    ]);
  });

  it('leaves an assistant-ended or empty conversation as it is', () => {
    const paused = [{ role: 'user', content: 'q' }, { role: 'assistant', content: [{ type: 'server_tool_use', id: 's' }] }];
    expect(loop.withConversationCache(paused)).toBe(paused);
    expect(loop.withConversationCache([])).toEqual([]);
  });
});

describe('chainScopeColumnMissing', () => {
  it('falls back only when the chain_scope column itself is missing', () => {
    expect(chain.chainScopeColumnMissing({ code: '42703', message: 'column "chain_scope" of relation "agent_runs" does not exist' })).toBe(true);
    expect(chain.chainScopeColumnMissing({ code: 'PGRST204', message: "Could not find the 'chain_scope' column of 'agent_runs' in the schema cache" })).toBe(true);
    expect(chain.chainScopeColumnMissing({ code: '23505', message: 'duplicate key value violates unique constraint' })).toBe(false);
    expect(chain.chainScopeColumnMissing({ code: '57014', message: 'canceling statement due to statement timeout' })).toBe(false);
    expect(chain.chainScopeColumnMissing(null)).toBe(false);
  });
});
