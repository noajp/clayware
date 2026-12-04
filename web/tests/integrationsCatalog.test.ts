import { describe, expect, it } from 'vitest';
import {
  CATALOG_CATEGORY_ORDER, CATEGORY_LABELS, INTEGRATION_PRESETS, buildIntegrationRow, catalogByCategory, catalogCardState, catalogGroups,
  connectionMethodOf, customPresetFor, darkIconFor, installedPresetIds,
  integrationStatus, isSafeEndpoint, matchesQuery, oauthProviderOf, presetById, presetMatchesQuery, readLastTest, signInUnfinished, signsInWithOAuth, testOutcomeLabel,
  type ConnectionMethod, type IntegrationDraft, type OAuthProvider,
} from '@/AIP/connectors/catalog';
import { GMAIL_MANIFEST } from '@/AIP/connectors/gmailManifest';
import { GOOGLE_CALENDAR_MANIFEST } from '@/AIP/connectors/googleCalendarManifest';

import { existsSync } from 'node:fs';

const server = await import(new URL('../../supabase/functions/_shared/integrationClient.ts', import.meta.url).pathname);

const SPACE = '00000000-0000-0000-0000-000000000001';
const draft: IntegrationDraft = { delegation: 'approve_each', enabled: true };

describe('integration presets', () => {
  it('have unique ids and safe fixed endpoints', () => {
    const ids = INTEGRATION_PRESETS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const p of INTEGRATION_PRESETS) {
      if (p.custom) expect(p.endpoint).toBeNull();
      else expect(isSafeEndpoint(p.endpoint!)).toBe(true);
    }
  });

  it('feature Linear first, then Asana and Google Drive', () => {
    expect(INTEGRATION_PRESETS.filter((p) => p.featured).map((p) => p.id)).toEqual(['linear', 'asana', 'google-drive']);
  });

  it('match the brief for each service', () => {
    expect(presetById('linear')).toMatchObject({ kind: 'mcp', endpoint: 'https://mcp.linear.app/mcp', auth: 'bearer', category: 'project' });
    expect(presetById('asana')).toMatchObject({ kind: 'http', endpoint: 'https://app.asana.com/api/1.0', auth: 'bearer' });
    expect(presetById('github')).toMatchObject({ kind: 'mcp', endpoint: 'https://api.githubcopilot.com/mcp/', category: 'development' });
    expect(presetById('slack')).toMatchObject({ kind: 'http', endpoint: 'https://slack.com/api', category: 'communication' });
    expect(presetById('google-drive')).toMatchObject({ auth: 'oauth' });
    expect(presetById('google-drive')).toMatchObject({ kind: 'http', endpoint: 'https://www.googleapis.com/drive/v3', category: 'files' });
    expect(presetById('google-drive')!.unavailableReason).toBeUndefined();
    expect(signsInWithOAuth(presetById('google-drive')!)).toBe(true);
    expect(presetById('gmail')).toMatchObject({ kind: 'http', endpoint: 'https://gmail.googleapis.com/gmail/v1/users/me', auth: 'oauth', category: 'communication' });
    expect(presetById('gmail')!.unavailableReason).toBeUndefined();
    expect(signsInWithOAuth(presetById('gmail')!)).toBe(true);
    expect(oauthProviderOf(presetById('gmail')!)).toBe('google');
    expect(presetById('google-calendar')).toMatchObject({ kind: 'http', endpoint: 'https://www.googleapis.com/calendar/v3', auth: 'oauth', category: 'communication' });
    expect(presetById('google-calendar')!.unavailableReason).toBeUndefined();
    expect(signsInWithOAuth(presetById('google-calendar')!)).toBe(true);
    expect(oauthProviderOf(presetById('google-calendar')!)).toBe('google');
    expect(signsInWithOAuth(presetById('linear')!)).toBe(false);
    expect(presetById('nope')).toBeNull();
  });
});

