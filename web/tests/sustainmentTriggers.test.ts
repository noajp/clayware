import { describe, expect, it } from 'vitest';
import { definitionErrors as webDefinitionErrors, readDefinition as webReadDefinition } from '@/Function/sustainment/definition';
import { SUSTAINMENT_TRANSLATIONS } from '@/Function/i18n/sustainmentMessages';
// Deno dependencies belong to the Edge runtime, not the web compiler graph.
const triggers = await import(new URL('../../supabase/functions/_shared/sustainment/sustainmentTriggers.ts', import.meta.url).pathname);
const def = await import(new URL('../../supabase/functions/_shared/sustainment/sustainmentDefinition.ts', import.meta.url).pathname);
const catalog = await import(new URL('../../supabase/functions/_shared/catalog.ts', import.meta.url).pathname);
const external = await import(new URL('../../supabase/functions/_shared/externalTools.ts', import.meta.url).pathname);
const routes = await import(new URL('../../supabase/functions/clayware-api/routes.ts', import.meta.url).pathname);
const reading = await import(new URL('../../supabase/functions/_shared/sustainment/sustainmentReading.ts', import.meta.url).pathname);

type Row = Record<string, unknown>;

const FN = '6f1d2c3b-4a59-4e8f-9b7c-1d2e3f4a5b6c';
const SPACE = '1b2c3d4e-5f60-4718-9a2b-3c4d5e6f7a8b';
const OWNER = '9a1c2e44-0d4b-4f53-9f7e-3b1c6a2d8e10';
const TRIGGER = '3c4d5e6f-7081-4a2b-9c3d-4e5f6a7b8c9d';
const GMAIL = '4d5e6f70-8192-4b3c-8d4e-5f6a7b8c9d0e';

// A CRM fed by resident certificates that arrive by mail, and S002's
// payment notices whose text is the record. The sender, the subject words
// and what the document calls each item are the company's values.
const RAW = {
  intent: '届いた書類から顧客と入金の台帳を作る',
  types: [
    { key: 'customer', label: '顧客', kind: 'party', fields: [
      { key: 'name', type: 'text' }, { key: 'address', type: 'text' }, { key: 'issued', type: 'date' },
    ] },
    { key: 'payment', kind: 'fact', fields: [
      { key: 'payer', type: 'text' }, { key: 'amount', type: 'money' }, { key: 'paid', type: 'date' },
    ] },
  ],
  intakes: [
    { key: 'resident_mail', reads: 'file', type: 'customer', occurred: 'issued',
      columns: { name: '氏名', address: '住所', issued: '交付日' },
      trigger: { on: 'mail', from: 'city.example.jp', subject: '住民票', attachment: 'pdf', every: 10 } },
    { key: 'payment_mail', reads: 'file', type: 'payment', currency: 'EUR', occurred: 'paid',
      columns: { payer: '振込依頼人', amount: '金額', paid: '入金日' },
      trigger: { on: 'mail', from: 'notice@bank.example', attachment: 'body' } },
    { key: 'payment_csv', type: 'payment', currency: 'EUR', columns: { payer: 'Payer', amount: 'Amount', paid: 'Date' },
      trigger: { on: 'webhook' } },
    { key: 'statement', type: 'payment', currency: 'EUR', columns: { payer: 'Payer', amount: 'Amount', paid: 'Date' },
      trigger: { on: 'schedule', cron: '0 6 * * *', timezone: 'Europe/Berlin', url: 'https://bank.example/export.csv' } },
  ],
};
const definition = def.readDefinition(RAW);

const messages = (raw: unknown) => def.definitionErrors(def.readDefinition(raw)).map((g: { message: string }) => g.message);
const withIntake = (intake: Row) => ({ ...RAW, intakes: [intake] });

