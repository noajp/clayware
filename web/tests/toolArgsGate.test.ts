import { describe, expect, it } from 'vitest';

// The argument gate (supabase/functions/_shared/toolLoading.ts toolArgsGate,
// validateArgs.ts signatureOf / schemaHint, agentLoop.ts argumentsProblem).
// In production most failed tool calls were deferred tools called from
// their index line alone with guessed argument names (addElementComment
// with {id, content}, gmail_search with {query}); the model never saw the
// schema and the refusal never showed it. These tests pin that every tool
// is held to its own definition before it runs, that the refusal carries
// the definition, and that the index names each tool's arguments.

type Block = { type: string; id?: string; name?: string; input?: Record<string, unknown>; text?: string };
type Gate = (call: { name: string; input: Record<string, unknown> }) => string | null;

const args = await import(new URL('../../supabase/functions/_shared/validateArgs.ts', import.meta.url).pathname) as unknown as {
  validateArgs: (schema: unknown, input: Record<string, unknown>, check?: 'full' | 'required' | 'missing') => string[];
  signatureOf: (name: string, schema: unknown, max?: number) => string;
  schemaHint: (name: string, schema: unknown) => string;
  HINT_SCHEMA_CHARS: number;
};
const loading = await import(new URL('../../supabase/functions/_shared/toolLoading.ts', import.meta.url).pathname) as unknown as {
  toolArgsGate: (defs: { name: string; input_schema: unknown }[], checkOf?: (name: string) => 'full' | 'required') => Gate;
};
const loop = await import(new URL('../../supabase/functions/_shared/agentLoop.ts', import.meta.url).pathname);
const catalog = await import(new URL('../../supabase/functions/_shared/catalog.ts', import.meta.url).pathname);
const integrations = await import(new URL('../../supabase/functions/_shared/integrationTools.ts', import.meta.url).pathname) as unknown as {
  integrationIndexLines: (toolset: { defs: { name: string; description: string; input_schema: unknown }[]; tools: Map<string, { integration: { name: string } }> }) => string;
};
const events = await import(new URL('../../supabase/functions/_shared/runEvents.ts', import.meta.url).pathname) as unknown as {
  SCHEMA_VIOLATION_PREFIX: string;
};

const COMMENT = {
  type: 'object',
  properties: { elementId: { type: 'string', description: 'Element UUID' }, body: { type: 'string' }, parentId: { type: 'string' } },
  required: ['elementId', 'body'],
  additionalProperties: false,
};

describe('signatureOf', () => {
  it('names the required arguments first, then the optional ones with ?', () => {
    expect(args.signatureOf('addElementComment', COMMENT)).toBe('addElementComment(elementId, body, parentId?)');
  });

  it('cuts a long list with an ellipsis and survives a schema-less tool', () => {
    const many = { type: 'object', properties: Object.fromEntries('abcdefghij'.split('').map((k) => [k, { type: 'string' }])) };
    expect(args.signatureOf('t', many, 3)).toBe('t(a?, b?, c?, …)');
    expect(args.signatureOf('t', undefined)).toBe('t()');
  });
});

describe('schemaHint', () => {
  it('carries a short schema whole', () => {
    const hint = args.schemaHint('addElementComment', COMMENT);
    expect(hint).toContain('addElementComment(elementId, body, parentId?)');
    expect(hint).toContain(JSON.stringify(COMMENT));
  });

  it('falls back to one line per argument when the schema is long', () => {
    const big = {
      type: 'object',
      properties: Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`field${i}`, { type: 'string', description: 'x'.repeat(80) }])),
      required: ['field0'],
    };
    const hint = args.schemaHint('big', big);
    expect(JSON.stringify(big).length).toBeGreaterThan(args.HINT_SCHEMA_CHARS);
    expect(hint).toContain('- field0（必須）: string');
    expect(hint).not.toContain('"properties"');
  });
});