describe('bundled manifests', () => {
  it('a gmail row is born carrying its manifest; other presets start with none', () => {
    const gmail = buildIntegrationRow(presetById('gmail')!, SPACE, draft);
    expect(gmail.ok).toBe(true);
    if (gmail.ok) expect(gmail.row.manifest).toEqual(GMAIL_MANIFEST);
    const calendar = buildIntegrationRow(presetById('google-calendar')!, SPACE, draft);
    expect(calendar.ok).toBe(true);
    if (calendar.ok) expect(calendar.row.manifest).toEqual(GOOGLE_CALENDAR_MANIFEST);
    for (const id of ['google-drive', 'github', 'linear']) {
      const built = buildIntegrationRow(presetById(id)!, SPACE, draft);
      expect(built.ok).toBe(true);
      if (built.ok) expect(built.row.manifest).toBeNull();
    }
    const custom = buildIntegrationRow(customPresetFor('http'), SPACE, { ...draft, name: 'X', endpoint: 'https://api.example.com', auth: 'bearer' });
    expect(custom.ok).toBe(true);
    if (custom.ok) expect(custom.row.manifest).toBeNull();
  });
});

describe('connectionMethodOf', () => {
  // Every preset's method is pinned by id: a preset added without a
  // thought about how it connects fails here loudly.
  const EXPECTED: Record<string, ConnectionMethod> = {
    linear: 'token',
    asana: 'token',
    'google-drive': 'sign-in',
    gmail: 'sign-in',
    'google-calendar': 'sign-in',
    github: 'sign-in',
    'microsoft-365': 'sign-in',
    slack: 'token',
    deepseek: 'token',
    kimi: 'token',
    'custom-mcp': 'custom',
    'custom-http': 'custom',
    'custom-model': 'custom',
  };

  it('pins the method of all current presets', () => {
    expect(Object.keys(EXPECTED).sort()).toEqual(INTEGRATION_PRESETS.map((p) => p.id).sort());
    for (const p of INTEGRATION_PRESETS) expect(connectionMethodOf(p), p.id).toBe(EXPECTED[p.id]);
  });
});

describe('catalogGroups', () => {
  const CONFIGURED: Record<OAuthProvider, boolean | null> = { google: true, github: true, microsoft: true };
  const NONE_INSTALLED: ReadonlySet<string> = new Set();
  const ids = (groups: ReturnType<typeof catalogGroups>) =>
    groups.map((g) => ({ method: g.method, ids: g.cards.map((c) => c.preset.id), states: g.cards.map((c) => c.state) }));

  it('groups the whole catalog by method, in order, all ready', () => {
    expect(ids(catalogGroups(INTEGRATION_PRESETS, NONE_INSTALLED, CONFIGURED))).toEqual([
      { method: 'sign-in', ids: ['google-drive', 'gmail', 'google-calendar', 'github', 'microsoft-365'], states: ['ready', 'ready', 'ready', 'ready', 'ready'] },
      { method: 'token', ids: ['linear', 'asana', 'slack', 'deepseek', 'kimi'], states: ['ready', 'ready', 'ready', 'ready', 'ready'] },
      { method: 'custom', ids: ['custom-mcp', 'custom-http', 'custom-model'], states: ['ready', 'ready', 'ready'] },
    ]);
  });

  it('fed only the business presets, yields exactly the design groups', () => {
    const business = INTEGRATION_PRESETS.filter((p) => p.kind !== 'model');
    expect(ids(catalogGroups(business, NONE_INSTALLED, CONFIGURED))).toEqual([
      { method: 'sign-in', ids: ['google-drive', 'gmail', 'google-calendar', 'github', 'microsoft-365'], states: ['ready', 'ready', 'ready', 'ready', 'ready'] },
      { method: 'token', ids: ['linear', 'asana', 'slack'], states: ['ready', 'ready', 'ready'] },
      { method: 'custom', ids: ['custom-mcp', 'custom-http'], states: ['ready', 'ready'] },
    ]);
  });

  it('a provider the server has not configured makes its cards setup-needed, per provider', () => {
    const groups = catalogGroups(INTEGRATION_PRESETS, NONE_INSTALLED, { google: false, github: true, microsoft: false });
    const signIn = groups.find((g) => g.method === 'sign-in')!;
    expect(signIn.cards.map((c) => [c.preset.id, c.state])).toEqual([
      ['google-drive', 'setup-needed'],
      ['gmail', 'setup-needed'],
      ['google-calendar', 'setup-needed'],
      ['github', 'ready'],
      ['microsoft-365', 'setup-needed'],
    ]);
  });

  it('a provider still loading (null) reads as ready', () => {
    const groups = catalogGroups(INTEGRATION_PRESETS, NONE_INSTALLED, { google: null, github: null, microsoft: null });
    for (const g of groups) for (const c of g.cards) expect(c.state).toBe('ready');
  });

  it('excludes installed presets and omits a group they empty', () => {
    const installed = new Set(['google-drive', 'linear', 'asana', 'slack', 'deepseek', 'kimi']);
    expect(ids(catalogGroups(INTEGRATION_PRESETS, installed, CONFIGURED))).toEqual([
      { method: 'sign-in', ids: ['gmail', 'google-calendar', 'github', 'microsoft-365'], states: ['ready', 'ready', 'ready', 'ready'] },
      { method: 'custom', ids: ['custom-mcp', 'custom-http', 'custom-model'], states: ['ready', 'ready', 'ready'] },
    ]);
  });

  it('a custom preset is offered even when a row already carries its id', () => {
    const groups = catalogGroups(INTEGRATION_PRESETS, new Set(['custom-mcp']), CONFIGURED);
    expect(groups.find((g) => g.method === 'custom')!.cards.map((c) => c.preset.id)).toContain('custom-mcp');
  });
});

