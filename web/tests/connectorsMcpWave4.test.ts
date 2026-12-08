import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const clientMod = await import(new URL('../../supabase/functions/_shared/integrationClient.ts', import.meta.url).pathname);
const manifestMod = await import(new URL('../../supabase/functions/_shared/connectorManifest.ts', import.meta.url).pathname);
const retestMod = await import(new URL('../../supabase/functions/_shared/connectionRetest.ts', import.meta.url).pathname);
const connToolsMod = await import(new URL('../../supabase/functions/_shared/connectionTools.ts', import.meta.url).pathname);
const discoveryMod = await import(new URL('../../supabase/functions/_shared/mcpAuthDiscovery.ts', import.meta.url).pathname);
const mcpOauthMod = await import(new URL('../../supabase/functions/clayware-mcp/oauth.ts', import.meta.url).pathname);
const runnerMod = await import(new URL('../../supabase/functions/_shared/runnerTools.ts', import.meta.url).pathname);
const catalogMod = await import(new URL('../../supabase/functions/_shared/catalog.ts', import.meta.url).pathname);

describe('Wave 4.6 connectors-mcp', () => {
  describe('CM-06 OAuth retest & system connection_asks entry', () => {
    it('includes OAuth rows with secret_id at 1-day interval and validates migration', () => {
      const now = new Date('2026-12-08T12:00:00Z');
      const settings = new Map([['s1', { activity_space_id: 's1', enabled: true, intervalDays: 7 }]]);
      const due = retestMod.dueRetests([
        {
          id: 'oauth-signed', activity_space_id: 's1', kind: 'mcp', auth_type: 'oauth',
          secret_id: 'sec-1', enabled: true, last_test: { at: '2026-12-07T00:00:00Z' },
        },
        {
          id: 'oauth-unsigned', activity_space_id: 's1', kind: 'mcp', auth_type: 'oauth',
          secret_id: null, enabled: true, last_test: { at: '2026-12-01T00:00:00Z' },
        },
        {
          id: 'oauth-fresh', activity_space_id: 's1', kind: 'mcp', auth_type: 'oauth',
          secret_id: 'sec-2', enabled: true, last_test: { at: '2026-12-08T06:00:00Z' },
        },
      ], settings, now, 10);
      expect(due.map((r: { id: string }) => r.id)).toEqual(['oauth-signed']);

      const sql = readFileSync(resolve(__dirname, '../../supabase/migrations/20270306090000_connection_asks_system_entry.sql'), 'utf8');
      expect(sql).toContain("to_regclass('public.connection_asks')");
      expect(sql).toContain("'system'");
    });
  });

  describe('CM-07 foldCallContent', () => {
    it('folds text, resource, resource_link, structuredContent, and 1-line image summary without leaking base64', () => {
      const fakeBase64 = 'A'.repeat(16_000);
      const folded = clientMod.foldCallContent({
        content: [
          { type: 'text', text: 'Summary line' },
          { type: 'image', mimeType: 'image/png', data: fakeBase64 },
          { type: 'resource', resource: { uri: 'file:///a.txt', text: 'embedded body' } },
          { type: 'resource_link', uri: 'https://example.com/doc', name: 'Spec Doc', description: 'Main spec' },
        ],
        structuredContent: { count: 42 },
      });
      expect(folded).toContain('Summary line');
      expect(folded).toContain('[image: image/png, ~12 KB]');
      expect(folded).not.toContain('AAAA');
      expect(folded).toContain('[resource: file:///a.txt]\nembedded body');
      expect(folded).toContain('[resource_link] Spec Doc (https://example.com/doc) — Main spec');
      expect(folded).toContain('{"count":42}');
    });
  });

  describe('CM-08 tool annotations & CM-11/CM-12 reserved MCP commands & CM-14 diff', () => {
    it('sets reversibility=none for destructive tools, preserves reserved @resources/@prompts commands, and diffs tool lists', () => {
      const prior = {
        version: 1,
        defaults: { read: 'allow', write: 'ask' },
        commands: [
          { name: 'resources_list', action: 'resources.list', effect: 'read', permission: 'allow', mcp: '@resources/list' },
          { name: 'prompts_get', action: 'prompts.get', effect: 'read', permission: 'allow', mcp: '@prompts/get' },
          { name: 'old_tool', action: 'old_tool', effect: 'read', mcp: 'old_tool' },
        ],
      };
      const built = manifestMod.manifestFromTools([
        { name: 'delete_repo', description: 'Deletes repo', readOnly: false, destructive: true, title: 'Delete repository' },
        { name: 'list_issues', description: 'Lists issues', readOnly: true },
      ], prior);
      const cmds = built.commands as Record<string, unknown>[];
      expect(cmds.some((c) => c.mcp === '@resources/list')).toBe(true);
      expect(cmds.some((c) => c.mcp === '@prompts/get')).toBe(true);
      const del = cmds.find((c) => c.mcp === 'delete_repo');
      expect(del?.reversibility).toBe('none');
      expect(del?.present).toEqual({ title: 'Delete repository' });

      expect(clientMod.DEFAULT_MCP_PROTOCOL_VERSION).toBe('2025-11-25');
      expect(manifestMod.diffManifestTools(['a', 'b'], ['b', 'c', 'd'])).toEqual({
        added: ['c', 'd'],
        removed: ['a'],
      });
    });
  });

  describe('CM-09 searchConnectorDirectory', () => {
    it('searches built-in presets and registers searchConnectorDirectory as a read catalog tool', () => {
      const hits = connToolsMod.searchConnectorDirectoryMatches('github');
      expect(hits.some((h: { id: string }) => h.id === 'github')).toBe(true);
      const tool = catalogMod.catalogTool('searchConnectorDirectory');
      expect(tool?.area).toBe('connection');
      expect(tool?.effect).toBe('read');
    });
  });

  describe('CM-10 MCP OAuth discovery (tested against clayware-mcp/oauth.ts output)', () => {
    it('parses clayware-mcp WWW-Authenticate & protected resource metadata and validates issuer + SSRF', async () => {
      const supabaseUrl = 'https://demo.supabase.co';
      const header = mcpOauthMod.wwwAuthenticate(supabaseUrl, null);
      const parsed = discoveryMod.parseWwwAuthenticate(header);
      expect(parsed?.scheme).toBe('Bearer');
      expect(parsed?.resourceMetadata).toBe('https://demo.supabase.co/functions/v1/clayware-mcp/.well-known/oauth-protected-resource');

      const prm = mcpOauthMod.protectedResourceMetadata(supabaseUrl);
      const mockFetch = async (url: string) => {
        if (url === parsed?.resourceMetadata) {
          return new Response(JSON.stringify(prm), { status: 200, headers: { 'content-type': 'application/json' } });
        }
        if (url === 'https://demo.supabase.co/.well-known/oauth-authorization-server/auth/v1') {
          return new Response(JSON.stringify({
            issuer: 'https://demo.supabase.co/auth/v1',
            authorization_endpoint: 'https://demo.supabase.co/auth/v1/oauth/authorize',
            token_endpoint: 'https://demo.supabase.co/auth/v1/oauth/token',
            registration_endpoint: 'https://demo.supabase.co/auth/v1/oauth/register',
            scopes_supported: ['email', 'profile'],
          }), { status: 200, headers: { 'content-type': 'application/json' } });
        }
        return new Response('not found', { status: 404 });
      };

      const discovered = await discoveryMod.discoverMcpOAuth(
        'https://demo.supabase.co/functions/v1/clayware-mcp',
        header,
        mockFetch,
      );
      expect(discovered).toEqual({
        resource: 'https://demo.supabase.co/functions/v1/clayware-mcp',
        issuer: 'https://demo.supabase.co/auth/v1',
        authorizationEndpoint: 'https://demo.supabase.co/auth/v1/oauth/authorize',
        tokenEndpoint: 'https://demo.supabase.co/auth/v1/oauth/token',
        registrationEndpoint: 'https://demo.supabase.co/auth/v1/oauth/register',
        scopes: ['email', 'profile'],
      });

      // Rejects issuer mismatch and private/unsafe endpoints
      expect(discoveryMod.parseAuthorizationServerMetadata({
        issuer: 'https://evil.example.com',
        authorization_endpoint: 'https://evil.example.com/auth',
        token_endpoint: 'https://evil.example.com/token',
      }, 'https://demo.supabase.co/auth/v1')).toBeNull();
      expect(discoveryMod.parseAuthorizationServerMetadata({
        issuer: 'https://demo.supabase.co/auth/v1',
        authorization_endpoint: 'http://127.0.0.1/auth',
        token_endpoint: 'https://demo.supabase.co/auth/v1/token',
      }, 'https://demo.supabase.co/auth/v1')).toBeNull();
    });
  });

  describe('CM-15 external runner delegation', () => {
    it('registers listDelegatedElements (read) and delegateToRunner (write) and identifies claude-code runner', () => {
      expect(runnerMod.isExternallyDelegatedRunner('claude-code')).toBe(true);
      expect(runnerMod.isExternallyDelegatedRunner(null)).toBe(false);
      expect(catalogMod.catalogTool('listDelegatedElements')?.effect).toBe('read');
      expect(catalogMod.catalogTool('delegateToRunner')?.effect).toBe('write');
    });
  });
});
