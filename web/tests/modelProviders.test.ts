import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The multi-provider registry (_shared/modelProviders.ts): only a
// configured provider's models are offered, DeepSeek's peak window and
// Fugu Ultra's long-context tier price the budget, an external request
// loses everything Anthropic-only at the wire, and no refusal or
// failure note ever carries a key. All mock — no live call is made or
// claimed here; the transport test hands the SDK's shape a recorder.
const reg = await import(new URL('../../supabase/functions/_shared/modelProviders.ts', import.meta.url).pathname);
const pricing = await import(new URL('../../supabase/functions/_shared/aiPricing.ts', import.meta.url).pathname);
const change = await import(new URL('../../supabase/functions/_shared/aiModelChange.ts', import.meta.url).pathname);

const KEY = 'test-key-not-a-real-secret';
// 2026-12-17 is a Thursday; 2026-12-19 a Saturday.
const thu = (h: number) => new Date(Date.UTC(2026, 11, 17, h, 0, 0));
const sat = (h: number) => new Date(Date.UTC(2026, 11, 19, h, 0, 0));

describe('the registry', () => {
  it('names Anthropic, DeepSeek and the fixed-price Fugu models only', () => {
    expect(reg.REGISTRY_MODEL_IDS).toEqual([
      'claude-sonnet-5-5', 'claude-opus-5-5', 'claude-haiku-5-5',
      'deepseek-flash', 'deepseek-v4-pro', 'fugu-max-v2.0', 'fugu-ultra-v2.0',
    ]);
    // Variable pricing until 2027-01-05, and approval-gated: excluded.
    expect(reg.isRegistryModel('fugu')).toBe(false);
    expect(reg.isRegistryModel('fugu-cyber')).toBe(false);
    expect(reg.modelEntry('deepseek-flash')).toMatchObject({
      provider: 'deepseek', vision: true, tools: true, contextTokens: 1_000_000, maxOutputTokens: 384_000,
    });
    expect(reg.modelEntry('deepseek-v4-pro').vision).toBe(false);
    expect(reg.modelEntry('fugu-max-v2.0')).toMatchObject({ provider: 'sakana', vision: true, streaming: true });
    expect(reg.modelEntry('nope')).toBeNull();
  });

  it('the migration check names exactly the registry', () => {
    const sql = readFileSync(
      new URL('../../supabase/migrations/20270404090000_ai_definitions.sql', import.meta.url), 'utf8');
    for (const id of reg.REGISTRY_MODEL_IDS) expect(sql).toContain(`'${id}'`);
    expect(sql).not.toContain("'fugu-cyber'");
  });
});

describe('availability gating', () => {
  it('offers only configured providers, and Sakana needs its base URL too', () => {
    expect(reg.availableModels({})).toEqual([]);
    expect(reg.availableModels({ ANTHROPIC_API_KEY: KEY }).map((m: { id: string }) => m.id))
      .toEqual(['claude-sonnet-5-5', 'claude-opus-5-5', 'claude-haiku-5-5']);
    expect(reg.availableModels({ DEEPSEEK_API_KEY: KEY }).map((m: { id: string }) => m.id))
      .toEqual(['deepseek-flash', 'deepseek-v4-pro']);
    expect(reg.availableModels({ FUGU_API_KEY: KEY })).toEqual([]);
    expect(reg.availableModels({ FUGU_API_KEY: KEY, FUGU_BASE_URL: 'http://insecure.example' })).toEqual([]);
    const fugu = reg.availableModels({ FUGU_API_KEY: KEY, FUGU_BASE_URL: 'https://fugu.example/api' });
    expect(fugu.map((m: { id: string }) => m.id)).toEqual(['fugu-max-v2.0', 'fugu-ultra-v2.0']);
    // A picker never sees a key or a base URL.
    expect(JSON.stringify(fugu)).not.toContain(KEY);
    expect(JSON.stringify(fugu)).not.toContain('fugu.example');
  });

  it('resolves a client config, or refuses by env name — never a swap', () => {
    expect(reg.resolveModelClientConfig('deepseek-flash', { DEEPSEEK_API_KEY: KEY }))
      .toEqual({ ok: true, model: 'deepseek-flash', provider: 'deepseek', apiKey: KEY, baseURL: 'https://api.deepseek.com/anthropic' });
    expect(reg.resolveModelClientConfig('fugu-max-v2.0', { FUGU_API_KEY: KEY, FUGU_BASE_URL: 'https://fugu.example/api/' }))
      .toMatchObject({ ok: true, provider: 'sakana', baseURL: 'https://fugu.example/api' });
    expect(reg.resolveModelClientConfig('claude-sonnet-5-5', { ANTHROPIC_API_KEY: KEY }))
      .toEqual({ ok: true, model: 'claude-sonnet-5-5', provider: 'anthropic', apiKey: KEY });

    const missing = reg.resolveModelClientConfig('deepseek-v4-pro', { ANTHROPIC_API_KEY: KEY });
    expect(missing).toMatchObject({ ok: false, reason: 'not_configured', missing: ['DEEPSEEK_API_KEY'] });
    expect(missing.note).toContain('DEEPSEEK_API_KEY');
    expect(missing.note).toContain('別のモデルでは実行しません');
    expect(missing.note).not.toContain(KEY);
    expect(reg.resolveModelClientConfig('fugu-ultra-v2.0', {}).missing).toEqual(['FUGU_API_KEY', 'FUGU_BASE_URL']);
    expect(reg.resolveModelClientConfig('fugu-max-v2.0', { FUGU_API_KEY: KEY, FUGU_BASE_URL: 'not a url' }))
      .toMatchObject({ ok: false, reason: 'invalid_base_url' });
    expect(reg.resolveModelClientConfig('gpt-whatever', {})).toMatchObject({ ok: false, reason: 'unknown_model' });
    // A getter env (Deno.env.get in the driver) reads the same way.
    expect(reg.resolveModelClientConfig('deepseek-flash', (n: string) => (n === 'DEEPSEEK_API_KEY' ? KEY : undefined)).ok).toBe(true);
  });
});