describe('installedPresetIds', () => {
  it('collects presets that have a row, ignoring rows without one', () => {
    expect([...installedPresetIds([{ preset: 'linear' }, { preset: null }, { preset: 'linear' }, { preset: 'slack' }])].sort()).toEqual(['linear', 'slack']);
  });
});

describe('isSafeEndpoint', () => {
  const cases = [
    'https://mcp.linear.app/mcp', 'https://api.example.com/v1', 'http://api.example.com', 'https://localhost./x', 'https://198.18.0.1/', 'https://[2606:4700::1111]/',
    'https://localhost/x', 'https://foo.localhost', 'https://printer.local', 'https://svc.internal',
    'https://intranet', 'https://user:pw@example.com', 'https://10.0.0.1', 'https://127.0.0.1',
    'https://169.254.169.254/latest', 'https://172.16.0.1', 'https://172.32.0.1', 'https://192.168.1.1',
    'https://100.64.0.1', 'https://8.8.8.8', 'https://[::1]/', 'https://[fd00::1]/', 'https://[2606:4700::1111]/',
    'ftp://example.com', 'not a url', '',
  ];

  it('agrees with the server rule on every case', () => {
    for (const c of cases) expect([c, isSafeEndpoint(c)]).toEqual([c, server.isSafeEndpoint(c)]);
  });

  it('accepts public https and rejects the rest', () => {
    expect(isSafeEndpoint('https://api.example.com/v1')).toBe(true);
    expect(isSafeEndpoint('http://api.example.com')).toBe(false);
    expect(isSafeEndpoint('https://192.168.1.1')).toBe(false);
    for (const bad of ['https://localhost./x', 'https://198.18.0.1/', 'https://[2606:4700::1111]/']) expect(isSafeEndpoint(bad)).toBe(false);
  });
});

