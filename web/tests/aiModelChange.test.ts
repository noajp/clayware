import { describe, expect, it } from 'vitest';

// Changing an AI's model by asking in Chat: the person's explicit
// words are the hard gate, the write is a new immutable revision under
// their RLS, and the next message retires a run pinned to the old
// model. The database here is a small in-memory stand-in for the
// PostgREST chain aiDefinitionDb.ts uses; RLS itself is the
// migration's, pinned in aiCapabilities.test.ts.
const change = await import(new URL('../../supabase/functions/_shared/aiModelChange.ts', import.meta.url).pathname);
const dbMod = await import(new URL('../../supabase/functions/_shared/aiDefinitionDb.ts', import.meta.url).pathname);
const turnMod = await import(new URL('../../supabase/functions/_shared/copilotTurn.ts', import.meta.url).pathname);
const reg = await import(new URL('../../supabase/functions/_shared/modelProviders.ts', import.meta.url).pathname);
const ctxMod = await import(new URL('../../supabase/functions/_shared/chatContext.ts', import.meta.url).pathname);
// Anthropic and DeepSeek configured, Sakana not. Values are dummies.
const CONFIGURED = reg.availableModels({ ANTHROPIC_API_KEY: 'x', DEEPSEEK_API_KEY: 'x' });
const CONFIGURED_IDS = CONFIGURED.map((m: { id: string }) => m.id);

type Row = Record<string, unknown>;