describe('pricing', () => {
  it('DeepSeek doubles inside the weekday peak windows only', () => {
    expect(reg.priceAt('deepseek-flash', thu(12))).toEqual({ input: 0.15, output: 0.6, cacheRead: 0.003 });
    expect(reg.priceAt('deepseek-flash', thu(2))).toEqual({ input: 0.3, output: 1.2, cacheRead: 0.006 });
    expect(reg.priceAt('deepseek-v4-pro', thu(8))).toEqual({ input: 1.32, output: 3.96, cacheRead: 0.044 });
    // Boundaries: start inclusive, end exclusive; weekends never peak.
    expect(reg.isDeepSeekPeak(thu(1))).toBe(true);
    expect(reg.isDeepSeekPeak(thu(4))).toBe(false);
    expect(reg.isDeepSeekPeak(thu(6))).toBe(true);
    expect(reg.isDeepSeekPeak(thu(10))).toBe(false);
    expect(reg.isDeepSeekPeak(sat(2))).toBe(false);
    expect(reg.priceAt('claude-sonnet-5-5', thu(2))).toMatchObject({ input: 2, output: 10 });
    expect(reg.priceAt('nope', thu(2))).toBeNull();
  });

  it('costAt charges the registry price, Fugu Ultra past 272K included', () => {
    const flash = reg.priceAt('deepseek-flash', thu(12));
    expect(pricing.costAt(flash, { input_tokens: 1_000_000, output_tokens: 1_000_000, cache_read_input_tokens: 1_000_000 }))
      .toBeCloseTo(0.753, 6);
    const ultra = reg.priceAt('fugu-ultra-v2.0', thu(12));
    expect(pricing.costAt(ultra, { input_tokens: 272_000, output_tokens: 0 })).toBeCloseTo(1.36, 6);
    expect(pricing.costAt(ultra, { input_tokens: 300_000, output_tokens: 10_000 })).toBeCloseTo(3.45, 6);
    expect(reg.priceAt('fugu-max-v2.0', thu(2))).toEqual({ input: 1, output: 4.5, cacheRead: 0.1 });
  });
});