describe('buildIntegrationRow', () => {
  it('fixes everything but delegation and enabled for a preset', () => {
    const r = buildIntegrationRow(presetById('linear')!, SPACE, { ...draft, name: 'ignored', endpoint: 'https://evil.example.com', delegation: 'full_delegation' });
    expect(r).toEqual({
      ok: true,
      row: expect.objectContaining({
        activity_space_id: SPACE, preset: 'linear', kind: 'mcp', name: 'Linear', endpoint: 'https://mcp.linear.app/mcp',
        auth_type: 'bearer', auth_header: null, delegation: 'full_delegation', enabled: true,
      }),
    });
  });

  it('builds an OAuth row for Google Drive, with no credential', () => {
    expect(buildIntegrationRow(presetById('google-drive')!, SPACE, draft)).toEqual({
      ok: true,
      row: expect.objectContaining({ preset: 'google-drive', kind: 'http', endpoint: 'https://www.googleapis.com/drive/v3', auth_type: 'oauth', auth_header: null }),
    });
  });

  it('refuses a preset that cannot be connected yet', () => {
    expect(buildIntegrationRow({ ...presetById('google-drive')!, unavailableReason: 'Not yet.' }, SPACE, draft)).toEqual({ ok: false, error: 'Not yet.' });
  });

  it('validates a custom connection', () => {
    const mcp = presetById('custom-mcp')!;
    expect(buildIntegrationRow(mcp, SPACE, { ...draft, name: ' ', endpoint: 'https://x.example.com' })).toEqual({ ok: false, error: 'Enter a name.' });
    expect(buildIntegrationRow(mcp, SPACE, { ...draft, name: 'Mine', endpoint: 'http://x.example.com' }).ok).toBe(false);
    expect(buildIntegrationRow(mcp, SPACE, { ...draft, name: 'Mine', endpoint: 'https://x.example.com', auth: 'header', authHeader: 'Bad Header' }).ok).toBe(false);
    expect(buildIntegrationRow(mcp, SPACE, { ...draft, name: 'Mine', endpoint: 'https://x.example.com', auth: 'header', authHeader: 'Host' }).ok).toBe(false);
    expect(buildIntegrationRow(mcp, SPACE, { ...draft, name: 'Mine', endpoint: 'https://x.example.com', auth: 'oauth' }).ok).toBe(false);
  });

  it('builds a custom API row with a header credential', () => {
    const r = buildIntegrationRow(presetById('custom-http')!, SPACE, { ...draft, name: ' Billing ', endpoint: ' https://billing.example.com/api ', auth: 'header', authHeader: 'X-API-Key' });
    expect(r).toEqual({
      ok: true,
      row: expect.objectContaining({ preset: 'custom-http', kind: 'http', name: 'Billing', endpoint: 'https://billing.example.com/api', auth_type: 'header', auth_header: 'X-API-Key' }),
    });
  });

  it('builds a model provider row that always sends its key as a bearer credential', () => {
    const r = buildIntegrationRow(presetById('custom-model')!, SPACE, { ...draft, name: 'GLM', endpoint: 'https://api.z.ai/api/anthropic', auth: 'header', authHeader: 'X-Key' });
    expect(r).toEqual({
      ok: true,
      row: expect.objectContaining({ preset: 'custom-model', kind: 'model', name: 'GLM', endpoint: 'https://api.z.ai/api/anthropic', auth_type: 'bearer', auth_header: null }),
    });
    expect(buildIntegrationRow(presetById('deepseek')!, SPACE, draft)).toEqual({
      ok: true,
      row: expect.objectContaining({ preset: 'deepseek', kind: 'model', endpoint: 'https://api.deepseek.com/anthropic', auth_type: 'bearer' }),
    });
  });

  it('shows a row without a known preset as the custom preset of its kind', () => {
    expect(customPresetFor('mcp').id).toBe('custom-mcp');
    expect(customPresetFor('http').id).toBe('custom-http');
    expect(customPresetFor('model').id).toBe('custom-model');
  });

  it('drops the header name unless auth is header', () => {
    const r = buildIntegrationRow(presetById('custom-mcp')!, SPACE, { ...draft, name: 'Mine', endpoint: 'https://x.example.com', auth: 'none', authHeader: 'X-Key' });
    expect(r.ok && r.row.auth_header).toBeNull();
  });
});

