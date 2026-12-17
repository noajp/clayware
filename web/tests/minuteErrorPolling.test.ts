import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readSessionWithin } from '../src/hooks/authSession';

// 2026-12-16: the every-minute automations tick carried deterministic
// errors — drive_engagements filtered on a column it does not have
// (the table's column is `state`), and a hanging Auth left the app
// skeleton up forever. The connection-retest and failure-mode halves
// are pinned in their own tests.

const automations = readFileSync(
  new URL('../../supabase/functions/automations/index.ts', import.meta.url),
  'utf8',
);
const migration = readFileSync(
  new URL('../../supabase/migrations/20270224100000_drive_engagements.sql', import.meta.url),
  'utf8',
);

describe('drive_engagements column', () => {
  it('the tick filters on state, the column the table has', () => {
    expect(migration).toContain("state text not null default 'active'");
    expect(automations).toContain('from("drive_engagements").select("root_element_id").eq("state", "active")');
    expect(automations).not.toContain('drive_engagements").select("root_element_id").eq("status"');
  });
});

describe('readSessionWithin', () => {
  it('returns a session that settles in time', async () => {
    await expect(readSessionWithin(Promise.resolve('s'), 50)).resolves.toEqual({ ok: true, value: 's' });
  });
  it('a hanging read is unknown, not forever', async () => {
    await expect(readSessionWithin(new Promise(() => {}), 10)).resolves.toEqual({ ok: false });
  });
  it('a rejection is unknown, not unhandled', async () => {
    await expect(readSessionWithin(Promise.reject(new Error('504')), 50)).resolves.toEqual({ ok: false });
  });
});