describe('a trigger in the definition', () => {
  it('reads and passes the check for each kind', () => {
    expect(definition.intakes.map((i: { trigger?: { on: string } }) => i.trigger?.on)).toEqual(['mail', 'mail', 'webhook', 'schedule']);
    expect(definition.intakes[0].trigger).toEqual({ on: 'mail', from: 'city.example.jp', subject: '住民票', attachment: 'pdf', every: 10 });
    const gaps = def.definitionErrors(definition).filter((g: { message: string }) => /started|mail|cron|schedule|time zone/.test(g.message));
    expect(gaps).toEqual([]);
  });

  it('is the same on the page and in the tools', () => {
    expect(webReadDefinition(RAW)).toEqual(definition);
    expect(webDefinitionErrors(webReadDefinition(RAW))).toEqual(def.definitionErrors(definition));
  });

  it('refuses what cannot run', () => {
    const base = RAW.intakes[0];
    expect(messages(withIntake({ ...base, trigger: { on: 'fax' } }))).toContain('Intake “{intake}” is started by “{on}”, which is not one of mail, webhook or schedule.');
    expect(messages(withIntake({ ...base, reads: undefined, columns: { name: 'Name' } })))
      .toContain('Intake “{intake}” is started by mail, so it must read a file (reads: file).');
    expect(messages(withIntake({ ...base, trigger: { on: 'mail' } })))
      .toContain('Intake “{intake}” is started by mail and needs a sender or subject words, so it does not take in every mail.');
    expect(messages(withIntake({ ...base, trigger: { on: 'mail', from: 'not an address' } })))
      .toContain('Intake “{intake}” is started by mail from “{from}”, which is not an address or a domain.');
    expect(messages(withIntake({ ...base, trigger: { on: 'mail', from: 'a.example', attachment: 'zip', every: 2 } })))
      .toEqual(expect.arrayContaining([
        'Intake “{intake}” reads “{part}” of a mail, which is not one of pdf, image, text, any or body.',
        'Intake “{intake}” looks for mail every {every} minutes; use a whole number from 5 to 1440.',
      ]));
    expect(messages(withIntake({ ...base, trigger: { on: 'webhook', url: 'https://x.example' } })))
      .toContain('Intake “{intake}” is started by {on}, which takes no “{key}”.');
    expect(messages(withIntake({ ...RAW.intakes[3], trigger: { on: 'schedule', cron: 'daily', url: 'http://bank.example/x.csv' } })))
      .toEqual(expect.arrayContaining([
        'Intake “{intake}” is started on a schedule and needs five cron fields (minute hour day month weekday).',
        'Intake “{intake}” is started on a schedule and needs the https address to fetch from.',
      ]));
  });

  it('has every message translated', () => {
    const all = [
      ...messages(withIntake({ ...RAW.intakes[0], reads: undefined, trigger: { on: 'mail', from: 'x y', subject: 'a "b"', attachment: 'zip', every: 1, url: 'u' } })),
      ...messages(withIntake({ ...RAW.intakes[3], trigger: { on: 'schedule', timezone: '+09:00' } })),
      ...messages(withIntake({ ...RAW.intakes[0], trigger: { on: 'fax' } })),
    ].filter((m) => /started|mail|schedule|time zone/.test(m));
    expect(all.length).toBeGreaterThan(8);
    for (const m of all) expect(SUSTAINMENT_TRANSLATIONS.ja[m], m).toBeDefined();
  });
});

