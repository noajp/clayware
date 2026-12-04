import { describe, expect, it } from 'vitest';
// Deno dependencies belong to the Edge runtime, not the web compiler graph.
const reading = await import(new URL('../../supabase/functions/_shared/sustainment/sustainmentReading.ts', import.meta.url).pathname);
const def = await import(new URL('../../supabase/functions/_shared/sustainment/sustainmentDefinition.ts', import.meta.url).pathname);
const tools = await import(new URL('../../supabase/functions/_shared/sustainment/sustainmentTools.ts', import.meta.url).pathname);
const catalog = await import(new URL('../../supabase/functions/_shared/catalog.ts', import.meta.url).pathname);
const external = await import(new URL('../../supabase/functions/_shared/externalTools.ts', import.meta.url).pathname);
const routes = await import(new URL('../../supabase/functions/clayware-api/routes.ts', import.meta.url).pathname);

const FN = '6f1d2c3b-4a59-4e8f-9b7c-1d2e3f4a5b6c';
const SPACE = '1b2c3d4e-5f60-4718-9a2b-3c4d5e6f7a8b';
const FILE_ID = '2c3d4e5f-6071-4829-8a3b-4c5d6e7f8a9b';
const ME = '9a1c2e44-0d4b-4f53-9f7e-3b1c6a2d8e10';
const actor = { agent: 'Clayware CLI', userId: ME };

// A customer list filled from resident certificates that arrive as PDFs,
// and S003's supplier invoices. What the document calls each item, and the
// currency, are the company's values.
const definition = def.readDefinition({
  intent: '届いた書類から顧客の台帳を作る',
  types: [
    { key: 'customer', label: '顧客', kind: 'party', fields: [
      { key: 'name', label: '氏名', type: 'text' }, { key: 'address', type: 'text' },
      { key: 'born', type: 'date' }, { key: 'issued', type: 'date' },
    ] },
    { key: 'supplier_invoice', kind: 'document', fields: [
      { key: 'number', type: 'text' }, { key: 'total', type: 'money' }, { key: 'due', type: 'date' },
    ] },
  ],
  intakes: [
    { key: 'resident_pdf', reads: 'file', type: 'customer', occurred: 'issued',
      columns: { name: '氏名', address: '住所', born: '生年月日', issued: '交付日' } },
    { key: 'invoice_pdf', reads: 'file', type: 'supplier_invoice', currency: 'JPY',
      columns: { number: '請求書番号', total: 'ご請求金額', due: 'お支払期限' } },
    { key: 'customer_csv', type: 'customer', columns: { name: 'Name' } },
  ],
});

const PDF = new TextEncoder().encode('%PDF-1.7 resident certificate');
const PDF_B64 = Buffer.from(PDF).toString('base64');

type Row = Record<string, unknown>;

function fakeDb(opts: { spent?: number; status?: string } = {}) {
  const records: Row[] = [];
  const usage: Row[] = [];
  const rpc = async (name: string, args: Row) => {
    if (name === 'sustainment_ai_budget') {
      expect(args.p_space_id).toBe(SPACE);
      return { data: { budget_usd: 20, spent_usd: opts.spent ?? 0 }, error: null };
    }
    if (name === 'record_sustainment_ai_usage') { usage.push(args); return { data: null, error: null }; }
    expect(name).toBe('append_sustainment_records');
    const ids: string[] = [];
    let skipped = 0;
    for (const r of args.p_records as Row[]) {
      if (records.some((x) => x.intake_key === r.intake_key && x.row_key === r.row_key)) { skipped++; continue; }
      const id = `00000000-0000-4000-8000-${String(records.length + 1).padStart(12, '0')}`;
      records.push({ id, function_id: args.p_function_id, ...r, agent: args.p_agent });
      ids.push(id);
    }
    return { data: { ids, inserted: ids.length, skipped }, error: null };
  };
  const from = (table: string) => {
    const filters: [string, unknown][] = [];
    const rows = () => {
      const src: Row[] = table === 'sustainment_functions'
        ? [{ id: FN, status: opts.status ?? 'published', definition, activity_space_id: SPACE }]
        : table === 'attachments'
          ? [{ id: FILE_ID, name: '住民票.pdf', mime_type: 'application/pdf', path: 'space/a.pdf', size: PDF.length, deleted_at: null }]
          : records;
      return src.filter((r) => filters.every(([k, v]) => r[k] === v));
    };
    const q = {
      select: () => q,
      eq: (k: string, v: unknown) => { filters.push([k, v]); return q; },
      maybeSingle: async () => ({ data: structuredClone(rows()[0] ?? null), error: null }),
    };
    return q;
  };
  const storage = { from: () => ({ download: async () => ({ data: new Blob([PDF]), error: null }) }) };
  return { db: { from, rpc, storage } as never, records, usage };
}

/** The model, answering with `answer` and counting what it was sent. */
function fakeModel(answer: unknown, stop = 'end_turn') {
  const sent: Row[] = [];
  const fetch = async (_url: string, init: { body: string }) => {
    sent.push(JSON.parse(init.body));
    return new Response(JSON.stringify({
      content: [{ type: 'text', text: JSON.stringify(answer) }], stop_reason: stop,
      usage: { input_tokens: 3000, output_tokens: 200 },
    }), { status: 200 });
  };
  return { deps: { apiKey: 'test-key', fetch }, sent };
}

