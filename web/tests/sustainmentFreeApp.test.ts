import { describe, expect, it } from 'vitest';
// Deno dependencies belong to the Edge runtime, not the web compiler graph.
const app = await import(new URL('../../supabase/functions/_shared/sustainment/sustainmentApp.ts', import.meta.url).pathname);
const actions = await import(new URL('../../supabase/functions/_shared/sustainment/sustainmentAppActions.ts', import.meta.url).pathname);
const tools = await import(new URL('../../supabase/functions/_shared/sustainment/sustainmentTools.ts', import.meta.url).pathname);

const GOOD = {
  title: '経費',
  html: '<main><h2>今月</h2><ul id="list"></ul></main>',
  css: 'main{padding:8px}',
  js: "document.getElementById('list').textContent = Object.keys(clayware.state).length;",
  dataGuide: '"expense:<id>": {date, amount, memo}',
  layout: 'single',
  actionsJson: JSON.stringify([
    { name: 'addExpense', description: '経費を足す', kind: 'add', keyPrefix: 'expense:', fields: [
      { name: 'amount', type: 'number', required: true }, { name: 'memo', type: 'string' },
      { name: 'date', type: 'string', today: true }] },
    { name: 'listExpenses', description: '経費の一覧', kind: 'list', keyPrefix: 'expense:' },
  ]),
  screensJson: '[]',
};
const { actionsJson: _declared, screensJson: _screens, ...GOOD_REST } = GOOD;
const PARSED = { ...GOOD_REST, actions: JSON.parse(GOOD.actionsJson), screens: [] };

const reply = (value: unknown) => new Response(JSON.stringify({
  content: [{ type: 'text', text: JSON.stringify(value) }], stop_reason: 'end_turn', usage: {},
}), { status: 200, headers: { 'Content-Type': 'application/json' } });