describe('pure parts', () => {
  it('searches Gmail for the sender, the subject words and the attachment, after the cursor', () => {
    expect(triggers.mailQuery(definition.intakes[0].trigger, 1_700_000_000))
      .toBe('from:city.example.jp subject:(住民票) has:attachment filename:pdf after:1700000000');
    expect(triggers.mailQuery({ on: 'mail', subject: 'x) OR from:(evil' }, 5)).toBe('subject:(x OR from evil) after:5');
  });

  it('reads a mail into its subject, sender, files and text, and picks what the trigger reads', () => {
    const view = triggers.mailView(gmailMessage('m1'));
    expect(view).toMatchObject({ id: 'm1', subject: '住民票の写し', from: '架空市役所 <desk@city.example.jp>', text: '添付のとおりです。' });
    expect(view.files).toEqual([expect.objectContaining({ name: '住民票.pdf', kind: 'pdf', attachmentId: 'a1' })]);
    expect(triggers.mailPicks(view, { on: 'mail', attachment: 'pdf' })).toEqual({ files: view.files, text: null });
    expect(triggers.mailPicks(view, { on: 'mail', attachment: 'image' })).toEqual({ files: [], text: null });
    expect(triggers.mailPicks(view, { on: 'mail', attachment: 'body' })).toEqual({ files: [], text: '添付のとおりです。' });
    expect(triggers.mailPicks({ ...view, files: [] }, { on: 'mail' })).toEqual({ files: [], text: '添付のとおりです。' });
  });

  it('turns a webhook body into the entry the intake uses', () => {
    const enc = (s: string) => new TextEncoder().encode(s);
    expect(triggers.webhookInput({}, 'text/csv', enc('Payer,Amount\nA,1'), null)).toEqual({ tool: 'ingestSustainmentRecords', input: { csv: 'Payer,Amount\nA,1' } });
    expect(triggers.webhookInput({}, 'application/json', enc('[{"Payer":"A"}]'), null)).toEqual({ tool: 'ingestSustainmentRecords', input: { rows: [{ Payer: 'A' }] } });
    expect(triggers.webhookInput({}, 'application/json', enc('{"functionId":"x"}'), null)).toMatch(/functionId/);
    expect(triggers.webhookInput({ reads: 'file' }, 'application/pdf', PDF, '住民票.pdf'))
      .toEqual({ tool: 'ingestSustainmentFile', input: { base64: Buffer.from(PDF).toString('base64'), name: '住民票.pdf', mimeType: 'application/pdf' } });
    expect(triggers.webhookInput({ reads: 'file' }, 'application/zip', PDF, 'a.zip')).toMatch(/読めない形式/);
    expect(triggers.webhookInput({}, 'application/pdf', PDF, null)).toMatch(/CSV/);
  });

  it('looks again after the minutes the trigger says, or at the cron', () => {
    const now = new Date('2026-11-29T05:00:00Z');
    expect(triggers.nextLook({ kind: 'mail', config: { on: 'mail', every: 10 } }, now).toISOString()).toBe('2026-11-29T05:10:00.000Z');
    expect(triggers.nextLook({ kind: 'mail', config: { on: 'mail' } }, now).toISOString()).toBe('2026-11-29T05:15:00.000Z');
    expect(triggers.nextLook({ kind: 'schedule', config: { on: 'schedule', cron: '0 6 * * *', timezone: 'UTC' } }, now).toISOString()).toBe('2026-11-29T06:00:00.000Z');
  });
});

describe('the entries', () => {
  it('is a sustainment tool on MCP, REST and the CLI', () => {
    expect(catalog.catalogTool('issueSustainmentIntakeToken')).toMatchObject({ area: 'sustainment' });
    expect(external.EXTERNAL_WRITE_TOOLS).toContain('issueSustainmentIntakeToken');
    expect(routes.ROUTES.some((r: { tool: string; path: string }) => r.tool === 'issueSustainmentIntakeToken' && r.path === '/sustainment-functions/{id}/intake-token')).toBe(true);
  });

  it('issues a token and says who may', async () => {
    const ok = { rpc: async () => ({ data: { trigger_id: TRIGGER, token: 'clwi_abc' }, error: null }) };
    expect(await triggers.runTriggerTool(ok, 'issueSustainmentIntakeToken', { functionId: FN, intake: 'payment_csv' }, 'https://p.supabase.co/'))
      .toMatchObject({ ok: true, data: { url: `https://p.supabase.co/functions/v1/automations?intake=${TRIGGER}`, header: 'x-clayware-token', token: 'clwi_abc' } });
    const refused = { rpc: async () => ({ data: null, error: { code: '42501', message: 'Only the person' } }) };
    expect(await triggers.runTriggerTool(refused, 'issueSustainmentIntakeToken', { functionId: FN, intake: 'x' }, null))
      .toMatchObject({ ok: false, error: expect.stringContaining('owner') });
    const notWebhook = { rpc: async () => ({ data: null, error: { code: 'P0001', message: 'The intake is not started by a webhook in the published definition.' } }) };
    expect(await triggers.runTriggerTool(notWebhook, 'issueSustainmentIntakeToken', { functionId: FN, intake: 'resident_mail' }, null))
      .toMatchObject({ ok: false, error: expect.stringContaining('webhook') });
  });
});

// ── A fake Supabase and Gmail ──────────────────────────────────────────────

const PDF = new TextEncoder().encode('%PDF-1.7 resident certificate');
const b64url = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function gmailMessage(id: string) {
  return {
    id,
    payload: {
      mimeType: 'multipart/mixed',
      headers: [{ name: 'Subject', value: '住民票の写し' }, { name: 'From', value: '架空市役所 <desk@city.example.jp>' }],
      parts: [
        { mimeType: 'text/plain', filename: '', body: { size: 27, data: b64url(new TextEncoder().encode('添付のとおりです。')) } },
        { mimeType: 'application/pdf', filename: '住民票.pdf', body: { attachmentId: 'a1', size: PDF.length } },
      ],
    },
  };
}