describe('readLastTest', () => {
  it('reads null for never-tested or malformed values', () => {
    for (const v of [null, undefined, 'ok', 1, [], {}, { ok: 'yes' }]) expect(readLastTest(v)).toBeNull();
  });

  it('reads an MCP result with tools', () => {
    expect(readLastTest({ ok: true, at: '2026-10-03T00:00:00Z', detail: '2', tool_count: 25, tools: [{ name: 'a', readOnly: true }, { name: 'b' }, { nope: 1 }] })).toEqual({
      ok: true, code: 'connected', at: '2026-10-03T00:00:00Z', detail: '2', toolCount: 25, tools: [{ name: 'a', readOnly: true }, { name: 'b', readOnly: false }], status: null,
    });
  });

  it('reads an HTTP result', () => {
    expect(readLastTest({ ok: false, detail: 'auth', status: 401 })).toEqual({ ok: false, code: 'error', at: null, detail: 'auth', toolCount: null, tools: [], status: 401 });
    expect(readLastTest({ ok: false, code: 'auth_failed', detail: '', status: 401 })?.code).toBe('auth_failed');
  });

  it('words every outcome, and only a verified one as connected', () => {
    expect(testOutcomeLabel('connected')).toBe('Connected');
    expect(testOutcomeLabel('reachable')).toMatch(/not checked/);
    for (const c of ['auth_failed', 'http_error', 'unreachable', 'blocked', 'oauth_required', 'oauth_expired', 'oauth_scope_missing', 'whatever']) expect(testOutcomeLabel(c)).not.toBe('Connected');
  });

  it('a grant behind the widened scope set is worded as read-only access (P2)', () => {
    expect(testOutcomeLabel('oauth_scope_missing')).toBe('No permission to send — read-only access');
  });
});

describe('preset logos', () => {
  const publicFile = (src: string) => new URL(`../public${src}`, import.meta.url).pathname;

  it('every service preset has a logo that exists, and only custom presets go without', () => {
    for (const p of INTEGRATION_PRESETS) {
      if (p.custom) { expect(p.icon).toBeNull(); continue; }
      expect(p.icon, p.id).toMatch(/^\/integrations\/.+\.svg$/);
      expect(existsSync(publicFile(p.icon!)), p.icon!).toBe(true);
      const dark = darkIconFor(p.icon!);
      if (dark) expect(existsSync(publicFile(dark)), dark).toBe(true);
    }
  });

  it('a one-color logo has a dark counterpart; a colored one does not', () => {
    expect(darkIconFor('/integrations/github.svg')).toBe('/integrations/github-dark.svg');
    expect(darkIconFor('/integrations/slack.svg')).toBeNull();
  });
});