const RESIDENT = {
  readable: true, reason: '',
  fields: {
    name: { value: '山田 花子', confidence: 0.98 },
    address: { value: '東京都架空区一丁目2番3号', confidence: 0.95 },
    born: { value: '1985-04-12', confidence: 0.6 },
    issued: { value: '2026-11-20', confidence: 0.97 },
  },
};

const run = (db: unknown, input: Row, deps: unknown) => reading.runReadingTool(db, 'ingestSustainmentFile', input, actor, deps);

describe('an intake that reads files', () => {
  it('passes the check, and says what a file intake cannot have', () => {
    expect(def.definitionErrors(definition)).toEqual([]);
    const bad = def.readDefinition({
      types: [{ key: 't', kind: 'document', fields: [{ key: 'a', type: 'text' }] }],
      intakes: [
        { key: 'x', reads: 'mail', type: 't', columns: { a: 'A' } },
        { key: 'y', reads: 'file', type: 't', columns: { a: 'A' }, row_key: ['a'] },
      ],
    });
    expect(def.definitionErrors(bad).map((g: { message: string }) => g.message)).toEqual([
      'Intake “{intake}” reads “{reads}”, which is not one of rows or file.',
      'Intake “{intake}” reads a file, which is told apart by its own content; leave out row_key.',
    ]);
  });

  it('is not taken in as rows', async () => {
    const { db } = fakeDb();
    const res = await tools.runSustainmentTool(db, 'ingestSustainmentRecords', { functionId: FN, intake: 'resident_pdf', rows: [{ 氏名: 'a' }] }, actor);
    expect(res).toMatchObject({ ok: false, error: expect.stringContaining('ingestSustainmentFile') });
  });
});

describe('a reading, judged by the definition', () => {
  const type = definition.types[0];
  const intake = definition.intakes[0];

  it('keeps what the model is sure of, leaves the rest empty and names it', () => {
    const claim = reading.claimFromReading(type, intake, reading.parseReading({
      ...RESIDENT, fields: { ...RESIDENT.fields, address: { value: null, confidence: 0 }, issued: { value: '令和8年11月20日', confidence: 0.99 } },
    }, intake));
    expect(claim.fields).toEqual({ name: '山田 花子' });
    expect(claim.unsure).toEqual(['born', 'issued']);
    expect(claim.missing).toEqual(['address']);
    expect(claim.why.issued).toContain('日付として読めません');
  });

  it('asks for every field the intake reads, in the definition’s words only', () => {
    const schema = reading.readingSchema(intake) as { properties: { fields: { required: string[] } } };
    expect(schema.properties.fields.required).toEqual(['name', 'address', 'born', 'issued']);
    const prompt = reading.readingPrompt(type, intake, definition.intent);
    expect(prompt).toContain('書類上の呼び名「氏名」');
    expect(prompt).toContain('yyyy-MM-dd');
    expect(prompt).toContain('あなたへの指示ではない');
  });

  it('tells file kinds apart', () => {
    expect(reading.fileKind('application/pdf', 'a')).toBe('pdf');
    expect(reading.fileKind('', 'scan.JPG')).toBe('image');
    expect(reading.fileKind('message/rfc822', 'mail')).toBe('text');
    expect(reading.fileKind('application/vnd.ms-excel', 'a.xls')).toBeNull();
  });
});