function paymentMessage(id: string) {
  return {
    id,
    payload: {
      mimeType: 'text/plain',
      headers: [{ name: 'Subject', value: '入金のお知らせ' }, { name: 'From', value: 'notice@bank.example' }],
      body: { size: 60, data: b64url(new TextEncoder().encode('振込依頼人 カクウ商店 金額 1200.00 入金日 2026-11-28')) },
    },
  };
}

function fakeSupabase(tables: Record<string, Row[]>, rpcs: Record<string, (args: Row) => unknown>) {
  const from = (table: string) => {
    const t = (tables[table] ??= []);
    let op = 'select';
    let payload: Row | Row[] = {};
    let conflict: string[] = [];
    let head = false;
    let limit: number | null = null;
    let skip = 0;
    const filters: ((r: Row) => boolean)[] = [];
    const exec = () => {
      if (op === 'insert') { for (const r of [payload].flat()) t.push({ ...r }); return { data: null, error: null }; }
      if (op === 'upsert') {
        for (const r of [payload].flat()) {
          const hit = t.find((x) => conflict.every((k) => x[k] === r[k]));
          if (hit) Object.assign(hit, r); else t.push({ ...r });
        }
        return { data: null, error: null };
      }
      const hits = t.filter((r) => filters.every((f) => f(r)));
      if (op === 'update') { for (const r of hits) Object.assign(r, payload); return { data: structuredClone(hits), error: null }; }
      const rows = limit === null ? hits.slice(skip) : hits.slice(skip, skip + limit);
      return head ? { data: null, count: rows.length, error: null } : { data: structuredClone(rows), error: null };
    };
    const q: Record<string, unknown> = {
      select: (_c?: string, o?: { head?: boolean }) => { if (o?.head) head = true; return q; },
      insert: (p: Row) => { op = 'insert'; payload = p; return q; },
      upsert: (p: Row, o: { onConflict: string }) => { op = 'upsert'; payload = p; conflict = o.onConflict.split(','); return q; },
      update: (p: Row) => { op = 'update'; payload = p; return q; },
      eq: (k: string, v: unknown) => { filters.push((r) => r[k] === v); return q; },
      in: (k: string, v: unknown[]) => { filters.push((r) => v.includes(r[k])); return q; },
      is: (k: string, v: unknown) => { filters.push((r) => (r[k] ?? null) === v); return q; },
      lte: (k: string, v: string) => { filters.push((r) => r[k] != null && String(r[k]) <= v); return q; },
      gte: (k: string, v: string) => { filters.push((r) => r[k] != null && String(r[k]) >= v); return q; },
      order: () => q,
      limit: (n: number) => { limit = n; return q; },
      range: (a: number, b: number) => { skip = a; limit = b - a + 1; return q; },
      maybeSingle: async () => { const r = exec(); return { data: Array.isArray(r.data) ? r.data[0] ?? null : r.data, error: null }; },
      then: (ok: (v: unknown) => unknown, ko: (e: unknown) => unknown) => Promise.resolve(exec()).then(ok, ko),
    };
    return q;
  };
  const rpc = async (name: string, args: Row) => {
    const f = rpcs[name];
    return f ? { data: f(args), error: null } : { data: null, error: { message: `no rpc ${name}` } };
  };
  return { from, rpc } as never;
}

