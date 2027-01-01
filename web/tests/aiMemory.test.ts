import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AI_MEMORY_SCOPES, effectiveCapabilities, parseAvailableAiModels } from '@/AIP/ai/aiCreatorModel';

// "This AI only" (docs/research/2026-12-action-ai-creator.md): a
// personal memory row naming the AI it was kept for, bounded at
// every reader and writer by the one function. What an AI learns by
// itself is that AI's and its person's — never the shared memory,
// never another AI's, not the person's overall either, however wide
// it may read. RLS itself is the migration's, pinned below.
const store = await import(new URL('../../supabase/functions/_shared/memoryStore.ts', import.meta.url).pathname);
const memoryDb = await import(new URL('../../supabase/functions/_shared/memoryDb.ts', import.meta.url).pathname);
const tools = await import(new URL('../../supabase/functions/_shared/memoryTools.ts', import.meta.url).pathname);
const aiDb = await import(new URL('../../supabase/functions/_shared/aiDefinitionDb.ts', import.meta.url).pathname);
const reg = await import(new URL('../../supabase/functions/_shared/modelProviders.ts', import.meta.url).pathname);
const SONNET = parseAvailableAiModels(reg.availableModels({ ANTHROPIC_API_KEY: 'x' }))[0];

type Row = Record<string, unknown>;
const bound = (scope: string, extra: Row = {}) => ({ scope, aiDefinitionId: 'ai-1', ...extra });
const homes = {
  mine: { scope: 'personal', activity_space_id: null, ai_definition_id: 'ai-1' },
  otherAi: { scope: 'personal', activity_space_id: null, ai_definition_id: 'ai-2' },
  person: { scope: 'personal', activity_space_id: null, ai_definition_id: null },
  here: { scope: 'space', activity_space_id: 's1', ai_definition_id: null },
  elsewhere: { scope: 'space', activity_space_id: 's2', ai_definition_id: null },
};
const readable = (b: unknown) => Object.entries(homes)
  .filter(([, m]) => store.memoryReadable(m, b, 's1')).map(([k]) => k);

describe('the bound', () => {
  it('reads exactly what the design table says, scope by scope', () => {
    expect(readable(bound('conversation'))).toEqual([]);
    expect(readable(bound('ai'))).toEqual(['mine']);
    expect(readable(bound('person'))).toEqual(['mine', 'person']);
    expect(readable(bound('place'))).toEqual(['mine', 'person', 'here']);
  });

  it('a run without an AI never reads an AI’s own rows', () => {
    expect(readable(null)).toEqual(['person', 'here', 'elsewhere']);
  });

  it('an eval run reads no personal memory, only a this-place AI’s shared rows', () => {
    expect(readable(bound('place', { sharedOnly: true }))).toEqual(['here']);
    expect(readable(bound('ai', { sharedOnly: true }))).toEqual([]);
    expect(readable(bound('person', { sharedOnly: true }))).toEqual([]);
  });

  it('one fact per home: the same topic stands for this AI, the person, and another AI', () => {
    const candidate = { kind: 'fact', title: '締め日', gist: '', body: '末日', topic: '締め日' };
    const fps = [undefined, 'ai-1', 'ai-2'].map((id) =>
      store.fingerprintOf(candidate, 'personal', null, 'u1', id));
    expect(new Set(fps).size).toBe(3);
    const durable = (id: string, ai: string | null) => ({
      id, layer: 'durable', status: 'active', scope: 'personal', activity_space_id: null,
      user_id: 'u1', ai_definition_id: ai, topic_key: '締め日',
    });
    const rows = [durable('person', null), durable('mine', 'ai-1'), durable('other', 'ai-2')];
    expect(store.supersedeTargetFor('締め日', 'personal', null, 'u1', rows, null, 'ai-1')).toBe('mine');
    expect(store.supersedeTargetFor('締め日', 'personal', null, 'u1', rows)).toBe('person');
  });
});

describe('the editor', () => {
  it('offers this AI only now that it has a store, and the badge honours it', () => {
    expect(AI_MEMORY_SCOPES.map((s) => s.id)).toEqual(['conversation', 'ai', 'person', 'place']);
    const ai = { model: 'claude-sonnet-5-5' as const, capabilities: { memory: 'act' as const }, memoryScope: 'ai' as const };
    expect(effectiveCapabilities(ai, { spaceId: null, connectedServices: 0 }, SONNET).memory).toBe('act');
    expect(effectiveCapabilities({ ...ai, memoryScope: 'conversation' }, { spaceId: null, connectedServices: 0 }, SONNET).memory).toBe('off');
  });
});