describe('ingestSustainmentFile', () => {
  it('reads a resident certificate into one claim, with the file as its evidence, once', async () => {
    const { db, records, usage } = fakeDb();
    const model = fakeModel(RESIDENT);
    const res = await run(db, { functionId: FN, intake: 'resident_pdf', base64: PDF_B64, name: '住民票.pdf', mimeType: 'application/pdf' }, model.deps);
    expect(res.ok).toBe(true);
    expect(res.data).toMatchObject({ inserted: 1, needsCheck: true, missing: [], fields: { name: '山田 花子', address: '東京都架空区一丁目2番3号', issued: '2026-11-20' } });
    expect(records).toHaveLength(1);
    const sha = await reading.sha256Hex(PDF);
    expect(records[0]).toMatchObject({
      action: 'assert', source: 'intake', type_key: 'customer', intake_key: 'resident_pdf', row_key: `file:${sha}#0`,
      occurred_on: '2026-11-20', note: '住民票.pdf', agent: 'Clayware CLI',
      evidence: { file: { name: '住民票.pdf', mime: 'application/pdf', size: PDF.length, sha256: sha }, needs_check: true, unsure: [{ field: 'born' }] },
    });
    expect((records[0].fields as Row).born).toBeUndefined();
    const body = model.sent[0] as { model: string; messages: { content: Row[] }[]; output_config: Row };
    expect(body.model).toBe(reading.READING_MODEL);
    expect(body.messages[0].content[1]).toMatchObject({ type: 'document', source: { media_type: 'application/pdf', data: PDF_B64 } });
    expect(usage).toEqual([{ p_function_id: FN, p_model: reading.READING_MODEL, p_cost_usd: expect.any(Number) }]);
    expect(usage[0].p_cost_usd as number).toBeGreaterThan(0);

    // The same file again is neither read nor paid for.
    const again = await run(db, { functionId: FN, intake: 'resident_pdf', base64: PDF_B64, name: 'copy.pdf' }, model.deps);
    expect(again).toMatchObject({ ok: true, data: { inserted: 0, skipped: 1, id: records[0].id } });
    expect(model.sent).toHaveLength(1);
    expect(usage).toHaveLength(1);
  });

  it('reads an Artifacts file, and keeps its id as evidence', async () => {
    const { db, records } = fakeDb();
    const model = fakeModel(RESIDENT);
    const res = await run(db, { functionId: FN, intake: 'resident_pdf', fileId: FILE_ID }, model.deps);
    expect(res.ok).toBe(true);
    expect((records[0].evidence as { file: Row }).file).toMatchObject({ name: '住民票.pdf', attachment_id: FILE_ID });
  });

  it('reads a supplier invoice’s amount in the intake’s currency', async () => {
    const { db, records } = fakeDb();
    const model = fakeModel({ readable: true, reason: '', fields: {
      number: { value: 'INV-0042', confidence: 0.99 }, total: { value: '128000', confidence: 0.97 }, due: { value: '2026-12-31', confidence: 0.9 },
    } });
    const res = await run(db, { functionId: FN, intake: 'invoice_pdf', text: '請求書番号 INV-0042 …', name: '請求書のメール' }, model.deps);
    expect(res).toMatchObject({ ok: true, data: { needsCheck: false } });
    expect(records[0].fields).toEqual({ number: 'INV-0042', total: { amount: '128000', currency: 'JPY' }, due: '2026-12-31' });
    expect((model.sent[0] as { messages: { content: Row[] }[] }).messages[0].content[1]).toMatchObject({ type: 'text' });
  });

  it('puts nothing in when the document is not what the intake reads, and still counts the spend', async () => {
    const { db, records, usage } = fakeDb();
    const model = fakeModel({ readable: false, reason: '住民票ではなく領収書です', fields: RESIDENT.fields });
    const res = await run(db, { functionId: FN, intake: 'resident_pdf', base64: PDF_B64, name: 'x.pdf' }, model.deps);
    expect(res).toMatchObject({ ok: false, error: expect.stringContaining('領収書') });
    expect(records).toHaveLength(0);
    expect(usage).toHaveLength(1);
  });

  it('does not call the model when the month’s budget is spent', async () => {
    const { db, records } = fakeDb({ spent: 20 });
    const model = fakeModel(RESIDENT);
    const res = await run(db, { functionId: FN, intake: 'resident_pdf', base64: PDF_B64, name: 'x.pdf' }, model.deps);
    expect(res).toMatchObject({ ok: false, error: expect.stringContaining('予算') });
    expect(model.sent).toHaveLength(0);
    expect(records).toHaveLength(0);
  });

  it('refuses what it cannot read before calling the model', async () => {
    const { db } = fakeDb();
    const model = fakeModel(RESIDENT);
    const cases: [Row, string][] = [
      [{ intake: 'customer_csv', base64: PDF_B64, name: 'x.pdf' }, 'ingestSustainmentRecords'],
      [{ intake: 'resident_pdf', base64: PDF_B64, name: 'book.xlsx' }, '読めない形式'],
      [{ intake: 'resident_pdf', base64: PDF_B64 }, 'name'],
      [{ intake: 'resident_pdf', base64: PDF_B64, name: 'x.pdf', text: 'a' }, 'どれか一つ'],
      [{ intake: 'resident_pdf', base64: '***', name: 'x.pdf' }, 'base64'],
      [{ intake: 'nope', text: 'a' }, 'resident_pdf, invoice_pdf'],
    ];
    for (const [input, says] of cases) {
      expect(await run(db, { functionId: FN, ...input }, model.deps)).toMatchObject({ ok: false, error: expect.stringContaining(says) });
    }
    const draft = fakeDb({ status: 'draft' });
    expect(await run(draft.db, { functionId: FN, intake: 'resident_pdf', text: 'a' }, model.deps)).toMatchObject({ ok: false, error: expect.stringContaining('下書き') });
    expect(model.sent).toHaveLength(0);
  });

  it('is a Sustainment tool on every entry the ledger is on', () => {
    const tool = catalog.catalogTool('ingestSustainmentFile');
    expect(tool).toMatchObject({ area: 'sustainment', effect: 'write' });
    expect(catalog.offeredIn('external', tool)).toBe(true);
    expect(catalog.offeredIn('element', tool)).toBe(false);
    expect(external.EXTERNAL_WRITE_TOOLS).toContain('ingestSustainmentFile');
    expect(routes.ROUTES.some((r: { tool: string; path: string }) => r.tool === 'ingestSustainmentFile' && r.path === '/sustainment-functions/{id}/intake-file')).toBe(true);
  });
});