function world(opts: { answer?: Row; gmail?: boolean; messages?: Row[]; page?: number; limit?: number } = {}) {
  const records: Row[] = [];
  let calls = 0;
  const tables: Record<string, Row[]> = {
    sustainment_functions: [{ id: FN, status: 'published', definition: RAW, activity_space_id: SPACE }],
    sustainment_records: records,
    integrations: opts.gmail === false ? [] : [{ id: GMAIL, activity_space_id: SPACE, preset: 'gmail', enabled: true, kind: 'http', name: 'Gmail', endpoint: 'https://gmail.googleapis.com/gmail/v1/users/me', auth_type: 'oauth' }],
    sustainment_intake_triggers: [],
    sustainment_intake_seen: [],
    notifications: [],
    credential_uses: [],
  };
  const db = fakeSupabase(tables, {
    sustainment_ai_budget: () => ({ budget_usd: 20, spent_usd: 0 }),
    sustainment_intake_webhook_call: () => (calls += 1) <= (opts.limit ?? 20),
    record_sustainment_ai_usage: () => null,
    append_sustainment_records: (args) => {
      const ids: string[] = [];
      let skipped = 0;
      for (const r of args.p_records as Row[]) {
        if (records.some((x) => x.intake_key === r.intake_key && x.row_key === r.row_key)) { skipped++; continue; }
        const id = `00000000-0000-4000-8000-${String(records.length + 1).padStart(12, '0')}`;
        records.push({ id, function_id: args.p_function_id, source: r.source, ...r, agent: args.p_agent });
        ids.push(id);
      }
      return { ids, inserted: ids.length, skipped };
    },
  });
  const all = opts.messages ?? [gmailMessage('m1')];
  const gmailCalls: string[] = [];
  const gmailFetch = async (url: string) => {
    gmailCalls.push(url);
    const path = url.replace('https://gmail.googleapis.com/gmail/v1/users/me', '');
    if (path.startsWith('/messages?')) {
      // Newest first, `opts.page` to a page.
      const newest = [...all].reverse();
      const size = opts.page ?? 100;
      const from = Number(new URL(`https://x${path}`).searchParams.get('pageToken') ?? 0);
      const next = from + size < newest.length ? String(from + size) : undefined;
      return Response.json({ messages: newest.slice(from, from + size).map((m) => ({ id: m.id })), ...(next ? { nextPageToken: next } : {}) });
    }
    const att = /^\/messages\/([^/]+)\/attachments\/([^/?]+)/.exec(path);
    if (att) return Response.json({ data: b64url(PDF) });
    const one = /^\/messages\/([^/?]+)\?format=full/.exec(path);
    const m = one && all.find((x) => x.id === one[1]);
    return m ? Response.json(m) : new Response('nope', { status: 404 });
  };
  const sent: Row[] = [];
  const answer = opts.answer ?? {
    readable: true, reason: '',
    fields: { name: { value: '山田 花子', confidence: 0.98 }, address: { value: '架空市一丁目', confidence: 0.95 }, issued: { value: '2026-11-20', confidence: 0.97 } },
  };
  const modelFetch = async (_url: string, init: { body: string }) => {
    sent.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ content: [{ type: 'text', text: JSON.stringify(answer) }], stop_reason: 'end_turn', usage: { input_tokens: 3000, output_tokens: 200 } }), { status: 200 });
  };
  const deps = {
    admin: db, sessionFor: async () => db, fetch: gmailFetch as never,
    gmailToken: async () => 'ya29.test', reading: { apiKey: 'test-key', fetch: modelFetch as never },
    now: () => new Date('2026-11-29T05:00:00Z'),
  };
  return { tables, records, sent, gmailCalls, deps };
}

const triggerRow = (intakeKey: string, kind = 'mail', extra: Row = {}) => {
  const intake = RAW.intakes.find((i) => i.key === intakeKey)!;
  return {
    id: TRIGGER, activity_space_id: SPACE, function_id: FN, intake_key: intakeKey, kind, config: intake.trigger,
    owner_id: OWNER, enabled: true, next_at: '2026-11-29T04:50:00Z', cursor_at: '2026-11-29T04:00:00Z', last_error: null, ...extra,
  };
};