const memoryRow = (id: string, extra: Row = {}): Row => ({
  id, layer: 'durable', kind: 'fact', status: 'active', scope: 'personal',
  activity_space_id: null, user_id: 'u1', ai_definition_id: null,
  title: id, gist: '', body: `${id} の本文`, topic_key: null, fingerprint: null,
  element_id: null, portfolio_id: null, integration_name: null, origin: 'clay',
  created_by: null, edited_by: null, source_run_id: null, source_session_id: null,
  supersedes_id: null, promotion_offered_at: null, pinned: false, use_count: 0,
  last_used_at: null, expires_at: null, created_at: '2026-12-16T00:00:00Z',
  updated_at: '2026-12-16T00:00:00Z', ...extra,
});
const allRows = () => [
  memoryRow('mine', { ai_definition_id: 'ai-1' }),
  memoryRow('other-ai', { ai_definition_id: 'ai-2' }),
  memoryRow('person'),
  memoryRow('here', { scope: 'space', activity_space_id: 's1', user_id: null }),
  memoryRow('elsewhere', { scope: 'space', activity_space_id: 's2', user_id: null }),
];

/** A database that answers every row whatever was asked, recording
 *  the asking: the bound must hold even if a query ever widened. */
function widenedDb(rows: Row[]) {
  const calls: { rpc?: Row; ors: string[]; eqs: [string, unknown][] } = { ors: [], eqs: [] };
  const from = () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const q: any = {
      select: () => q, order: () => q, limit: () => q,
      eq: (k: string, v: unknown) => { calls.eqs.push([k, v]); return q; },
      is: (k: string, v: unknown) => { calls.eqs.push([k, v]); return q; },
      or: (s: string) => { calls.ors.push(s); return q; },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      then: (ok: any, bad: any) => Promise.resolve({ data: rows, error: null }).then(ok, bad),
    };
    return q;
  };
  return {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    db: { from, rpc: (_fn: string, args: Row) => { calls.rpc = args; return Promise.resolve({ data: rows, error: null }); } } as any,
    calls,
  };
}

describe('the context load', () => {
  it('this AI only: asked of the database, and judged again on the way in', async () => {
    const { db, calls } = widenedDb(allRows());
    const mem = await memoryDb.loadMemoryContext(db, {
      query: '締め日', spaceId: 's1', elementId: null, aiMemory: bound('ai'),
    });
    expect(mem.indexRows.map((m: Row) => m.id)).toEqual(['mine']);
    expect(mem.bodies.map((m: Row) => m.id)).toEqual(['mine']);
    expect(mem.text).not.toContain('other-ai');
    expect(calls.eqs).toContainEqual(['ai_definition_id', 'ai-1']);
    expect(calls.rpc).toMatchObject({ p_ai_definition_id: 'ai-1', p_memory_bound: 'ai' });
  });

  it('this place adds the shared rows of this place alone', async () => {
    const { db, calls } = widenedDb(allRows());
    const mem = await memoryDb.loadMemoryContext(db, {
      query: '締め日', spaceId: 's1', elementId: null, aiMemory: bound('place'),
    });
    expect(mem.indexRows.map((m: Row) => m.id)).toEqual(['mine', 'person', 'here']);
    expect(calls.ors.join(' ')).toContain('ai_definition_id.eq.ai-1');
    expect(calls.rpc).toMatchObject({ p_memory_bound: 'place' });
  });

  it('no AI at all still keeps an AI’s rows out of a shared run', async () => {
    const { db } = widenedDb(allRows());
    const mem = await memoryDb.loadMemoryContext(db, {
      query: '締め日', spaceId: 's1', elementId: null, includePersonal: false,
    });
    expect(mem.indexRows.map((m: Row) => m.id)).not.toContain('mine');
    expect(mem.bodies.map((m: Row) => m.id)).not.toContain('mine');
    expect(mem.text).not.toContain('other-ai');
  });
});

