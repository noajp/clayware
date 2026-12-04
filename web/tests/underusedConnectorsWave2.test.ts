import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  saveOAuthReturnDestination,
  takeOAuthReturnDestination,
} from '@/AIP/connectors/oauthReturn';

const budgetMod = await import(new URL('../../supabase/functions/_shared/budget.ts', import.meta.url).pathname);
const modelCallMod = await import(new URL('../../supabase/functions/_shared/modelCall.ts', import.meta.url).pathname);
const connNeeds = await import(new URL('../../supabase/functions/_shared/connectorNeeds.ts', import.meta.url).pathname);
const integrationTools = await import(new URL('../../supabase/functions/_shared/integrationTools.ts', import.meta.url).pathname);

describe('UND-12 + UND-04: shared budget & structured modelCall', () => {
  it('sums cost rows safely across agent_runs, note_ai_usage, and sustainment_ai_usage', async () => {
    expect(budgetMod.sumCostRows([{ cost_usd: '1.25' }, { cost_usd: 0.75 }, { cost_usd: null }, { cost_usd: -5 }])).toBe(2);

    const tables: Record<string, { cost_usd: number | string }[]> = {
      agent_runs: [{ cost_usd: 3.5 }],
      note_ai_usage: [{ cost_usd: '1.5' }],
      sustainment_ai_usage: [{ cost_usd: 0.5 }],
    };
    const fakeAdmin = {
      from: (table: string) => {
        if (table === 'activity_spaces') {
          return {
            select: () => ({
              eq: () => ({ maybeSingle: async () => ({ data: { ai_monthly_budget_usd: 10 } }) }),
            }),
          };
        }
        const rows = tables[table] ?? [];
        const chain: Record<string, unknown> = {
          select: () => chain,
          gte: () => chain,
          neq: () => chain,
          eq: () => chain,
          is: () => chain,
          then: (resolve: (v: { data: unknown }) => void) => resolve({ data: rows }),
        };
        return chain;
      },
    };
    const snap = await budgetMod.loadMonthlyBudget(fakeAdmin, { spaceId: 'sp1', userId: 'u1' });
    expect(snap).toEqual({ budget: 10, spent: 5.5, remaining: 4.5 });
  });

  it('strictJsonSchema closes every nested object and strips minItems/maxItems', () => {
    const strict = modelCallMod.strictJsonSchema({
      type: 'object',
      properties: {
        items: {
          type: 'array',
          minItems: 1,
          maxItems: 10,
          items: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              detail: { type: ['string', 'null'] },
            },
            required: ['title'],
          },
        },
      },
    });
    expect(strict).toEqual({
      type: 'object',
      additionalProperties: false,
      required: ['items'],
      properties: {
        items: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['title', 'detail'],
            properties: {
              title: { type: 'string' },
              detail: { type: ['string', 'null'] },
            },
          },
        },
      },
    });
  });

  it('askJson sends output_config.format, handles refusal & max_tokens, and records usage', async () => {
    const recorded: Record<string, unknown>[] = [];
    const fakeAdmin = {
      from: (table: string) => {
        if (table === 'note_ai_usage') {
          return {
            insert: (row: Record<string, unknown>) => {
              recorded.push(row);
              return Promise.resolve({ error: null });
            },
            select: () => {
              const chain: Record<string, unknown> = {
                gte: () => chain,
                eq: () => chain,
                is: () => chain,
                then: (resolve: (v: { data: unknown[] }) => void) => resolve({ data: [] }),
              };
              return chain;
            },
          };
        }
        const chain: Record<string, unknown> = {
          select: () => chain,
          gte: () => chain,
          eq: () => chain,
          is: () => chain,
          maybeSingle: async () => ({ data: { ai_monthly_budget_usd: 20 } }),
          then: (resolve: (v: { data: unknown[] }) => void) => resolve({ data: [] }),
        };
        return chain;
      },
    };

    let sentBody: Record<string, unknown> | null = null;
    const okFetch = (async (_url: string, init?: RequestInit) => {
      sentBody = JSON.parse(String(init?.body ?? '{}'));
      return new Response(JSON.stringify({
        content: [{ type: 'text', text: JSON.stringify({ overview: 'OK' }) }],
        stop_reason: 'end_turn',
        usage: { input_tokens: 1000, output_tokens: 200 },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;

    const res = await modelCallMod.askJson({
      apiKey: 'k',
      model: 'claude-haiku-5-5',
      system: 'sys',
      user: 'hello',
      schema: { type: 'object', properties: { overview: { type: 'string' } } },
      admin: fakeAdmin,
      spaceId: 'sp1',
      userId: 'u1',
      mode: 'summarize',
      fetchImpl: okFetch,
    });
    expect(res.data).toEqual({ overview: 'OK' });
    expect((sentBody as Record<string, unknown> | null)?.tool_choice).toBeUndefined();
    expect(((sentBody as { output_config?: { format?: { type?: string } } } | null)?.output_config?.format?.type)).toBe('json_schema');
    expect(recorded).toHaveLength(1);
    expect(recorded[0].mode).toBe('summarize');
    expect(recorded[0].model).toBe('claude-haiku-5-5');

    const refusalFetch = (async () => new Response(JSON.stringify({
      content: [],
      stop_reason: 'refusal',
      usage: { input_tokens: 10, output_tokens: 0 },
    }), { status: 200 })) as typeof fetch;
    await expect(modelCallMod.askJson({
      apiKey: 'k', model: 'claude-haiku-5-5', system: 's', user: 'u',
      schema: { type: 'object', properties: { x: { type: 'string' } } },
      fetchImpl: refusalFetch,
    })).rejects.toThrow(/declined/i);

    const maxTokFetch = (async () => new Response(JSON.stringify({
      content: [{ type: 'text', text: '{"x":' }],
      stop_reason: 'max_tokens',
      usage: { input_tokens: 10, output_tokens: 10 },
    }), { status: 200 })) as typeof fetch;
    await expect(modelCallMod.askJson({
      apiKey: 'k', model: 'claude-haiku-5-5', system: 's', user: 'u',
      schema: { type: 'object', properties: { x: { type: 'string' } } },
      fetchImpl: maxTokFetch,
    })).rejects.toThrow(/too long/i);
  });

  it('migrated summarize-note, draft-object, automations paraphrase, and integration-test off retired models / forced tool_choice', () => {
    const sumSrc = readFileSync(new URL('../../supabase/functions/summarize-note/index.ts', import.meta.url), 'utf8');
    const draftSrc = readFileSync(new URL('../../supabase/functions/draft-object/index.ts', import.meta.url), 'utf8');
    const autoSrc = readFileSync(new URL('../../supabase/functions/automations/index.ts', import.meta.url), 'utf8');
    const testSrc = readFileSync(new URL('../../supabase/functions/integration-test/index.ts', import.meta.url), 'utf8');

    expect(sumSrc).not.toContain('claude-haiku-4-5-20251001');
    expect(sumSrc).not.toContain('tool_choice');
    expect(draftSrc).not.toContain('claude-haiku-4-5-20251001');
    expect(draftSrc).not.toContain('tool_choice');
    expect(autoSrc).not.toContain('tool_choice');
    expect(testSrc).not.toContain('claude-sonnet-4-5');
    expect(testSrc).toContain('/v1/models');
  });
});

describe('UND-10: deploy smoke test & queued drive retry', () => {
  it('smoke-tests run-agent, automations, clayware-mcp, and clayware-api and leaves failed drive starts queued', () => {
    const deployYml = readFileSync(new URL('../../.github/workflows/deploy-functions.yml', import.meta.url), 'utf8');
    expect(deployYml).toContain('run-agent');
    expect(deployYml).toContain('key_configured');
    expect(deployYml).toContain('automations');
    expect(deployYml).toContain('clayware-mcp');

    const driveSrc = readFileSync(new URL('../../supabase/functions/_shared/driveEngine.ts', import.meta.url), 'utf8');
    expect(driveSrc).toContain('drive dispatch retry pending');
  });
});

describe('CM-02 + CM-03: OAuth finish auto-test, unfinished OAuth state, failure code preservation, and chat return', () => {
  it('treats oauth rows with secret_id === null as reauth and oauth_required in lastCheckOf', () => {
    expect(connNeeds.rowNeedsReauth({ auth_type: 'oauth', secret_id: null, last_test: null })).toBe(true);
    expect(connNeeds.rowNeedsReauth({ auth_type: 'oauth', secret_id: 'sec-1', last_test: { ok: true } })).toBe(false);
    expect(connNeeds.rowNeedsReauth({ auth_type: 'oauth', last_test: null })).toBe(false); // secret_id unselected

    const needs = connNeeds.connectorNeeds(['GitHub'], [
      { name: 'GitHub', preset: 'github', enabled: true, auth_type: 'oauth', secret_id: null, last_test: null },
    ]);
    expect(needs).toEqual([{ name: 'GitHub', kind: 'reauth' }]);

    expect(integrationTools.lastCheckOf({ auth_type: 'oauth', secret_id: null, last_test: null }))
      .toEqual({ lastCheckFailed: 'oauth_required' });
    expect(integrationTools.lastCheckOf({ auth_type: 'oauth', secret_id: 's1', last_test: { ok: false, code: 'oauth_scope_missing' } }))
      .toEqual({ lastCheckFailed: 'oauth_scope_missing' });
  });

  it('failedTestPatch preserves oauth_expired / oauth_required / oauth_scope_missing over auth_failed', () => {
    expect(connNeeds.failedTestPatch({ ok: false, code: 'oauth_expired' }, '401 Unauthorized', '2026-12-04T00:00:00Z'))
      .toEqual({ ok: false, at: '2026-12-04T00:00:00Z', code: 'oauth_expired', detail: '401 Unauthorized' });
    expect(connNeeds.failedTestPatch({ ok: false, code: 'oauth_scope_missing' }, '403', '2026-12-04T00:00:00Z').code)
      .toBe('oauth_scope_missing');
    expect(connNeeds.failedTestPatch({ ok: true, code: 'connected' }, '401', '2026-12-04T00:00:00Z').code)
      .toBe('auth_failed');
  });

  it('round-trips OAuth return destination in sessionStorage for Copilot chat return', () => {
    const store = new Map<string, string>();
    (globalThis as unknown as { sessionStorage?: Storage }).sessionStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
      removeItem: (k: string) => { store.delete(k); },
      clear: () => { store.clear(); },
      key: () => null,
      length: 0,
    };
    saveOAuthReturnDestination({ kind: 'ai' });
    expect(takeOAuthReturnDestination()).toEqual({ kind: 'ai' });
    expect(takeOAuthReturnDestination()).toBeNull();
  });

  it('integration-oauth /finish invokes integration-test after storing tokens', () => {
    const oauthSrc = readFileSync(new URL('../../supabase/functions/integration-oauth/index.ts', import.meta.url), 'utf8');
    expect(oauthSrc).toContain('/functions/v1/integration-test');
  });
});