describe('integrationStatus', () => {
  const tested = (code: string, ok: boolean) => ({ code, ok });

  it('off wins over any test result', () => {
    expect(integrationStatus({ enabled: false, last_test: tested('connected', true) })).toBe('off');
    expect(integrationStatus({ enabled: false, last_test: null })).toBe('off');
  });

  it('an enabled connection with no stored test is not-tested', () => {
    expect(integrationStatus({ enabled: true, last_test: null })).toBe('not-tested');
    expect(integrationStatus({ enabled: true, last_test: { malformed: true } })).toBe('not-tested');
  });

  it('a refused credential asks for action, ahead of the generic failure bucket', () => {
    for (const code of ['auth_failed', 'oauth_expired', 'oauth_required', 'oauth_scope_missing']) {
      expect(integrationStatus({ enabled: true, last_test: tested(code, false) })).toBe('action-needed');
    }
  });

  it('a checked credential is connected; a mere answer is reachable', () => {
    expect(integrationStatus({ enabled: true, last_test: tested('connected', true) })).toBe('connected');
    expect(integrationStatus({ enabled: true, last_test: tested('reachable', true) })).toBe('reachable');
  });

  it('any other failure is action-needed', () => {
    expect(integrationStatus({ enabled: true, last_test: tested('http_error', false) })).toBe('action-needed');
    expect(integrationStatus({ enabled: true, last_test: tested('unreachable', false) })).toBe('action-needed');
  });

  it('a sign-in connection holding no token needs action, whatever its last test says', () => {
    // An abandoned sign-in, or one waiting for an administrator's approval, writes no test.
    expect(integrationStatus({ enabled: true, last_test: null, auth_type: 'oauth', secret_id: null })).toBe('action-needed');
    expect(integrationStatus({ enabled: true, last_test: tested('connected', true), auth_type: 'oauth', secret_id: null })).toBe('action-needed');
    // Off still wins.
    expect(integrationStatus({ enabled: false, last_test: null, auth_type: 'oauth', secret_id: null })).toBe('off');
  });

  it('a signed-in connection, a key-based one without its key, or a row read without the token column keep their old meaning', () => {
    expect(integrationStatus({ enabled: true, last_test: null, auth_type: 'oauth', secret_id: 'tok' })).toBe('not-tested');
    expect(integrationStatus({ enabled: true, last_test: tested('connected', true), auth_type: 'oauth', secret_id: 'tok' })).toBe('connected');
    expect(integrationStatus({ enabled: true, last_test: null, auth_type: 'bearer', secret_id: null })).toBe('not-tested');
    expect(integrationStatus({ enabled: true, last_test: null, auth_type: 'oauth' })).toBe('not-tested');
  });
});

describe('signInUnfinished', () => {
  it('is a sign-in connection that says it holds no token', () => {
    expect(signInUnfinished({ auth_type: 'oauth', secret_id: null })).toBe(true);
    expect(signInUnfinished({ auth_type: 'oauth', secret_id: 'tok' })).toBe(false);
    expect(signInUnfinished({ auth_type: 'oauth' })).toBe(false);
    expect(signInUnfinished({ auth_type: 'header', secret_id: null })).toBe(false);
  });
});

describe('catalogByCategory', () => {
  const CONFIGURED: Record<OAuthProvider, boolean | null> = { google: true, github: true, microsoft: true };
  const shape = (groups: ReturnType<typeof catalogByCategory>) =>
    groups.map((g) => ({ category: g.category, ids: g.cards.map((c) => c.preset.id) }));

  it('groups the built-in services by purpose, in order, leaving out models and custom connections', () => {
    expect(shape(catalogByCategory(INTEGRATION_PRESETS, new Set(), CONFIGURED))).toEqual([
      { category: 'communication', ids: ['gmail', 'google-calendar', 'microsoft-365', 'slack'] },
      { category: 'files', ids: ['google-drive'] },
      { category: 'project', ids: ['linear', 'asana'] },
      { category: 'development', ids: ['github'] },
    ]);
  });

  it('leaves out what the Space already has and drops a section that empties', () => {
    expect(shape(catalogByCategory(INTEGRATION_PRESETS, new Set(['google-drive', 'slack', 'custom-mcp']), CONFIGURED))).toEqual([
      { category: 'communication', ids: ['gmail', 'google-calendar', 'microsoft-365'] },
      { category: 'project', ids: ['linear', 'asana'] },
      { category: 'development', ids: ['github'] },
    ]);
  });

  it('marks a sign-in service whose provider is not set up on the server, and only that', () => {
    const groups = catalogByCategory(INTEGRATION_PRESETS, new Set(), { google: true, github: true, microsoft: false });
    const states = Object.fromEntries(groups.flatMap((g) => g.cards.map((c) => [c.preset.id, c.state])));
    expect(states['microsoft-365']).toBe('setup-needed');
    expect(states.gmail).toBe('ready');
    expect(states.slack).toBe('ready');
  });

  it('every purpose in the order has a heading, and every built-in business service lands in a section', () => {
    for (const c of CATALOG_CATEGORY_ORDER) expect(CATEGORY_LABELS[c]).toBeTruthy();
    const shown = new Set(catalogByCategory(INTEGRATION_PRESETS, new Set(), CONFIGURED).flatMap((g) => g.cards.map((c) => c.preset.id)));
    for (const p of INTEGRATION_PRESETS) {
      if (!p.custom && p.kind !== 'model') expect(shown.has(p.id), p.id).toBe(true);
    }
  });
});

