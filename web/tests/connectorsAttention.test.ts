import { describe, expect, it } from 'vitest';
import { attentionItems } from '@/AIP/connectors/connectorsAttention';

// What the top of Settings › Connectors lists as waiting on a person.

const draft = (id: string, status: string, createdBy = 'me') => ({ id, name: `Draft ${id}`, status, created_by: createdBy }) as never;
const conn = (over: Record<string, unknown>) => ({
  id: 'c', name: 'Conn', kind: 'http', preset: null, icon: null, enabled: true,
  last_test: { ok: true, code: 'connected' }, auth_type: 'bearer', secret_id: 's', ...over,
}) as never;
const login = (over: Record<string, unknown>) => ({
  id: 'l', origin: 'https://portal.example.com', label: null, secret_id: 's', last_test: null, ...over,
}) as never;

const pick = (items: ReturnType<typeof attentionItems>) => items.map((i) => [i.kind, i.id, i.reason]);

describe('attentionItems', () => {
  it('lists a draft whose AI is asking, then one waiting for review, and skips drafts still working', () => {
    const items = attentionItems({ userId: 'me',
      drafts: [draft('r', 'awaiting_review'), draft('q', 'awaiting_input'), draft('w', 'drafting'), draft('t', 'testing'), draft('a', 'active')],
      integrations: [], siteLogins: [], isOwner: true,
    });
    expect(pick(items)).toEqual([
      ['draft-question', 'q', 'The AI is asking you something'],
      ['draft-review', 'r', 'Waiting for your review'],
    ]);
  });

  it('tells someone who did not start the draft who it waits on instead of asking them', () => {
    const items = attentionItems({ userId: 'me',
      drafts: [draft('q', 'awaiting_input', 'someone-else'), draft('r', 'awaiting_review', 'someone-else')], integrations: [], siteLogins: [], isOwner: false,
    });
    expect(items.map((i) => i.reason)).toEqual(['The AI is waiting for the person who started it', 'Waiting for an owner’s review']);
  });

  it('asks whoever started the draft, owner or not — only the starter can answer the drafting AI', () => {
    const ownerNotStarter = attentionItems({ userId: 'me', drafts: [draft('q', 'awaiting_input', 'someone-else')], integrations: [], siteLogins: [], isOwner: true });
    expect(ownerNotStarter.map((i) => i.reason)).toEqual(['The AI is waiting for the person who started it']);
    const memberStarter = attentionItems({ userId: 'me', drafts: [draft('q', 'awaiting_input', 'me')], integrations: [], siteLogins: [], isOwner: false });
    expect(memberStarter.map((i) => i.reason)).toEqual(['The AI is asking you something']);
    const signedOut = attentionItems({ userId: null, drafts: [draft('q', 'awaiting_input', 'me')], integrations: [], siteLogins: [], isOwner: true });
    expect(signedOut.map((i) => i.reason)).toEqual(['The AI is waiting for the person who started it']);
  });

  it('lists a connection that stopped working, with the test’s reason', () => {
    const items = attentionItems({ userId: 'me',
      drafts: [], siteLogins: [], isOwner: true,
      integrations: [
        conn({ id: 'ok' }),
        conn({ id: 'bad', last_test: { ok: false, code: 'auth_failed' } }),
        conn({ id: 'off', enabled: false, last_test: { ok: false, code: 'auth_failed' } }),
        conn({ id: 'model', kind: 'model', last_test: { ok: false, code: 'auth_failed' } }),
      ],
    });
    expect(pick(items)).toEqual([['connection', 'bad', 'Authentication failed']]);
  });

  it('lists a sign-in connection that holds no token as a sign-in that has not finished', () => {
    const items = attentionItems({ userId: 'me',
      drafts: [], siteLogins: [], isOwner: true,
      integrations: [
        conn({ id: 'abandoned', auth_type: 'oauth', secret_id: null, last_test: null }),
        conn({ id: 'signed-in', auth_type: 'oauth', secret_id: 'tok' }),
        conn({ id: 'key-not-set', auth_type: 'bearer', secret_id: null, last_test: null }),
      ],
    });
    expect(pick(items)).toEqual([['connection', 'abandoned', 'Sign-in hasn’t finished']]);
  });

  it('lists a site login whose sign-in was refused, by its label or origin', () => {
    const items = attentionItems({ userId: 'me',
      drafts: [], integrations: [], isOwner: true,
      siteLogins: [
        login({ id: 'fine' }),
        login({ id: 'refused', last_test: { ok: false, code: 'auth_failed' } }),
        login({ id: 'named', label: 'Supplier portal', last_test: { ok: false, code: 'auth_failed' } }),
      ],
    });
    expect(items.map((i) => [i.kind, i.id, i.name])).toEqual([
      ['site-login', 'refused', 'https://portal.example.com'],
      ['site-login', 'named', 'Supplier portal'],
    ]);
  });

  it('is empty when nothing waits on a person', () => {
    expect(attentionItems({ userId: 'me', drafts: [draft('a', 'active')], integrations: [conn({})], siteLogins: [login({})], isOwner: true })).toEqual([]);
  });
});

