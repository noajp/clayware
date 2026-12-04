import { describe, expect, it } from 'vitest';
import { GOOGLE_CALENDAR_MANIFEST } from '@/AIP/connectors/googleCalendarManifest';
import {
  canonicalJson, draftPermissionHashWeb, draftStructureHashWeb,
} from '@/AIP/connectors/draftModel';

const cm = await import(new URL('../../supabase/functions/_shared/connectorManifest.ts', import.meta.url).pathname);
const cd = await import(new URL('../../supabase/functions/_shared/connectorDraft.ts', import.meta.url).pathname);
const gm = await import(new URL('../../supabase/functions/_shared/googleCalendarManifest.ts', import.meta.url).pathname);
const oauth = await import(new URL('../../supabase/functions/_shared/googleOAuth.ts', import.meta.url).pathname);
const it8 = await import(new URL('../../supabase/functions/_shared/integrationTools.ts', import.meta.url).pathname);
const vr = await import(new URL('../../supabase/functions/_shared/activity/verifyReads.ts', import.meta.url).pathname);

// The Google Calendar manifest (GAP-06 / benchmark G2): the Calendar
// API's resources declared in the manifest grammar and bundled with
// the first-party google-calendar preset — the read pair
// (calendar_list_events / calendar_read_event) and the writes
// (calendar_create_event, verified by read-back and undoable by
// delete; calendar_update_event, verified by read-back;
// calendar_delete_event, irreversible by declaration). The manifest
// exists twice — the browser writes it into the row at creation, the
// server declares the same content — and the two must agree in every
// way that binds: the raw content, and the structure / permission
// hashes a review compares. The commands parse clean under the
// engine's own grammar, their requests build the Calendar API calls,
// and a connection test's manifest rebuild (manifestFromTools) leaves
// the declared commands exactly as stored.

const ENDPOINT = 'https://www.googleapis.com/calendar/v3';
const content = (manifest: unknown) => ({
  name: 'Google Calendar', endpoint: ENDPOINT, auth_type: 'oauth', auth_header: null, manifest, guide: null,
});

describe('the google calendar manifest twins', () => {
  it('hold the same content on the web and the server', () => {
    expect(canonicalJson(GOOGLE_CALENDAR_MANIFEST)).toBe(canonicalJson(gm.GOOGLE_CALENDAR_MANIFEST));
  });

  it('hash the same under the structure and permission projections', async () => {
    await expect(draftStructureHashWeb(content(GOOGLE_CALENDAR_MANIFEST)))
      .resolves.toBe(await cd.draftStructureHash(cd.draftContentOf(content(gm.GOOGLE_CALENDAR_MANIFEST))));
    await expect(draftPermissionHashWeb(content(GOOGLE_CALENDAR_MANIFEST)))
      .resolves.toBe(await cd.draftPermissionHash(cd.draftContentOf(content(gm.GOOGLE_CALENDAR_MANIFEST))));
  });

  it('sit at the endpoint the Calendar OAuth profile claims, with the one scope', () => {
    expect(ENDPOINT).toBe(oauth.GOOGLE_CALENDAR_ENDPOINT);
    expect(oauth.GOOGLE_CALENDAR_PROFILE.endpoint).toBe(ENDPOINT);
    expect(oauth.GOOGLE_CALENDAR_PROFILE.preset).toBe('google-calendar');
    expect(oauth.GOOGLE_CALENDAR_PROFILE.scopes).toEqual(['https://www.googleapis.com/auth/calendar.events']);
    // A grant of Gmail's or Drive's scopes alone does not cover it; the
    // scope exists only where a person granted it for this connection.
    expect(oauth.grantsRequiredScopes('https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/drive.file', oauth.GOOGLE_CALENDAR_PROFILE)).toBe(false);
    expect(oauth.grantsRequiredScopes('https://www.googleapis.com/auth/calendar.events', oauth.GOOGLE_CALENDAR_PROFILE)).toBe(true);
  });

  it('the account check reads the primary calendar, whose id is the account email', () => {
    expect(oauth.GOOGLE_CALENDAR_PROFILE.accountCheck.url).toBe(`${ENDPOINT}/users/me/calendarList/primary`);
    expect(oauth.GOOGLE_CALENDAR_PROFILE.accountCheck.accountOf({ id: 'person@example.com' })).toBe('person@example.com');
    expect(oauth.GOOGLE_CALENDAR_PROFILE.accountCheck.accountOf({})).toBeNull();
  });
});