/** A small table the tools and the capture write to, filters honoured. */
function tableDb(tables: Record<string, Row[]>) {
  let n = 0;
  const rpcCalls: Row[] = [];
  const from = (table: string) => {
    const filters: [string, unknown][] = [];
    let op: 'select' | 'insert' | 'update' = 'select';
    let payload: Row = {};
    const matching = () => (tables[table] ?? []).filter((r) =>
      filters.every(([k, v]) => (r[k] ?? null) === v));
    const run = async () => {
      if (op === 'insert') {
        const row = { id: `${table}-${++n}`, ...payload };
        (tables[table] ??= []).push(row);
        return { data: row, error: null };
      }
      if (op === 'update') {
        const rows = matching();
        rows.forEach((r) => Object.assign(r, payload));
        return { data: rows, error: null };
      }
      return { data: matching(), error: null };
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const q: any = {
      select: () => q, order: () => q, limit: () => q, not: () => q, in: () => q, neq: () => q,
      eq: (k: string, v: unknown) => { filters.push([k, v]); return q; },
      is: (k: string, v: unknown) => { filters.push([k, v]); return q; },
      insert: (row: Row) => { op = 'insert'; payload = row; return q; },
      update: (row: Row) => { op = 'update'; payload = row; return q; },
      maybeSingle: async () => { const r = await run(); return { data: Array.isArray(r.data) ? r.data[0] ?? null : r.data, error: null }; },
      single: run,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      then: (ok: any, bad: any) => run().then(ok, bad),
    };
    return q;
  };
  return {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    db: { from, rpc: (_fn: string, args: Row) => { rpcCalls.push(args); return Promise.resolve({ data: tables.memories ?? [], error: null }); } } as any,
    rpcCalls,
  };
}
const actor = { agent: '調査員', userId: 'u1' };

describe('the tools', () => {
  it('recall by id and by search never crosses the bound', async () => {
    const { db, rpcCalls } = tableDb({ memories: allRows() });
    expect((await tools.runMemoryTool(db, 'recall_memory', { id: 'mine' }, actor, 's1', bound('ai'))).ok).toBe(true);
    for (const id of ['other-ai', 'person', 'here']) {
      expect((await tools.runMemoryTool(db, 'recall_memory', { id }, actor, 's1', bound('ai'))).ok, id).toBe(false);
    }
    const found = await tools.runMemoryTool(db, 'recall_memory', { query: '締め日' }, actor, 's1', bound('ai'));
    expect(found.data.memories.map((m: Row) => m.id)).toEqual(['mine']);
    expect(rpcCalls[0]).toMatchObject({ p_ai_definition_id: 'ai-1', p_memory_bound: 'ai' });
    // No AI at all: an AI's row is still nobody else's.
    expect((await tools.runMemoryTool(db, 'recall_memory', { id: 'mine' }, actor, 's1')).ok).toBe(false);
  });

  it('what this AI was told to remember stays this AI’s; a wider AI writes the person’s own, never the shared', async () => {
    const tables: Record<string, Row[]> = { memories: [] };
    const { db } = tableDb(tables);
    const say = { kind: 'fact', title: '締め日', body: '末日', topic: '締め日' };
    await tools.runMemoryTool(db, 'remember', say, actor, 's1', bound('ai'));
    await tools.runMemoryTool(db, 'remember', say, actor, 's1', bound('place'));
    expect(tables.memories.map((m) => [m.scope, m.ai_definition_id, m.activity_space_id]))
      .toEqual([['personal', 'ai-1', null], ['personal', null, null]]);
  });

  it('an AI never writes the shared memory, whatever id the model names', async () => {
    const tables: Record<string, Row[]> = { memories: [] };
    const { db } = tableDb(tables);
    await tools.runMemoryTool(db, 'note_pending_capability',
      { preset: 'github', command: 'delete_branch', rule: 'マージしたら消す', spaceId: 's1' },
      actor, 's1', bound('place'));
    expect(tables.memories[0]).toMatchObject({ scope: 'personal', activity_space_id: null });
  });

  it('correcting and forgetting keep to the bound, and the home never moves', async () => {
    const tables = { memories: allRows() };
    const { db } = tableDb(tables);
    expect((await tools.runMemoryTool(db, 'update_memory', { memoryId: 'other-ai', body: 'x' }, actor, 's1', bound('ai'))).ok).toBe(false);
    expect((await tools.runMemoryTool(db, 'forget_memory', { memoryId: 'person' }, actor, 's1', bound('ai'))).ok).toBe(false);
    const r = await tools.runMemoryTool(db, 'update_memory', { memoryId: 'mine', body: '直した' }, actor, 's1', bound('ai'));
    expect(r.ok).toBe(true);
    expect(tables.memories.find((m) => m.id === r.data.id)).toMatchObject({ ai_definition_id: 'ai-1', scope: 'personal' });
  });

  it('a conversation-only AI is refused at the entrance too', async () => {
    const { db } = tableDb({ memories: allRows() });
    expect((await tools.runMemoryTool(db, 'recall_memory', { id: 'mine' }, actor, 's1', bound('conversation'))).ok).toBe(false);
  });
});

describe('automatic capture and the preset slot', () => {
  it('what an AI learns by itself lands in its own home, deduplicated there alone', async () => {
    const tables: Record<string, Row[]> = { memories: [] };
    const { db } = tableDb(tables);
    const candidate = { kind: 'fact', title: '締め日', gist: '', body: '末日', topic: '締め日', topicKey: '締め日' };
    const write = (aiDefinitionId: string) => memoryDb.writeDistilledEpisodes(db, {
      scope: 'personal', spaceId: null, userId: 'u1', aiDefinitionId,
      candidates: [candidate], sourceRunId: null, sourceSessionId: null, links: {},
    });
    expect(await write('ai-1')).toBe(1);
    expect(await write('ai-1')).toBe(0); // the same episode, once
    expect(await write('ai-2')).toBe(1); // another AI's home is its own
    expect(tables.memories.map((m) => [m.scope, m.ai_definition_id, m.activity_space_id]))
      .toEqual([['personal', 'ai-1', null], ['personal', 'ai-2', null]]);
  });

  it('editing a preset keeps its memory under the preset’s id', async () => {
    const tables: Record<string, Row[]> = {
      ai_sessions: [{ id: 's1', current_ai_definition_id: 'mine-clay' }],
      ai_definitions: [
        { id: 'p1', preset_key: 'clay', based_on_preset_key: null, current_revision_id: 'pr1', archived_at: null },
        { id: 'mine-clay', preset_key: null, based_on_preset_key: 'clay', current_revision_id: 'r1', archived_at: null },
      ],
      ai_definition_revisions: [{
        id: 'r1', definition_id: 'mine-clay', revision: 1, name: 'Agent', role: '', behavior: '',
        model: 'claude-sonnet-5-5', effort: 'medium', capabilities: { memory: 'act' },
        memory_scope: 'ai', caution: 'standard', avatar_url: null, avatar_color: null,
      }],
    };
    const ai = await aiDb.loadSessionAi(tableDb(tables).db, 's1');
    expect(ai.definitionId).toBe('mine-clay');
    expect(ai.memoryDefinitionId).toBe('p1');
  });
});

describe('the store in the migration', () => {
  const sql = readFileSync(
    new URL('../../supabase/migrations/20270404090000_ai_definitions.sql', import.meta.url), 'utf8');
  it('an AI row is personal, one fact per home, and deleting the AI never widens it', () => {
    expect(sql).toContain('ai_definition_id uuid references public.ai_definitions(id) on delete cascade');
    expect(sql).toContain('memories_ai_is_personal');
    expect(sql).toContain('memories_one_active_durable_ai');
    expect(sql).toContain('ai_definition_id is null and topic_key is not null');
  });
  it('search keeps to the bound, and no bound still excludes an AI’s rows', () => {
    expect(sql).toContain("when p_memory_bound = 'ai' then");
    expect(sql).toContain("when p_memory_bound = 'conversation' then false");
    expect(sql).toContain('else m.ai_definition_id is null');
  });
  it('the chat driver captures into the AI’s home and reads under its bound', () => {
    const chat = readFileSync(
      new URL('../../supabase/functions/clay/engine/drivers/chat.ts', import.meta.url), 'utf8');
    expect(chat).toContain('aiDefinitionId: sessionAi ? aiMemoryBound(sessionAi).aiDefinitionId : null');
    expect(chat).toContain('aiMemory: sessionAi ? aiMemoryBound(sessionAi, evalIso.blockPersonalMemory) : null');
    expect(chat).not.toContain('personalOnly');
  });
});