function fakeDb(tables: Record<string, Row[]>) {
  let n = 0;
  const from = (table: string) => {
    const filters: [string, unknown][] = [];
    let op: 'select' | 'insert' | 'update' = 'select';
    let payload: Row = {};
    const matching = () => tables[table].filter((r) => filters.every(([k, v]) => (r[k] ?? null) === v));
    const run = async () => {
      if (op === 'insert') {
        const row = { id: `${table}-${++n}`, ...payload };
        tables[table].push(row);
        return { data: row, error: null };
      }
      if (op === 'update') {
        for (const r of matching()) Object.assign(r, payload);
        return { data: null, error: null };
      }
      return { data: matching()[0] ?? null, error: null };
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const q: any = {
      select: () => q,
      eq: (k: string, v: unknown) => { filters.push([k, v]); return q; },
      is: (k: string, v: unknown) => { filters.push([k, v]); return q; },
      insert: (row: Row) => { op = 'insert'; payload = row; return q; },
      update: (row: Row) => { op = 'update'; payload = row; return q; },
      maybeSingle: run,
      single: run,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      then: (ok: any, bad: any) => run().then(ok, bad),
    };
    return q;
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { from } as any;
}

const revision = (extra: Row = {}): Row => ({
  id: 'r2', definition_id: 'd1', revision: 2, name: '調査員', role: '裏取る',
  behavior: '一次資料まで当たる。', model: 'claude-sonnet-5-5', effort: 'high',
  capabilities: { web: 'read', code: 'act' }, memory_scope: 'person',
  caution: 'ask_before_write', avatar_url: null, avatar_color: '#4a6fc9', ...extra,
});

const ownedTables = (): Record<string, Row[]> => ({
  ai_sessions: [{ id: 's1', current_ai_definition_id: 'd1' }],
  ai_definitions: [{ id: 'd1', owner_user_id: 'u1', preset_key: null, based_on_preset_key: null, current_revision_id: 'r2', archived_at: null }],
  ai_definition_revisions: [revision()],
});

const presetTables = (): Record<string, Row[]> => ({
  ai_sessions: [{ id: 's1', current_ai_definition_id: null }],
  ai_definitions: [{ id: 'p1', owner_user_id: null, preset_key: 'clay', based_on_preset_key: null, current_revision_id: 'pr1', archived_at: null }],
  ai_definition_revisions: [revision({ id: 'pr1', definition_id: 'p1', revision: 1, name: 'Agent' })],
});

describe('the explicit ask', () => {
  it('hears a person asking, in their own words', () => {
    for (const said of [
      'モデルをHaikuに変えて', 'Haikuにして', 'もっと安いモデルにして',
      '賢いモデルに切り替えて', '頭脳をOpusに変更して', 'モデル変えたい',
      'モデルをDeepSeekに変えて', 'DeepSeekにして', 'Fugu Maxに切り替えて', 'switch to Haiku', 'use a cheaper model please',
    ]) expect(change.explicitModelChangeRequest(said), said).toBe(true);
  });

  it('a question, a refusal, or no words at all is not an ask', () => {
    for (const said of [
      'このモデルは高いね', 'モデルって何を使ってるの？', 'Haikuの値段は？',
      'モデルは変えないで', "don't change the model", '仕事を並べ直して', '', null,
    ]) expect(change.explicitModelChangeRequest(said), String(said)).toBe(false);
  });

  it('the frozen tool carries no enum; the announced list is the configured one', () => {
    expect(change.CHANGE_AI_MODEL_TOOL.input_schema.properties.model.enum).toBeUndefined();
    const section = change.availableModelSection(CONFIGURED);
    expect(section).toContain('deepseek-flash');
    expect(section).toContain('使えないもの: Web検索・ページ読み取り・調査サブエージェント・計算・コード');
    expect(section).toContain('公開情報の道具は');
    expect(section).not.toContain('fugu-');
    expect(section).not.toContain('api.deepseek.com');
  });

  it('the list is announced once, and again only when configuration changes', () => {
    const input = { context: { today: '2026-12-17' }, aiModelsSection: change.availableModelSection(CONFIGURED) };
    const first = ctxMod.buildTurnContextDelta(input);
    expect(first.deltaText).toContain('いま選べるAIモデル');
    expect(ctxMod.buildTurnContextDelta({ ...input, announced: first.nextAnnounced }).deltaText).toBeNull();
    const fewer = ctxMod.buildTurnContextDelta({
      context: { today: '2026-12-17' },
      aiModelsSection: change.availableModelSection(reg.availableModels({ ANTHROPIC_API_KEY: 'x' })),
      announced: first.nextAnnounced,
    });
    expect(fewer.deltaText).toContain('claude-sonnet-5-5');
    expect(fewer.deltaText).not.toContain('deepseek-flash');
  });
});

describe('what a change costs or drops', () => {
  it('names the price move and the tools this AI loses', () => {
    const notes = change.modelChangeNotes('claude-sonnet-5-5', 'claude-haiku-5-5', { web: 'read', code: 'act' });
    expect(notes[0]).toContain('$2/$10');
    expect(notes[0]).toContain('$0.1/$0.5');
    expect(notes[0]).toContain('100K'); // the long-context tier a long talk pays
    expect(notes.join(' ')).toContain('計算・コード');
    expect(notes.join(' ')).toContain('直接は読めません（調査サブエージェント経由では読めます）');
    expect(change.modelChangeNotes('claude-sonnet-5-5', 'claude-opus-5-5', { code: 'act' }))
      .toEqual([expect.stringContaining('$4/$20')]);
  });

  it('a capability the definition never asked for is not a loss', () => {
    expect(change.modelChangeNotes('claude-sonnet-5-5', 'claude-haiku-5-5', {})).toHaveLength(1);
    expect(change.modelChangeNotes('claude-sonnet-5-5', 'claude-sonnet-5-5', { code: 'act' })).toEqual([]);
  });
});

describe('the write', () => {
  it('an owned AI gains a new revision, everything else carried over', async () => {
    const tables = ownedTables();
    const db = fakeDb(tables);
    const current = await dbMod.loadSessionAi(db, 's1');
    const r = await dbMod.changeSessionAiModel(db, { userId: 'u1', sessionId: 's1', current, model: 'claude-haiku-5-5', configuredModels: CONFIGURED_IDS });
    expect(r).toMatchObject({ changed: true, definitionId: 'd1', previousRevisionId: 'r2', revision: 3, fromModel: 'claude-sonnet-5-5', toModel: 'claude-haiku-5-5' });
    const rev = tables.ai_definition_revisions.find((x) => x.id === r.revisionId)!;
    expect(rev).toMatchObject({ name: '調査員', behavior: '一次資料まで当たる。', effort: 'high', caution: 'ask_before_write', model: 'claude-haiku-5-5' });
    expect(tables.ai_definitions[0].current_revision_id).toBe(r.revisionId);
    expect(tables.ai_definition_revisions).toHaveLength(2); // the old one stands
  });

  it('a preset changes in place: the person\'s own definition for that slot', async () => {
    const tables = presetTables();
    const db = fakeDb(tables);
    const current = await dbMod.loadSessionAi(db, 's1');
    expect(current.presetKey).toBe('clay');
    const r = await dbMod.changeSessionAiModel(db, { userId: 'u1', sessionId: 's1', current, model: 'claude-opus-5-5', configuredModels: CONFIGURED_IDS });
    const mine = tables.ai_definitions.find((d) => d.id === r.definitionId)!;
    expect(mine).toMatchObject({ owner_user_id: 'u1', based_on_preset_key: 'clay' });
    expect(r.revision).toBe(1);
    expect(tables.ai_sessions[0].current_ai_definition_id).toBe(r.definitionId);
    // And read back, the conversation stands under the edited version.
    expect((await dbMod.loadSessionAi(db, 's1')).model).toBe('claude-opus-5-5');
    // A conversation still naming the preset resolves to the same face.
    tables.ai_sessions[0].current_ai_definition_id = 'p1';
    expect((await dbMod.loadSessionAi(db, 's1')).definitionId).toBe(r.definitionId);
  });

  it('the same model writes nothing, and an unreal model is refused', async () => {
    const tables = ownedTables();
    const db = fakeDb(tables);
    const current = await dbMod.loadSessionAi(db, 's1');
    expect((await dbMod.changeSessionAiModel(db, { userId: 'u1', sessionId: 's1', current, model: 'claude-sonnet-5-5', configuredModels: CONFIGURED_IDS })).changed).toBe(false);
    expect(tables.ai_definition_revisions).toHaveLength(1);
    await expect(dbMod.changeSessionAiModel(db, { userId: 'u1', sessionId: 's1', current, model: 'deepseek-v4', configuredModels: CONFIGURED_IDS }))
      .rejects.toThrow('登録されていません');
    // Registered but unconfigured here: refused at the write too.
    await expect(dbMod.changeSessionAiModel(db, { userId: 'u1', sessionId: 's1', current, model: 'fugu-max-v2.0', configuredModels: CONFIGURED_IDS }))
      .rejects.toThrow('まだ設定されていない');
    expect(tables.ai_definition_revisions).toHaveLength(1);
  });

  it('a configured external model is a real revision', async () => {
    const tables = ownedTables();
    const db = fakeDb(tables);
    const current = await dbMod.loadSessionAi(db, 's1');
    const r = await dbMod.changeSessionAiModel(db, {
      userId: 'u1', sessionId: 's1', current, model: 'deepseek-flash', configuredModels: CONFIGURED_IDS,
    });
    expect(r).toMatchObject({ changed: true, toModel: 'deepseek-flash', revision: 3 });
    expect((await dbMod.loadSessionAi(db, 's1')).model).toBe('deepseek-flash');
  });
});

describe('the turn', () => {
  const ai = {
    definitionId: 'd1', revisionId: 'r2', revision: 2, name: '相談相手', role: '', behavior: '',
    model: 'claude-sonnet-5-5', effort: 'medium', capabilities: {},
    memoryScope: 'conversation', caution: 'ask_before_write', avatarUrl: null, avatarColor: null,
  };
  const turnWith = (explicit: boolean, calls: string[], extra: Row = {}) => turnMod.buildCopilotTurn({
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    userDb: {} as any, admin: null,
    context: { today: '2026-12-17' }, supabaseUrl: null,
    actor: { agent: 'Clayware Copilot', userId: 'u1' },
    ai: { ...ai, ...extra },
    aiModelChange: {
      explicit,
      models: CONFIGURED,
      change: async (model: string) => {
        calls.push(model);
        return { changed: true, definitionId: 'd1', previousRevisionId: 'r2', revisionId: 'r3', revision: 3, fromModel: 'claude-sonnet-5-5', toModel: model };
      },
    },
  });

  it('an AI with every capability cut can still be moved, without an approval card', async () => {
    const turn = await turnWith(true, []);
    expect(turn.toolParams.some((t: Row) => t.name === 'change_ai_model')).toBe(true);
    expect(turn.needsApproval({ id: 'c1', name: 'change_ai_model', input: { model: 'claude-haiku-5-5' } })).toBe(false);
    expect(turn.isWriteCall({ id: 'c1', name: 'change_ai_model', input: {} })).toBe(true);
  });

  it('without the person\'s explicit words the entrance refuses, whatever the model calls', async () => {
    const calls: string[] = [];
    const turn = await turnWith(false, calls);
    const r = await turn.execute({ id: 'c1', name: 'change_ai_model', input: { model: 'claude-opus-5-5' } });
    expect(r.is_error).toBe(true);
    expect(calls).toEqual([]);
  });

  it('a configured external model works in Chat, limits carried back; unconfigured stops at the entrance', async () => {
    const calls: string[] = [];
    const turn = await turnWith(true, calls, { capabilities: { web: 'read', code: 'act', memory: 'act' } });
    expect(turn.aiModelsSection).toContain('deepseek-flash');
    const refused = await turn.execute({ id: 'c0', name: 'change_ai_model', input: { model: 'fugu-max-v2.0' } });
    expect(refused.is_error).toBe(true);
    expect(refused.content).toContain('設定されていない');
    expect(calls).toEqual([]); // the write was never reached, nothing swapped
    const r = await turn.execute({ id: 'c1', name: 'change_ai_model', input: { model: 'deepseek-flash' } });
    const out = JSON.parse(r.content);
    expect(out).toMatchObject({ changed: true, toModel: 'deepseek-flash', effective: 'next_message' });
    expect(out.notes.join(' ')).toContain('公開情報の道具は使えます');
    expect(out.notes.join(' ')).toContain('自動の記憶抽出は動きません');
    expect(out.notes.join(' ')).toContain('考え方の強さ');
    expect(calls).toEqual(['deepseek-flash']);
  });

  it('one change a message, effective from the next, notes carried back', async () => {
    const calls: string[] = [];
    const turn = await turnWith(true, calls, { capabilities: { web: 'read', code: 'act' } });
    const r = await turn.execute({ id: 'c1', name: 'change_ai_model', input: { model: 'claude-haiku-5-5' } });
    const out = JSON.parse(r.content);
    expect(out).toMatchObject({ changed: true, revision: 3, effective: 'next_message' });
    expect(out.notes.join(' ')).toContain('計算・コード');
    const again = await turn.execute({ id: 'c2', name: 'change_ai_model', input: { model: 'claude-opus-5-5' } });
    expect(again.is_error).toBe(true);
    expect(calls).toEqual(['claude-haiku-5-5']);
  });
});

describe('the next message', () => {
  const base = { isMessage: true, hasTranscript: true, waiting: false, pinnedModel: 'claude-sonnet-5-5', definitionModel: 'claude-haiku-5-5' };
  it('a definition that moved retires the pinned run; nothing waiting is cut off', () => {
    expect(change.shouldRetireForModelChange(base)).toBe(true);
    expect(change.shouldRetireForModelChange({ ...base, waiting: true })).toBe(false); // an approval finishes as it began
    expect(change.shouldRetireForModelChange({ ...base, isMessage: false })).toBe(false); // a continuation never retires
    expect(change.shouldRetireForModelChange({ ...base, definitionModel: 'claude-sonnet-5-5' })).toBe(false);
    expect(change.shouldRetireForModelChange({ ...base, hasTranscript: false })).toBe(false);
  });

  it('a fresh or retired run takes the definition\'s model, a carrying run its pin', () => {
    expect(change.chatModelForRun({ fresh: true, pinnedModel: 'claude-sonnet-5-5', definitionModel: 'claude-haiku-5-5', requestedModel: null }))
      .toBe('claude-haiku-5-5');
    expect(change.chatModelForRun({ fresh: false, pinnedModel: 'claude-sonnet-5-5', definitionModel: 'claude-haiku-5-5', requestedModel: null }))
      .toBe('claude-sonnet-5-5');
    expect(change.chatModelForRun({ fresh: true, pinnedModel: null, definitionModel: null, requestedModel: 'deepseek-v4' }))
      .toBe('claude-sonnet-5-5');
  });
});