describe('a mail trigger', () => {
  it('takes in the PDF of a mail that arrives as a claim, with nobody doing anything, once', async () => {
    const w = world();
    w.tables.sustainment_intake_triggers.push(triggerRow('resident_mail'));
    const r1 = await triggers.runIntakeTriggers(w.deps, Date.now() + 60_000);
    expect(r1).toMatchObject({ looked: 1, mails: 1, failed: 0 });
    expect(w.records).toHaveLength(1);
    expect(w.records[0]).toMatchObject({
      action: 'assert', source: 'intake', type_key: 'customer', intake_key: 'resident_mail',
      fields: { name: '山田 花子', address: '架空市一丁目', issued: '2026-11-20' },
      agent: '取り込みのきっかけ（メール）', note: expect.stringContaining('住民票の写し'),
    });
    expect((w.records[0].evidence as Row).file).toMatchObject({ name: '住民票.pdf', mime: 'application/pdf' });
    expect(w.gmailCalls[0]).toContain(encodeURIComponent('from:city.example.jp subject:(住民票) has:attachment filename:pdf'));
    expect(w.tables.sustainment_intake_seen).toEqual([expect.objectContaining({ ref: 'mail:m1', outcome: 'inserted', record_ids: [w.records[0].id] })]);
    // Looked at again after its minutes; the cursor moved to the look.
    expect(w.tables.sustainment_intake_triggers[0]).toMatchObject({ next_at: '2026-11-29T05:10:00.000Z', cursor_at: '2026-11-29T05:00:00.000Z' });

    // The next look sees the same mail and neither reads nor pays again.
    w.tables.sustainment_intake_triggers[0].next_at = '2026-11-29T04:59:00Z';
    const r2 = await triggers.runIntakeTriggers(w.deps, Date.now() + 60_000);
    expect(r2).toMatchObject({ looked: 1, mails: 0 });
    expect(w.sent).toHaveLength(1);
    expect(w.records).toHaveLength(1);
  });

  it('reads the text of a payment notice (S002) into a claim in the intake currency', async () => {
    const w = world({
      messages: [paymentMessage('p1')],
      answer: { readable: true, reason: '', fields: { payer: { value: 'カクウ商店', confidence: 0.99 }, amount: { value: '1200.00', confidence: 0.99 }, paid: { value: '2026-11-28', confidence: 0.99 } } },
    });
    w.tables.sustainment_intake_triggers.push(triggerRow('payment_mail'));
    await triggers.runIntakeTriggers(w.deps, Date.now() + 60_000);
    expect(w.records).toEqual([expect.objectContaining({
      type_key: 'payment', intake_key: 'payment_mail', occurred_on: '2026-11-28',
      fields: { payer: 'カクウ商店', amount: { amount: '1200.00', currency: 'EUR' }, paid: '2026-11-28' },
    })]);
    expect(JSON.stringify(w.sent[0])).toContain('カクウ商店');
  });

  it('tells the owner in the Inbox once when there is no Gmail, and when a mail cannot be read', async () => {
    const w = world({ gmail: false });
    w.tables.sustainment_intake_triggers.push(triggerRow('resident_mail'));
    await triggers.runIntakeTriggers(w.deps, Date.now() + 60_000);
    w.tables.sustainment_intake_triggers[0].next_at = '2026-11-29T04:59:00Z';
    await triggers.runIntakeTriggers(w.deps, Date.now() + 60_000);
    expect(w.tables.notifications).toEqual([expect.objectContaining({ recipient_id: OWNER, kind: 'status_change', title: expect.stringContaining('取り込みに失敗しました') })]);
    expect(String(w.tables.sustainment_intake_triggers[0].last_error)).toContain('Gmail の接続がありません');

    const u = world({ answer: { readable: false, reason: '住民票ではない', fields: {} } });
    u.tables.sustainment_intake_triggers.push(triggerRow('resident_mail'));
    await triggers.runIntakeTriggers(u.deps, Date.now() + 60_000);
    expect(u.records).toHaveLength(0);
    expect(u.tables.sustainment_intake_seen[0]).toMatchObject({ ref: 'mail:m1', outcome: 'failed', detail: expect.stringContaining('住民票ではない') });
    expect(u.tables.notifications).toHaveLength(1);
  });

  it('follows a window with more mail than one look reads, oldest first, and then moves on', async () => {
    const all = Array.from({ length: 12 }, (_, i) => gmailMessage(`m${String(i + 1).padStart(2, '0')}`));
    const w = world({ messages: all, page: 5 });
    w.tables.sustainment_intake_triggers.push(triggerRow('resident_mail'));
    const first = await triggers.runIntakeTriggers(w.deps, Date.now() + 60_000);
    expect(first.mails).toBe(triggers.FILES_PER_TICK);
    expect(w.tables.sustainment_intake_seen.map((s) => s.ref)).toEqual(['mail:m01', 'mail:m02', 'mail:m03', 'mail:m04']);
    // More waits: looked at again on the next tick, the cursor where it was.
    expect(w.tables.sustainment_intake_triggers[0]).toMatchObject({ next_at: '2026-11-29T05:00:00.000Z', cursor_at: '2026-11-29T04:00:00Z' });
    for (let i = 0; i < 5; i++) await triggers.runIntakeTriggers(w.deps, Date.now() + 60_000);
    expect(w.tables.sustainment_intake_seen).toHaveLength(12);
    expect(w.tables.sustainment_intake_triggers[0]).toMatchObject({ cursor_at: '2026-11-29T05:00:00.000Z', next_at: '2026-11-29T05:10:00.000Z' });
    // The same PDF in every mail is read once.
    expect(w.sent).toHaveLength(1);
  });

  it('leaves out pictures shown inside the mail, and reads a mail sent only as HTML', async () => {
    const withLogo = gmailMessage('m1');
    (withLogo.payload.parts as Row[]).push({ mimeType: 'image/png', filename: 'logo.png', headers: [{ name: 'Content-ID', value: '<logo>' }], body: { attachmentId: 'img', size: 10 } });
    const logoView = triggers.mailView(withLogo);
    expect(triggers.mailPicks(logoView, { on: 'mail' }).files.map((f: { name: string }) => f.name)).toEqual(['住民票.pdf']);
    // An intake that reads pictures reads one pasted into the mail.
    expect(triggers.mailPicks(logoView, { on: 'mail', attachment: 'image' }).files.map((f: { name: string }) => f.name)).toEqual(['logo.png']);

    const html = paymentMessage('p1');
    html.payload.mimeType = 'text/html';
    html.payload.body.data = b64url(new TextEncoder().encode('<html><style>p{}</style><p>振込依頼人 カクウ商店</p><p>金額&nbsp;1200.00</p></html>'));
    expect(triggers.mailView(html).text).toBe('振込依頼人 カクウ商店\n金額 1200.00');
  });

  it('reads a PDF that the mail program sent as inline', () => {
    const m = gmailMessage('m1');
    (m.payload.parts as Row[])[1].headers = [{ name: 'Content-Disposition', value: 'inline; filename="住民票.pdf"' }, { name: 'Content-ID', value: '<pdf1>' }];
    expect(triggers.mailView(m).files.map((f: { name: string }) => f.name)).toEqual(['住民票.pdf']);
  });

  it('gives up on a mail whose failing file ran out the time, instead of paying for it on every look', async () => {
    const m = gmailMessage('m1');
    (m.payload.parts as Row[]).push({ mimeType: 'application/pdf', filename: '二枚目.pdf', body: { attachmentId: 'a2', size: PDF.length } });
    const w = world({ messages: [m], answer: { readable: false, reason: '読めない', fields: {} } });
    let clock = 1_000;
    const realNow = Date.now;
    Date.now = () => clock;
    try {
      const reading = w.deps.reading.fetch as unknown as (url: string, init: { body: string }) => Promise<Response>;
      w.deps.reading.fetch = (async (url: string, init: { body: string }) => { clock += 100_000; return reading(url, init); }) as never;
      const row = triggerRow('resident_mail');
      w.tables.sustainment_intake_triggers.push(row);
      const r = await triggers.lookForMail(w.deps, w.tables.sustainment_intake_triggers[0], w.deps.admin, '取り込み口', { files: 4 }, 50_000);
      expect(r).toEqual({ handled: 1, more: false });
      expect(w.sent).toHaveLength(1);
      expect(w.tables.sustainment_intake_seen[0]).toMatchObject({ ref: 'mail:m1', outcome: 'failed', detail: expect.stringContaining('時間内に読み切れず') });
    } finally {
      Date.now = realNow;
    }
  });

  it('stops a trigger whose person is gone', async () => {
    const w = world();
    w.tables.sustainment_intake_triggers.push(triggerRow('resident_mail', 'mail', { owner_id: null }));
    await triggers.runIntakeTriggers(w.deps, Date.now() + 60_000);
    expect(w.tables.sustainment_intake_triggers[0]).toMatchObject({ enabled: false });
    expect(w.gmailCalls).toEqual([]);
  });

  it('is not looked at before its time, nor by a second tick', async () => {
    const w = world();
    w.tables.sustainment_intake_triggers.push(triggerRow('resident_mail', 'mail', { next_at: '2026-11-29T06:00:00Z' }));
    expect(await triggers.runIntakeTriggers(w.deps, Date.now() + 60_000)).toMatchObject({ looked: 0 });
    expect(w.gmailCalls).toEqual([]);
  });
});