const builtRequest = () => ({
  model: 'deepseek-v4-pro',
  max_tokens: 999_999,
  system: [{ type: 'text', text: 'system words', cache_control: { type: 'ephemeral', ttl: '1h' } }],
  cache_control: { type: 'ephemeral' },
  thinking: { type: 'adaptive', display: 'updates' },
  output_config: { effort: 'high' },
  context_management: { edits: [{ type: 'compact_20260112' }] },
  diagnostics: { previous_message_id: 'msg_1' },
  betas: ['compact-2026-01-12', 'thinking-display-updates-2026-08-18'],
  container: { id: 'c1', skills: [{ type: 'anthropic', skill_id: 'pdf' }] },
  tools: [
    { type: 'web_search_20250305', name: 'web_search', max_uses: 15 },
    { type: 'code_execution_20260521', name: 'code_execution' },
    { type: 'tool_search_tool_bm25_20251119', name: 'tool_search_tool_bm25' },
    {
      name: 'listElements', description: 'list', input_schema: { type: 'object', properties: {} },
      cache_control: { type: 'ephemeral' }, eager_input_streaming: true,
    },
    {
      name: 'github_search', description: 'deferred connection tool',
      input_schema: { type: 'object', properties: {} }, defer_loading: true, allowed_callers: ['code_execution'],
    },
  ],
  messages: [
    {
      role: 'user',
      content: [
        { type: 'text', text: '見て', cache_control: { type: 'ephemeral' } },
        { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AA==' } },
        { type: 'document', source: { type: 'file', file_id: 'file_abc' } },
      ],
    },
    { role: 'system', content: [{ type: 'text', text: 'context delta' }] },
    { role: 'system', clear_at: 'next_user_message', content: 'ephemeral reminder' },
    { role: 'system', content: [], output_config: { effort: 'low' } },
    {
      role: 'assistant',
      content: [
        { type: 'compaction', content: 'summary' },
        { type: 'thinking', thinking: 'own thoughts', signature: 'sig' },
        { type: 'server_tool_use', id: 's1', name: 'web_search', input: {} },
        { type: 'tool_use', id: 't1', name: 'listElements', input: {} },
      ],
    },
    {
      role: 'user',
      content: [{
        type: 'tool_result', tool_use_id: 't1',
        content: [{ type: 'text', text: 'result', cache_control: { type: 'ephemeral' } }],
      }],
    },
  ],
});

describe('the sanitizer', () => {
  it('Anthropic gets its request back untouched', () => {
    const req = builtRequest();
    expect(reg.sanitizeRequestForProvider('anthropic', req)).toBe(req);
  });

  it('another provider gets the plain Messages shape', () => {
    const out = reg.sanitizeRequestForProvider('deepseek', builtRequest());
    for (const gone of ['betas', 'cache_control', 'thinking', 'output_config', 'context_management', 'diagnostics', 'container']) {
      expect(out, gone).not.toHaveProperty(gone);
    }
    expect(JSON.stringify(out)).not.toContain('cache_control');
    expect(JSON.stringify(out)).not.toContain('ephemeral reminder');
    expect(out.max_tokens).toBe(384_000); // clamped to the stated max output
    expect(out.system).toEqual([{ type: 'text', text: 'system words' }]);
    // Server tools gone; client tools in full, nothing deferred.
    expect(out.tools.map((t: { name: string }) => t.name)).toEqual(['listElements', 'github_search']);
    expect(JSON.stringify(out.tools)).not.toContain('defer_loading');
    expect(JSON.stringify(out.tools)).not.toContain('eager_input_streaming');
    expect(JSON.stringify(out.tools)).not.toContain('allowed_callers');
    // Turns alternate: the context delta folded into the user turn,
    // the ephemeral system messages dropped, Anthropic-only blocks
    // gone, the provider's own thinking kept.
    expect(out.messages.map((m: { role: string }) => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(out.messages[0].content.map((b: { type: string }) => b.type)).toEqual(['text', 'text', 'text', 'text']);
    expect(out.messages[0].content[1].text).toContain('画像を読めません'); // V4 Pro has no vision
    expect(out.messages[0].content[2].text).toContain('添付ファイル'); // a Files API id means nothing here
    expect(out.messages[0].content[3].text).toBe('context delta');
    expect(out.messages[1].content.map((b: { type: string }) => b.type)).toEqual(['thinking', 'tool_use']);
    expect(out.messages[2].content[0].content).toEqual([{ type: 'text', text: 'result' }]);
  });

  it('a vision model keeps its images', () => {
    const req = { ...builtRequest(), model: 'deepseek-flash' };
    const out = reg.sanitizeRequestForProvider('deepseek', req);
    expect(out.messages[0].content[1].type).toBe('image');
  });
});

describe('the transport', () => {
  it('Anthropic streams on the beta surface, another provider on the plain one', () => {
    const calls: { surface: string; request: Record<string, unknown> }[] = [];
    const client = {
      beta: { messages: { stream: (request: Record<string, unknown>) => { calls.push({ surface: 'beta', request }); return 'beta-stream'; } } },
      messages: { stream: (request: Record<string, unknown>) => { calls.push({ surface: 'plain', request }); return 'plain-stream'; } },
    };
    const req = builtRequest();
    expect(reg.streamModelRequest({ client, provider: 'anthropic', request: req })).toBe('beta-stream');
    expect(calls[0].request).toBe(req);
    expect(reg.streamModelRequest({ client, provider: 'deepseek', request: req })).toBe('plain-stream');
    expect(calls[1].request).not.toHaveProperty('betas');
    expect(calls[1].request.model).toBe('deepseek-v4-pro');
  });
});

describe('failure classification', () => {
  it('names the kind in Japanese, from the status alone', () => {
    const auth = reg.classifyProviderFailure('deepseek', Object.assign(new Error(`401 bad key ${KEY}`), { status: 401 }));
    expect(auth).toMatchObject({ kind: 'auth', status: 401, retryable: false });
    expect(auth.note).toContain('DEEPSEEK_API_KEY');
    expect(auth.note).not.toContain(KEY); // the provider's own text is never copied in
    expect(reg.classifyProviderFailure('sakana', { status: 403 }).kind).toBe('auth');
    expect(reg.classifyProviderFailure('deepseek', { status: 402 })).toMatchObject({ kind: 'billing', retryable: false });
    expect(reg.classifyProviderFailure('deepseek', { status: 429 })).toMatchObject({ kind: 'rate_limit', retryable: true });
    expect(reg.classifyProviderFailure('sakana', new Error('503 upstream down'))).toMatchObject({ kind: 'server', status: 503, retryable: true });
    expect(reg.classifyProviderFailure('sakana', { status: 404 }).kind).toBe('request');
    expect(reg.classifyProviderFailure('deepseek', new Error('The operation was aborted')))
      .toMatchObject({ kind: 'unknown', status: null });
  });
});

describe('the run model', () => {
  it('a definition may run external; a per-run request may not', () => {
    expect(change.chatModelForRun({ fresh: true, pinnedModel: 'claude-sonnet-5-5', definitionModel: 'deepseek-flash', requestedModel: null }))
      .toBe('deepseek-flash');
    expect(change.chatModelForRun({ fresh: false, pinnedModel: 'fugu-max-v2.0', definitionModel: 'claude-sonnet-5-5', requestedModel: null }))
      .toBe('fugu-max-v2.0');
    expect(change.chatModelForRun({ fresh: true, pinnedModel: null, definitionModel: null, requestedModel: 'deepseek-flash' }))
      .toBe('claude-sonnet-5-5');
    expect(change.shouldRetireForModelChange({
      isMessage: true, hasTranscript: true, waiting: false,
      pinnedModel: 'claude-sonnet-5-5', definitionModel: 'deepseek-v4-pro',
    })).toBe(true);
  });

  it('a change note prices the registry and names what does not travel', () => {
    const notes = change.modelChangeNotes('claude-sonnet-5-5', 'deepseek-v4-pro', { web: 'read', code: 'act' });
    expect(notes.join(' ')).toContain('$0.66/$1.98');
    expect(notes.join(' ')).toContain('ピーク');
    expect(notes.join(' ')).toContain('Web検索');
    expect(notes.join(' ')).toContain('画像を読めません');
    // No frozen enum: configuration is announced per turn instead.
    expect(change.CHANGE_AI_MODEL_TOOL.input_schema.properties.model.enum).toBeUndefined();
  });

});

describe('real Chat features and the route', () => {
  it('states Anthropic server tools, explore, effort and automatic memory honestly', () => {
    expect(reg.modelChatFeatures('claude-sonnet-5-5')).toEqual({
      webSearch: true, webFetch: true, explore: true,
      codeExecution: true, effort: true, automaticMemory: true,
    });
    expect(reg.modelChatFeatures('claude-haiku-5-5')).toMatchObject({
      webSearch: true, webFetch: false, explore: true, codeExecution: false,
    });
    expect(reg.modelChatFeatures('deepseek-flash')).toEqual({
      webSearch: false, webFetch: false, explore: false,
      codeExecution: false, effort: false, automaticMemory: false,
    });
  });

  it('ping says nothing about external configuration; the picker is behind getUser', () => {
    const src = readFileSync(new URL('../../supabase/functions/clay/index.ts', import.meta.url), 'utf8');
    const ping = src.slice(src.indexOf('if (body.ping)'), src.indexOf('const authHeader'));
    expect(ping).not.toContain('available_models');
    expect(ping).not.toContain('availableModels(');
    expect(src.indexOf('auth.getUser(jwt)')).toBeLessThan(src.indexOf('if (body.availableModels)'));
    const route = src.slice(src.indexOf('if (body.availableModels)'), src.indexOf('if (body.advance)'));
    expect(route).toContain('if (!user)');
    expect(route).toContain('401');
    expect(route).toContain('available_models: availableModels');
  });
});