describe("validateArgs' required check", () => {
  const remote = {
    type: 'object',
    properties: { q: { type: 'string' }, maxResults: { type: 'integer' }, opts: { type: 'object', properties: { a: { type: 'string' } }, required: ['a'] } },
    required: ['q'],
    additionalProperties: false,
  };

  it('finds a missing argument and a misnamed one', () => {
    const problems = args.validateArgs(remote, { query: 'x' }, 'required');
    expect(problems.some((p) => p.startsWith('q: 必須です'))).toBe(true);
    expect(problems.some((p) => p.startsWith('query: この引数はありません'))).toBe(true);
  });

  it('leaves types and nested shapes to the server', () => {
    expect(args.validateArgs(remote, { q: 'x', maxResults: '5', opts: {} }, 'required')).toEqual([]);
    expect(args.validateArgs(remote, { q: 'x', maxResults: '5' }, 'full').length).toBeGreaterThan(0);
  });

  it('holds a driver tool only to its required arguments under "missing"', () => {
    const finish = { type: 'object', properties: { outcome: { type: 'string', enum: ['completed'] }, summary: { type: 'string' } }, required: ['outcome', 'summary'], additionalProperties: false };
    // finish's executor accepts extra keys and normalizes: only a missing argument is refused.
    expect(args.validateArgs(finish, { outcome: 'done', summary: 's', extra: 1 }, 'missing')).toEqual([]);
    expect(args.validateArgs(finish, { outcome: 'completed' }, 'missing')).toEqual(['summary: 必須です']);
  });

  it('does not refuse keys when the schema declares no properties', () => {
    expect(args.validateArgs({ type: 'object', additionalProperties: false }, { anything: 1 }, 'required')).toEqual([]);
  });
});

describe('toolArgsGate', () => {
  const gate = loading.toolArgsGate([{ name: 'addElementComment', input_schema: COMMENT }]);

  it('answers a guessed call with the problems and the definition to call again by', () => {
    const refusal = gate({ name: 'addElementComment', input: { id: 'e1', content: 'hi' } });
    expect(refusal).toContain(events.SCHEMA_VIOLATION_PREFIX);
    expect(refusal).toContain('elementId: 必須です');
    expect(refusal).toContain('id: この引数はありません');
    expect(refusal).toContain('addElementComment(elementId, body, parentId?)');
    expect(refusal).toContain('道具の検索は要りません');
  });

  it('lets a valid call through, and a tool it does not know', () => {
    expect(gate({ name: 'addElementComment', input: { elementId: 'e1', body: 'hi' } })).toBeNull();
    expect(gate({ name: 'unknownTool', input: { whatever: 1 } })).toBeNull();
  });
});

// ── The loop holds every call to the gate before anything else ─────────

const toolUse = (id: string, name: string, input: Record<string, unknown> = {}): Block => ({ type: 'tool_use', id, name, input });

function scripted(turns: Block[][]) {
  let i = 0;
  return async () => {
    const content = turns[i++] ?? [{ type: 'text', text: 'done' }];
    return { content, stop_reason: content.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } };
  };
}