describe('catalogCardState', () => {
  it('reads a provider still loading as ready (the dialog re-checks)', () => {
    expect(catalogCardState(presetById('gmail')!, { google: null, github: null, microsoft: null })).toBe('ready');
    expect(catalogCardState(presetById('gmail')!, { google: false, github: true, microsoft: true })).toBe('setup-needed');
    // A credential preset has no provider to set up.
    expect(catalogCardState(presetById('linear')!, { google: false, github: false, microsoft: false })).toBe('ready');
  });
});

describe('matchesQuery', () => {
  it('matches every word anywhere, ignoring case and full-width letters', () => {
    expect(matchesQuery(['Google Drive', 'Search files'], 'drive')).toBe(true);
    expect(matchesQuery(['Google Drive', 'Search files'], 'ＤＲＩＶＥ')).toBe(true);
    expect(matchesQuery(['Google Drive', 'Search files'], 'google files')).toBe(true);
    expect(matchesQuery(['Google Drive', 'Search files'], 'google slack')).toBe(false);
  });

  it('matches everything for an empty query and skips missing texts', () => {
    expect(matchesQuery(['Slack'], '   ')).toBe(true);
    expect(matchesQuery([null, undefined, 'Slack'], 'slack')).toBe(true);
  });
});

describe('presetMatchesQuery', () => {
  it('finds a service by name, maker, description or purpose, in English', () => {
    expect(presetMatchesQuery(presetById('google-drive')!, 'drive')).toBe(true);
    expect(presetMatchesQuery(presetById('gmail')!, 'google')).toBe(true);
    expect(presetMatchesQuery(presetById('slack')!, 'channels')).toBe(true);
    expect(presetMatchesQuery(presetById('linear')!, 'project management')).toBe(true);
    expect(presetMatchesQuery(presetById('linear')!, 'slack')).toBe(false);
  });

  it('also finds it in the reader’s language through the translation', () => {
    const ja: Record<string, string> = { 'Project management': 'プロジェクト管理' };
    const translate = (s: string) => ja[s] ?? s;
    expect(presetMatchesQuery(presetById('asana')!, 'プロジェクト', translate)).toBe(true);
    expect(presetMatchesQuery(presetById('slack')!, 'プロジェクト', translate)).toBe(false);
  });
});

describe('preset docs links', () => {
  it('point at https pages, and every built-in business service has one', () => {
    for (const p of INTEGRATION_PRESETS) {
      if (p.docsUrl) expect(new URL(p.docsUrl).protocol, p.id).toBe('https:');
      if (!p.custom && p.kind !== 'model') expect(p.docsUrl, p.id).toBeTruthy();
    }
  });
});

describe('toolsUndeclared', () => {
  const ok = { ok: true, code: 'connected', at: '2026-11-08T00:00:00Z' };
  it('flags a tested MCP connection that holds no manifest as action-needed', async () => {
    const cat = await import('@/AIP/connectors/catalog');
    const row = { enabled: true, kind: 'mcp', manifest: null, last_test: ok, auth_type: 'oauth', secret_id: 's' };
    expect(cat.toolsUndeclared(row)).toBe(true);
    expect(cat.integrationStatus(row)).toBe('action-needed');
  });
  it('leaves a connection with a manifest, an API, or a row read without the column alone', async () => {
    const cat = await import('@/AIP/connectors/catalog');
    expect(cat.integrationStatus({ enabled: true, kind: 'mcp', manifest: { version: 1, commands: [] }, last_test: ok })).toBe('connected');
    expect(cat.integrationStatus({ enabled: true, kind: 'http', manifest: null, last_test: ok })).toBe('connected');
    expect(cat.integrationStatus({ enabled: true, kind: 'mcp', last_test: ok })).toBe('connected');
  });
});