describe('the declared commands', () => {
  const { manifest, errors } = cm.parseManifest(gm.GOOGLE_CALENDAR_MANIFEST);

  it('parse clean: the read pair and the three writes, all offered', () => {
    expect(errors).toEqual([]);
    expect(manifest.commands.map((c: { name: string }) => c.name)).toEqual([
      'calendar_list_events', 'calendar_read_event', 'calendar_create_event', 'calendar_update_event', 'calendar_delete_event',
    ]);
    expect(cm.offeredCommands(manifest)).toHaveLength(5);
    for (const c of manifest.commands.slice(0, 2)) {
      expect(c.effect).toBe('read');
      expect(c.permission).toBe('allow');
      expect(c.mcp).toBeNull();
    }
    for (const c of manifest.commands.slice(2)) {
      expect(c.effect).toBe('write');
      expect(c.permission).toBe('ask');
      expect(c.mcp).toBeNull();
    }
  });

  it('the writes carry their verification: create and update read back, create undoes by delete', () => {
    const create = manifest.commands.find((c: { name: string }) => c.name === 'calendar_create_event');
    const update = manifest.commands.find((c: { name: string }) => c.name === 'calendar_update_event');
    const del = manifest.commands.find((c: { name: string }) => c.name === 'calendar_delete_event');
    expect(create.verify).toMatchObject({ command: 'calendar_read_event', expect: { summary: 'summary' } });
    expect(create.undo).toMatchObject({ command: 'calendar_delete_event' });
    expect(create.reversibility).toBe('contained');
    expect(update.verify).toMatchObject({ command: 'calendar_read_event', expect: { summary: 'summary' } });
    expect(del.verify).toBeNull();
    expect(del.reversibility).toBe('none');
  });

  it('only the delete carries a critical class', () => {
    for (const c of manifest.commands) {
      expect(cm.criticalClassOf(c)).toBe(c.name === 'calendar_delete_event' ? 'delete' : null);
    }
  });
});

describe('request construction', () => {
  const { manifest } = cm.parseManifest(gm.GOOGLE_CALENDAR_MANIFEST);
  const [list, read, create, update, del] = manifest.commands;

  it('builds the list call: the calendar fills its segment, the window rides the query', () => {
    expect(cm.requestFor(list, { calendarId: 'primary', timeMin: '2026-12-04T00:00:00+09:00', singleEvents: true, orderBy: 'startTime' }))
      .toEqual({
        method: 'GET', path: '/calendars/primary/events',
        query: { timeMin: '2026-12-04T00:00:00+09:00', singleEvents: true, orderBy: 'startTime' },
      });
    expect(cm.requestFor(list, {})).toEqual({ error: 'calendarId が必要です' });
  });

  it('builds the read call, and a path value cannot leave its segment', () => {
    expect(cm.requestFor(read, { calendarId: 'primary', id: 'evt_123' }))
      .toEqual({ method: 'GET', path: '/calendars/primary/events/evt_123', query: {} });
    expect(cm.requestFor(read, { calendarId: 'primary', id: 'a/b' }).path).toBe('/calendars/primary/events/a%2Fb');
  });

  it('builds the create call: the event fields ride the body, objects whole', () => {
    const start = { dateTime: '2026-12-04T10:00:00+09:00', timeZone: 'Asia/Tokyo' };
    const end = { dateTime: '2026-12-04T11:00:00+09:00', timeZone: 'Asia/Tokyo' };
    expect(cm.requestFor(create, { calendarId: 'primary', summary: 'Design review', start, end, attendees: [{ email: 'a@example.com' }] }))
      .toEqual({
        method: 'POST', path: '/calendars/primary/events', query: {},
        body: { summary: 'Design review', start, end, attendees: [{ email: 'a@example.com' }] },
      });
    expect(cm.requestFor(create, { calendarId: 'primary', summary: 'x' })).toEqual({ error: 'start が必要です' });
  });

  it('builds the update call as a patch of only the fields passed', () => {
    expect(cm.requestFor(update, { calendarId: 'primary', id: 'evt_123', location: 'Room 3' }))
      .toEqual({ method: 'PATCH', path: '/calendars/primary/events/evt_123', query: {}, body: { location: 'Room 3' } });
  });

  it('builds the delete call with an empty body', () => {
    expect(cm.requestFor(del, { calendarId: 'primary', id: 'evt_123' }))
      .toEqual({ method: 'DELETE', path: '/calendars/primary/events/evt_123', query: {}, body: {} });
  });

  it("addresses a create's verify read by the id the create reported", () => {
    const input = vr.verifyReadInput(read, { calendarId: 'primary', summary: 'Design review' }, JSON.stringify({ id: 'evt_new', summary: 'Design review' }));
    expect(input).toEqual({ calendarId: 'primary', id: 'evt_new' });
  });
});

describe('the assembly OAuth gate', () => {
  const row = (over: Record<string, unknown>) => ({
    preset: 'custom', kind: 'http', endpoint: 'https://api.example.com', auth_type: 'bearer', ...over,
  });

  it('opens a Google Calendar row to manifest handling', () => {
    expect(it8.oauthRowOpens(row({
      preset: 'google-calendar', endpoint: ENDPOINT, auth_type: 'oauth',
    }))).toBe(true);
    // A calendar preset name at the wrong endpoint is not a Calendar row.
    expect(it8.oauthRowOpens(row({ preset: 'google-calendar', auth_type: 'oauth' }))).toBe(false);
  });
});

describe('a connection test rebuild keeps the manifest', () => {
  it('manifestFromTools preserves the declared commands verbatim', () => {
    const rebuilt = cm.manifestFromTools([], gm.GOOGLE_CALENDAR_MANIFEST);
    const before = (gm.GOOGLE_CALENDAR_MANIFEST as { commands: unknown[] }).commands;
    const after = (rebuilt as { commands: Record<string, unknown>[] }).commands;
    expect(after.map((c) => c.name)).toEqual([
      'calendar_list_events', 'calendar_read_event', 'calendar_create_event', 'calendar_update_event', 'calendar_delete_event',
    ]);
    expect(canonicalJson(after)).toBe(canonicalJson(before));
  });
});