describe('runLoop with an argument gate', () => {
  const SEND = { type: 'object', properties: { to: { type: 'string' } }, required: ['to'], additionalProperties: false };
  const FINISH = {
    type: 'object',
    properties: { outcome: { type: 'string', enum: ['completed', 'partial', 'blocked'] }, summary: { type: 'string' }, message: { type: 'string' } },
    required: ['outcome', 'summary', 'message'],
  };
  const gate = loading.toolArgsGate([
    { name: 'addElementComment', input_schema: COMMENT },
    { name: 'send_email', input_schema: SEND },
    { name: 'finish', input_schema: FINISH },
  ]);

  function deps(callModel: ReturnType<typeof scripted>) {
    const executed: string[] = [];
    const logged: { name: string; isError: boolean }[] = [];
    const asked: string[] = [];
    return {
      executed, logged, asked,
      deps: {
        callModel,
        argumentsProblem: gate,
        events: {
          toolCall: async () => {},
          toolResult: async (c: { name: string }, o: { isError: boolean }) => { logged.push({ name: c.name, isError: o.isError }); },
        },
        kindOf: (n: string) => (n === 'send_email' ? 'write' : n === 'finish' ? 'finish' : 'board'),
        needsApproval: (c: { name: string }) => { asked.push(c.name); return c.name === 'send_email'; },
        execute: async (c: { name: string; input: Record<string, unknown> }) => {
          executed.push(c.name);
          if (c.name === 'finish') return { content: 'ok', finish: { outcome: 'completed', summary: 's', message: 'm' } };
          return { content: `${c.name} ok` };
        },
        onUsage: async () => {},
        budgetExceeded: () => false,
        cancelled: async () => false,
      },
    };
  }
  const limits = { maxTurnsThisCall: 10, maxTotalTurns: 50, deadline: Date.now() + 60_000 };

  it('refuses a guessed call without running it or asking about it, and runs the valid call beside it', async () => {
    const model = scripted([
      [toolUse('a', 'addElementComment', { id: 'e1', content: 'hi' }), toolUse('b', 'send_email', { address: 'x@example.com' }), toolUse('c', 'addElementComment', { elementId: 'e1', body: 'hi' })],
      [toolUse('d', 'finish', { outcome: 'completed', summary: 's', message: 'm' })],
    ]);
    const d = deps(model);
    const state = { messages: [{ role: 'user', content: 'task' }] as { role: string; content: unknown }[], turns: 0, nudges: 0 };
    const out = await loop.runLoop(state, d.deps, limits);
    expect(out.kind).toBe('finished');
    // The misnamed write was never put to the approval gate, so the run did not rest on it.
    expect(d.asked).not.toContain('send_email');
    expect(d.executed).toEqual(['addElementComment', 'finish']);
    const answers = state.messages[2].content as { tool_use_id: string; is_error?: boolean; content: string }[];
    expect(answers.map((r) => r.tool_use_id)).toEqual(['a', 'b', 'c']);
    expect(answers[0].is_error).toBe(true);
    expect(answers[0].content).toContain('addElementComment(elementId, body, parentId?)');
    expect(answers[1].content).toContain('to: 必須です');
    expect(answers[2].is_error).toBeUndefined();
    // The refusals reach the mechanical log as errors.
    expect(d.logged.filter((l) => l.isError).map((l) => l.name)).toEqual(['addElementComment', 'send_email']);
  });

  it('does not let a finish with broken arguments end the run', async () => {
    const model = scripted([
      [toolUse('a', 'finish', { outcome: 'done' })],
      [toolUse('b', 'finish', { outcome: 'completed', summary: 's', message: 'm' })],
    ]);
    const d = deps(model);
    const state = { messages: [{ role: 'user', content: 'task' }] as { role: string; content: unknown }[], turns: 0, nudges: 0 };
    const out = await loop.runLoop(state, d.deps, limits);
    expect(out.kind).toBe('finished');
    expect(state.turns).toBe(2);
    expect(d.executed).toEqual(['finish']);
  });
});

// ── The indexes name each deferred tool's arguments ─────────────────────

describe('deferred-tool indexes', () => {
  it('loads the tools the panel calls most, so their calls carry real argument names', () => {
    const loaded = (catalog.toolsFor('panel') as { name: string; defer?: boolean }[]).filter((t) => !t.defer).map((t) => t.name);
    for (const name of ['addElementComment', 'listElementComments', 'addElementAssignee', 'listWorkers', 'createObject', 'updateObject', 'listConnections', 'getRecentActivity', 'search', 'recall_memory']) {
      expect(loaded, name).toContain(name);
    }
  });

  it('writes every catalog index line as a signature', () => {
    const index: string = catalog.catalogIndex(catalog.toolsFor('panel'));
    const lines = index.split('\n').filter((l) => l.startsWith('- '));
    expect(lines.length).toBeGreaterThan(20);
    expect(lines.every((l) => /^- [A-Za-z_]+\([^)]*\): /.test(l))).toBe(true);
  });

  it('writes a connection index line as a signature too', () => {
    const index = integrations.integrationIndexLines({
      defs: [{ name: 'gmail_cd47__gmail_search', description: '[Gmail] メールを探す。', input_schema: { type: 'object', properties: { q: { type: 'string' }, maxResults: { type: 'integer' } }, required: ['q'] } }],
      tools: new Map([['gmail_cd47__gmail_search', { integration: { name: 'Gmail' } }]]),
    });
    expect(index).toContain('- gmail_cd47__gmail_search(q, maxResults?): [Gmail] メールを探す。');
    expect(index).toContain(catalog.INDEX_HEAD);
  });
});
