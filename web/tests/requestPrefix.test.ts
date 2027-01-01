import { describe, expect, it } from 'vitest';

const prefix = await import(new URL('../../supabase/functions/_shared/requestPrefix.ts', import.meta.url).pathname);

describe('requestPrefix (EVO-03)', () => {
  const baseReq = {
    system: [{ type: 'text', text: 'You are the Agent.', cache_control: { type: 'ephemeral' } }],
    tools: [
      { name: 'getElement', description: 'Read', input_schema: { type: 'object', properties: { id: { type: 'string' } } } },
      { name: 'deferredTool', description: 'Later', input_schema: { type: 'object' }, defer_loading: true },
    ],
    messages: [
      { role: 'user', content: 'Check ELE-1' },
      { role: 'assistant', content: [{ type: 'thinking', thinking: 't1', signature: 's1' }, { type: 'tool_use', id: 'u1', name: 'getElement', input: { id: 'e1' } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'u1', content: '{"id":"e1"}' }] },
    ],
  };

  it('reports no binding breaks for valid append-only continuation (ignoring cache_control, whitespace, key order, and unreferenced deferred tools)', () => {
    const next = {
      system: [{ type: 'text', text: '  You are the Agent.  ' }],
      tools: [
        { name: 'deferredTool', description: 'Changed while unreferenced', input_schema: { type: 'object' }, defer_loading: true },
        { name: 'getElement', input_schema: { properties: { id: { type: 'string' } }, type: 'object' }, description: 'Read' },
      ],
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'Check ELE-1', cache_control: { type: 'ephemeral' } }] },
        baseReq.messages[1],
        baseReq.messages[2],
        { role: 'assistant', content: [{ type: 'text', text: 'Done' }] },
      ],
      context_management: { edits: [{ type: 'clear_tool_uses_20250919' }] },
    };
    expect(prefix.bindingBreaks(baseReq, next)).toEqual([]);
    // cacheBreaks is stricter and flags tool reordering
    expect(prefix.cacheBreaks(baseReq, next).some((b: { pattern: string }) => b.pattern === 'tool_set_changed')).toBe(true);
  });

  it('detects system_rerendered, tool_schema_changed, tool_results_rewritten, and blocks_removed', () => {
    expect(prefix.bindingBreaks(baseReq, {
      ...baseReq,
      system: [{ type: 'text', text: 'You are the Agent. Today is 2026-12-04.' }],
    })).toEqual([{ pattern: 'system_rerendered', path: 'system' }]);

    expect(prefix.bindingBreaks(baseReq, {
      ...baseReq,
      tools: [{ ...baseReq.tools[0], description: 'Changed desc' }, baseReq.tools[1]],
    })).toEqual([{ pattern: 'tool_schema_changed', path: 'tools.getElement' }]);

    const rewrittenResult = structuredClone(baseReq);
    rewrittenResult.messages[2].content = [{ type: 'tool_result', tool_use_id: 'u1', content: '[画像を外しました]' }];
    expect(prefix.bindingBreaks(baseReq, rewrittenResult)).toEqual([{ pattern: 'tool_results_rewritten', path: 'messages[2]' }]);

    expect(prefix.bindingBreaks(baseReq, { ...baseReq, messages: baseReq.messages.slice(0, 2) }))
      .toEqual([{ pattern: 'blocks_removed', path: 'messages[2]', detail: 'messages truncated' }]);
  });

  it('compares deferred tools once they appear in tool_search results', () => {
    const prevWithSearch = {
      ...baseReq,
      messages: [
        ...baseReq.messages,
        {
          role: 'assistant',
          content: [{
            type: 'tool_search_tool_result',
            content: { type: 'tool_search_tool_search_result', tool_references: [{ type: 'tool_reference', tool_name: 'deferredTool' }] },
          }],
        },
      ],
    };
    const nextSchemaChanged = {
      ...prevWithSearch,
      tools: [baseReq.tools[0], { ...baseReq.tools[1], description: 'Mutated after search' }],
    };
    expect(prefix.bindingBreaks(prevWithSearch, nextSchemaChanged))
      .toEqual([{ pattern: 'tool_schema_changed', path: 'tools.deferredTool' }]);
  });

  it('verifies thinkingChainIntact across valid appends and detects dropped signatures', () => {
    const nextGood = [
      ...baseReq.messages,
      { role: 'assistant', content: [{ type: 'thinking', thinking: 't2', signature: 's2' }, { type: 'text', text: 'ok' }] },
    ];
    expect(prefix.thinkingChainIntact(baseReq.messages, nextGood)).toBe(true);
    const nextDropped = [
      baseReq.messages[0],
      { role: 'assistant', content: [{ type: 'tool_use', id: 'u1', name: 'getElement', input: { id: 'e1' } }] },
      baseReq.messages[2],
    ];
    expect(prefix.thinkingChainIntact(baseReq.messages, nextDropped)).toBe(false);
  });
});