describe('a Sustainment built from a request alone', () => {
  it('offers the request, not a definition, as the way a new app is made', () => {
    const create = tools.SUSTAINMENT_TOOLS.find((t: { name: string }) => t.name === 'createSustainment');
    expect(create.input_schema.properties.request).toBeTruthy();
    expect(Object.keys(create.input_schema.properties)).not.toContain('functions');
    for (const name of ['getSustainmentApp', 'updateSustainmentApp', 'updateSustainmentAppData', 'restoreSustainmentApp']) {
      expect(tools.SUSTAINMENT_TOOL_NAMES.has(name)).toBe(true);
    }
  });

  it('gives the builder no house concepts to build from', () => {
    for (const word of ['sustainment/v0', 'definition document', 'norms', 'ledger', 'CEL', 'types and screens']) {
      expect(app.APP_BUILDER_SYSTEM).not.toContain(word);
    }
    expect(app.APP_BUILDER_SYSTEM).toContain('Build exactly the app the request describes');
    // The runtime reads save() as the whole state; a builder told only
    // "changed keys are sent" saved patches and erased the rest (live CRM).
    expect(app.APP_BUILDER_SYSTEM).toContain('save() takes the WHOLE next state, never a patch');
    // Guardrails, not a design system: the roles of the host's variables and
    // the ways an app breaks, with layout and taste left to the builder.
    for (const rule of ['never a surface variable', 'no hard-coded white', 'Nothing may overflow', 'never emoji']) {
      expect(app.APP_BUILDER_SYSTEM).toContain(rule);
    }
  });

  it('refuses code that does not run in the runtime', () => {
    expect(app.parseSustainmentApp(GOOD)).toEqual(PARSED);
    expect(() => app.parseSustainmentApp({ ...GOOD, js: 'if (' })).toThrow(/does not parse/);
    expect(() => app.parseSustainmentApp({ ...GOOD, js: "fetch('/x')" })).toThrow(/network/);
    expect(() => app.parseSustainmentApp({ ...GOOD, html: '<script>x()</script>' })).toThrow(/html/);
    expect(() => app.parseSustainmentApp({ ...GOOD, html: ' ' })).toThrow(/html is empty/);
    // Places belong to Clayware's sidebar: declared, and read by the app.
    const screensJson = JSON.stringify([{ id: 'dashboard', label: 'ダッシュボード', icon: 'layout-dashboard' }, { id: 'vehicles', label: '車両', icon: 'truck' }]);
    expect(app.parseSustainmentApp({ ...GOOD, screensJson, js: 'clayware.onScreen(() => {});' }).screens).toHaveLength(2);
    expect(() => app.parseSustainmentApp({ ...GOOD, screensJson })).toThrow(/never reads/);
    expect(() => app.parseAppScreens([{ id: 'only', label: '一つ' }])).toThrow(/2 to 12/);
    expect(() => app.parseAppScreens([{ id: 'a', label: 'A' }, { id: 'a', label: 'B' }])).toThrow(/unique/);
  });

  it('keeps static a page, mechanically', () => {
    const page = { ...GOOD, actionsJson: '[]', js: "document.getElementById('list').textContent = '料金';" };
    expect(app.parseSustainmentApp(page, 'static').actions).toEqual([]);
    expect(app.parseSustainmentApp({ ...page, js: '' }, 'static').js).toBe('');
    expect(() => app.parseSustainmentApp({ ...GOOD, js: '' })).toThrow(/saved-data app js is empty/);
    expect(() => app.parseSustainmentApp(GOOD, 'static')).toThrow(/static/);
    expect(() => app.parseSustainmentApp({ ...page, js: 'clayware.save({})' }, 'static')).toThrow(/static/);
    expect(() => app.parseSustainmentApp({ ...page, js: "clayware['save']({})" }, 'static')).toThrow(/static/);
    const screensJson = JSON.stringify([{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }]);
    expect(() => app.parseSustainmentApp({ ...page, screensJson, js: 'clayware.onScreen(() => {});' }, 'static')).toThrow(/static/);
  });

  it('sends a broken first answer back once, with what was wrong', async () => {
    const bodies: string[] = [];
    let calls = 0;
    const fetchImpl = (async (_url: string, init: { body: string }) => {
      bodies.push(init.body);
      calls += 1;
      return reply(calls === 1 ? { ...GOOD, js: 'if (' } : GOOD);
    }) as typeof fetch;
    const built = await app.buildSustainmentApp('経費を記録したい', '経費', null, { apiKey: 'test', fetchImpl });
    expect(built.source).toEqual(PARSED);
    expect(calls).toBe(2);
    expect(bodies[1]).toContain('does not parse');
    // The builder saw the request and nothing of the definition kernel.
    expect(bodies[0]).toContain('経費を記録したい');
    expect(bodies[0]).not.toContain('sustainment/v0');
  });

  it('reads an app and writes its data key by key', async () => {
    const row = {
      id: '184df4d7-b91f-4c7c-9b6d-cc5130ae7346', activity_space_id: '2c9f3b7b-7557-451b-92b0-9a4e7f396c27',
      name: '経費', app_request: '経費を記録したい', app_source: GOOD,
      app_state: { 'expense:1': { amount: 500 } }, app_revision: 1,
    };
    const db = {
      from: () => {
        const q = { select: () => q, eq: () => q, order: () => q, limit: async () => ({ data: [{ revision: 1, request: row.app_request, created_at: '2026-12-12' }], error: null }), maybeSingle: async () => ({ data: row, error: null }) };
        return q;
      },
      rpc: async (fn: string, a: { p_set: Record<string, unknown>; p_unset: string[] }) => {
        expect(fn).toBe('merge_sustainment_app_state');
        const state = { ...row.app_state, ...a.p_set } as Record<string, unknown>;
        for (const k of a.p_unset) delete state[k];
        return { data: state, error: null };
      },
    };
    const read = await app.runAppTool(db, 'getSustainmentApp', { id: row.id });
    expect(read.ok).toBe(true);
    expect(read.data.dataGuide).toBe(GOOD.dataGuide);
    expect(read.data.source).toBeUndefined();
    expect(read.data.versions).toHaveLength(1);
    const written = await app.runAppTool(db, 'updateSustainmentAppData', {
      id: row.id, set: { 'expense:2': { amount: 900 } },
    });
    expect(written.data.state).toEqual({ 'expense:1': { amount: 500 }, 'expense:2': { amount: 900 } });
  });
  it('calls a build older than the worker stopped, not building forever', async () => {
    const row = {
      id: '184df4d7-b91f-4c7c-9b6d-cc5130ae7346', activity_space_id: '2c9f3b7b-7557-451b-92b0-9a4e7f396c27',
      name: '経費', app_request: '経費を記録したい', app_source: null, app_state: {},
      app_revision: 0, app_building: true, app_error: null,
      updated_at: new Date(Date.now() - 300_000).toISOString(),
    };
    let cleared: Record<string, unknown> | null = null;
    const db = { from: () => {
      const q = {
        select: () => q, eq: () => q, maybeSingle: async () => ({ data: row, error: null }),
        update: (v: Record<string, unknown>) => { cleared = v; return q; },
      };
      return q;
    } };
    const read = await app.runAppTool(db, 'getSustainmentApp', { id: row.id });
    expect(read.data.building).toBe(false);
    expect(read.data.error).toContain('止まって');
    expect(cleared).toMatchObject({ app_building: false });
  });
  it('runs declared actions and refuses fields the app never declared', () => {
    const [add, list] = actions.parseAppActions(JSON.parse(GOOD.actionsJson));
    const planned = actions.planAppAction(add, {}, { amount: 900, memo: '電車' });
    const key = Object.keys(planned.set)[0];
    expect(key).toMatch(/^expense:/);
    expect(planned.result).toMatchObject({ amount: 900, memo: '電車' });
    expect(planned.result.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(actions.planAppAction(list, planned.set, {}).result).toHaveLength(1);
    expect(() => actions.planAppAction(add, {}, { amount: '900' })).toThrow(/number/);
    expect(() => actions.planAppAction(add, {}, { amount: 1, income: 1000000 })).toThrow(/income/);
    expect(() => actions.planAppAction(add, {}, {})).toThrow(/amount/);
  });
});