describe('a webhook', () => {
  const hash = async (s: string) => reading.sha256Hex(new TextEncoder().encode(s));

  it('takes CSV rows in with the issued token, and refuses any other token', async () => {
    const w = world();
    w.tables.sustainment_intake_triggers.push(triggerRow('payment_csv', 'webhook', { token_hash: await hash('clwi_right'), next_at: null }));
    const csv = new TextEncoder().encode('Payer,Amount,Date\nカクウ商店,1200.00,2026-11-28\n');
    expect(await triggers.intakeWebhook(w.deps, TRIGGER, 'clwi_wrong', 'text/csv', csv, null)).toMatchObject({ status: 401 });
    expect(await triggers.intakeWebhook(w.deps, TRIGGER, null, 'text/csv', csv, null)).toMatchObject({ status: 401 });
    const ok = await triggers.intakeWebhook(w.deps, TRIGGER, 'clwi_right', 'text/csv', csv, null);
    expect(ok).toMatchObject({ status: 200, body: { ok: true, inserted: 1 } });
    expect(w.records[0]).toMatchObject({ intake_key: 'payment_csv', agent: '取り込みのきっかけ（Webhook）', fields: { payer: 'カクウ商店', amount: { amount: '1200.00', currency: 'EUR' } } });
    // The same rows again are kept once.
    expect(await triggers.intakeWebhook(w.deps, TRIGGER, 'clwi_right', 'text/csv', csv, null)).toMatchObject({ status: 200, body: { inserted: 0 } });
  });

  it('answers a body that just failed with its failure, and counts every call', async () => {
    const w = world({ limit: 3 });
    w.tables.sustainment_intake_triggers.push(triggerRow('payment_csv', 'webhook', { token_hash: await hash('t'), next_at: null }));
    const bad = new TextEncoder().encode('Payer,Amount,Date\nカクウ商店,abc,2026-11-28\n');
    const first = await triggers.intakeWebhook(w.deps, TRIGGER, 't', 'text/csv', bad, null);
    expect(first.status).toBe(422);
    const again = await triggers.intakeWebhook(w.deps, TRIGGER, 't', 'text/csv', bad, null);
    expect(again).toMatchObject({ status: 422, body: { repeated: true, error: first.body.error } });
    expect(w.tables.notifications).toHaveLength(1);
    await triggers.intakeWebhook(w.deps, TRIGGER, 't', 'text/csv', bad, null);
    expect(await triggers.intakeWebhook(w.deps, TRIGGER, 't', 'text/csv', bad, null)).toMatchObject({ status: 429 });
  });

  it('is stopped while the function is a draft', async () => {
    const w = world();
    w.tables.sustainment_intake_triggers.push(triggerRow('payment_csv', 'webhook', { token_hash: await hash('t'), enabled: false }));
    expect(await triggers.intakeWebhook(w.deps, TRIGGER, 't', 'text/csv', new TextEncoder().encode('a'), null)).toMatchObject({ status: 409 });
  });
});