describe('attentionItems — connection asks (P-04)', () => {
  const NOW = new Date('2026-11-29T00:00:00.000Z');
  const ask = (over: Record<string, unknown>) => ({
    id: 'a1', name: 'Slack', preset_key: 'slack', integration_id: null,
    waiting_for: '週次レポートを送る', entry: 'external', requested_by: 'u-9',
    status: 'pending', expires_at: '2999-01-01T00:00:00.000Z', ...over,
  }) as never;
  const namedDraft = (id: string, status: string, nameKey: string) => ({ id, name: `Draft ${id}`, name_key: nameKey, status, created_by: 'me' }) as never;

  it('shows a pending ask for an unconnected service, with the work waiting and who asked', () => {
    const items = attentionItems({ userId: 'me', now: NOW,
      drafts: [], integrations: [], siteLogins: [], isOwner: true, asks: [ask({})],
    });
    expect(items).toHaveLength(1);
    const item = items[0];
    expect(item.kind).toBe('connection-ask');
    expect(item.id).toBe('a1');
    expect(item.name).toBe('Slack');
    expect(item.waitingFor).toBe('週次レポートを送る');
    expect(item.entry).toBe('external');
    expect(item.requestedBy).toBe('u-9');
    expect(item.presetKey).toBe('slack');
  });

  it('clears the ask when the connection has landed — no writer touches the ask', () => {
    const items = attentionItems({ userId: 'me', now: NOW,
      drafts: [], siteLogins: [], isOwner: true, asks: [ask({})],
      integrations: [conn({ id: 'c1', name: 'Slack', preset: 'slack' })],
    });
    expect(items).toEqual([]);
  });

  it('keeps the ask standing when its connection exists but is off — the ask is the only surface naming the wait', () => {
    const items = attentionItems({ userId: 'me', now: NOW,
      drafts: [], siteLogins: [], isOwner: true, asks: [ask({})],
      integrations: [conn({ id: 'c1', name: 'Slack', preset: 'slack', enabled: false })],
    });
    // The row is off, so no 'connection' item stands for it; the ask is
    // the only surface naming the wait.
    expect(items.map((i) => i.kind)).toEqual(['connection-ask']);
  });

  it('folds an ask into the strip’s own row when that connection already stands as broken', () => {
    const items = attentionItems({ userId: 'me', now: NOW,
      drafts: [], siteLogins: [], isOwner: true, asks: [ask({ integration_id: 'c1' })],
      integrations: [conn({ id: 'c1', name: 'Slack', preset: 'slack', last_test: { ok: false, code: 'auth_failed' } })],
    });
    expect(items.map((i) => [i.kind, i.id])).toEqual([['connection', 'c1']]);
  });

  it('does not double-display an ask whose service an open draft is already working on', () => {
    const items = attentionItems({ userId: 'me', now: NOW,
      integrations: [], siteLogins: [], isOwner: true,
      drafts: [namedDraft('d1', 'awaiting_input', 'slack')],
      asks: [ask({})],
    });
    expect(items.map((i) => i.kind)).toEqual(['draft-question']);
  });

  it('shows the ask again once the draft is no longer open and nothing connected', () => {
    const items = attentionItems({ userId: 'me', now: NOW,
      integrations: [], siteLogins: [], isOwner: true,
      drafts: [namedDraft('d1', 'expired', 'slack')],
      asks: [ask({})],
    });
    expect(items.map((i) => i.kind)).toEqual(['connection-ask']);
  });

  it('a dismissed or lapsed ask does not stand', () => {
    const items = attentionItems({ userId: 'me', now: NOW,
      drafts: [], integrations: [], siteLogins: [], isOwner: true,
      asks: [ask({ id: 'gone', status: 'dismissed' }), ask({ id: 'stale', expires_at: '2000-01-01T00:00:00.000Z' })],
    });
    expect(items).toEqual([]);
  });

  it('says a tested MCP connection with no declared tools needs testing again, not “Connected”', () => {
    const items = attentionItems({ userId: 'me', drafts: [], siteLogins: [], isOwner: true,
      integrations: [conn({ id: 'gh', kind: 'mcp', manifest: null })] });
    expect(pick(items)).toEqual([['connection', 'gh', 'Test the connection again to make its tools usable']]);
  });
});
