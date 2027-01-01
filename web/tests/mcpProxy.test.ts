import { afterEach, describe, expect, it, vi } from 'vitest';
import { proxyToMcp } from '@/app/mcp/proxy';

// clayware.app/mcp is the address people are given; what it relays has to
// reach the Edge Function unchanged, and what comes back must not name it.
describe('the public MCP endpoint', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('relays the query, the token and the body, and answers under its own address', async () => {
    const upstream = vi.fn(async (url: string, init: RequestInit) => {
      void init;
      return new Response('{}', {
        status: 401,
        headers: { 'www-authenticate': `Bearer resource_metadata="${url.split('?')[0]}/.well-known/oauth-protected-resource"` },
      });
    });
    vi.stubGlobal('fetch', upstream);
    const res = await proxyToMcp(new Request('https://clayware.app/mcp?client=Codex%20CLI', {
      method: 'POST', headers: { authorization: 'Bearer t', 'content-type': 'application/json' }, body: '{"id":1}',
    }));
    const [url, init] = upstream.mock.calls[0];
    expect(new URL(url).searchParams.get('client')).toBe('Codex CLI');
    expect(new URL(url).pathname).toBe('/functions/v1/clayware-mcp');
    expect(new Headers(init.headers).get('authorization')).toBe('Bearer t');
    expect(new TextDecoder().decode(init.body as ArrayBuffer)).toBe('{"id":1}');
    expect(res.status).toBe(401);
    expect(res.headers.get('www-authenticate')).toBe('Bearer resource_metadata="https://clayware.app/mcp/.well-known/oauth-protected-resource"');
  });
});