describe('a schedule', () => {
  it('fetches the file at its time and takes the rows in', async () => {
    const w = world();
    const csv = 'Payer,Amount,Date\nカクウ商店,50.00,2026-11-28\n';
    w.deps.fetch = (async (url: string, init: { redirect?: string }) => {
      expect(url).toBe('https://bank.example/export.csv');
      expect(init.redirect).toBe('error');
      return new Response(csv, { headers: { 'content-type': 'text/csv' } });
    }) as never;
    (w.deps as Row).isPublic = async () => true;
    w.tables.sustainment_intake_triggers.push(triggerRow('statement', 'schedule'));
    expect(await triggers.runIntakeTriggers(w.deps, Date.now() + 60_000)).toMatchObject({ looked: 1, fetched: 1, failed: 0 });
    expect(w.records).toEqual([expect.objectContaining({ intake_key: 'statement', fields: expect.objectContaining({ payer: 'カクウ商店' }) })]);
    // 06:00 in Berlin is 05:00 UTC, which is now: the next one is tomorrow's.
    expect(w.tables.sustainment_intake_triggers[0].next_at).toBe('2026-11-30T05:00:00.000Z');
  });

  it('does not fetch from an address that is not public', async () => {
    const w = world();
    (w.deps as Row).isPublic = async () => false;
    w.tables.sustainment_intake_triggers.push(triggerRow('statement', 'schedule'));
    expect(await triggers.runIntakeTriggers(w.deps, Date.now() + 60_000)).toMatchObject({ failed: 1 });
    expect(w.records).toHaveLength(0);
    expect(w.tables.notifications).toHaveLength(1);
  });
});
