import { describe, expect, it } from 'vitest';
// Deno dependencies belong to the Edge runtime, not the web compiler graph.
const ledger = await import(new URL('../../supabase/functions/_shared/sustainment/sustainmentLedger.ts', import.meta.url).pathname);
const defs = await import(new URL('../../supabase/functions/_shared/sustainment/sustainmentDefinition.ts', import.meta.url).pathname);
const tools = await import(new URL('../../supabase/functions/_shared/sustainment/sustainmentTools.ts', import.meta.url).pathname);

// A subject's history (ELE_GAP-052), on a progress claim shaped like
// S010's: the claim is drafted and corrected, served, a payment schedule
// arrives late, and a bank line whose reference does not match is applied
// to it by an application record. The types, keys and names are the
// company's; the vessel keeps the shape.
const FN = '6f1d2c3b-4a59-4e8f-9b7c-1d2e3f4a5b6c';
const AUD = (amount: string) => ({ amount, currency: 'AUD' });
const raw = {
  intent: '出来高の請求',
  sections: { commitments: ['請求'], facts: ['入金'] },
  types: [
    { key: 'claim', kind: 'commitment', fields: [{ key: 'claim_no', type: 'text' }, { key: 'total', type: 'money', currency: 'AUD' }] },
    { key: 'serve', kind: 'fact', fields: [{ key: 'claim_no', type: 'text' }, { key: 'served_on', type: 'date' }] },
    { key: 'ps', kind: 'fact', fields: [{ key: 'claim_no', type: 'text' }, { key: 'amount', type: 'money', currency: 'AUD' }, { key: 'late', type: 'boolean' }] },
    { key: 'receipt', kind: 'fact', fields: [{ key: 'txn', type: 'text' }, { key: 'amount', type: 'money', currency: 'AUD' }, { key: 'reference', type: 'text' }] },
    { key: 'apply', kind: 'fact', fields: [{ key: 'txn', type: 'text' }, { key: 'claim_no', type: 'text' }] },
    { key: 'note', kind: 'document', fields: [{ key: 'claim', type: 'ref', ref: 'claim' }, { key: 'text', type: 'text' }] },
  ],
  subjects: [{
    key: 'claim', label: '請求', type: 'claim', by: ['claim_no'],
    related: [
      { type: 'serve', on: { claim_no: 'claim_no' } },
      { type: 'ps', on: { claim_no: 'claim_no' } },
      { type: 'receipt', on: { reference: 'claim_no' } },
      { type: 'apply', on: { claim_no: 'claim_no' } },
      { type: 'receipt', of: 'apply', on: { txn: 'txn' } },
      { type: 'note', on: { claim: '$id' } },
    ],
  }],
};
const def = defs.readDefinition(raw);

type Row = Record<string, unknown>;
let seq = 0;
const id = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;
function claim(type: string, fields: Row, extra: Row = {}): Row {
  const n = id();
  return {
    id: n, seq, function_id: FN, function_published_at: '2026-10-01T00:00:00Z', action: 'assert', type_key: type, kind: null,
    fields, target_id: null, source: 'ai', intake_key: null, row_key: null, occurred_on: null,
    recorded_at: `2026-10-${String(seq).padStart(2, '0')}T09:00:00Z`, recorded_by: null, agent: 'Agent', note: null, evidence: null, step: null, final: null,
    ...extra,
  };
}
const act = (action: 'confirm' | 'reverse', target: Row, extra: Row = {}): Row =>
  ({ ...claim('x', {}), action, type_key: null, fields: null, target_id: target.id, ...(action === 'confirm' ? { step: 1, final: true } : {}), ...extra });

function ledgerOfPC02() {
  const draft = claim('claim', { claim_no: 'P301-PC2', total: AUD('110000') });
  const reversal = act('reverse', draft, { evidence: { corrects: true } });
  const fixed = claim('claim', { claim_no: 'P301-PC02', total: AUD('110000') }, { target_id: draft.id });
  // Served under the number the draft had: still this claim's.
  const serve = claim('serve', { claim_no: 'P301-PC2', served_on: '2026-09-30' });
  const served = act('confirm', serve);
  const ps = claim('ps', { claim_no: 'P301-PC02', amount: AUD('99000'), late: true }, { note: '2026-10-14 に届いた' });
  const other = claim('claim', { claim_no: 'P301-PC03', total: AUD('50000') });
  const otherServe = claim('serve', { claim_no: 'P301-PC03', served_on: '2026-10-30' });
  const t9003 = claim('receipt', { txn: 'T-9003', amount: AUD('50000'), reference: 'P301-PC03' }, { source: 'intake', intake_key: 'bank_csv', row_key: 'T-9003#1' });
  const t9002 = claim('receipt', { txn: 'T-9002', amount: AUD('99000'), reference: 'INV 0912' }, { source: 'intake', intake_key: 'bank_csv', row_key: 'T-9002#1' });
  const blank = claim('receipt', { txn: '', amount: AUD('1'), reference: '' }, { source: 'intake', intake_key: 'bank_csv', row_key: '#1' });
  const apply = claim('apply', { txn: 'T-9002', claim_no: 'P301-PC02' });
  const blankApply = claim('apply', { txn: '', claim_no: 'P301-PC02' });
  const note = claim('note', { claim: draft.id, text: '元請けに電話' });
  const rows = [draft, reversal, fixed, serve, served, ps, other, otherServe, t9003, t9002, blank, apply, blankApply, note];
  return { draft, fixed, reversal, serve, served, ps, other, otherServe, t9003, t9002, blank, apply, blankApply, note, rows };
}

describe('subjects in the definition', () => {
  it('reads a subject and accepts it', () => {
    expect(def.subjects[0]).toEqual(raw.subjects[0]);
    expect(defs.definitionErrors(def)).toEqual([]);
  });

  it('refuses a subject whose links do not hold', () => {
    const bad = defs.readDefinition({
      ...raw,
      subjects: [
        { key: 'claim', type: 'invoice', related: [] },
        {
          key: 'claim', type: 'claim', by: ['number'], related: [
            { type: 'serve', of: 'receipt', on: { claim_no: 'claim_no' } },
            { type: 'refund', on: { claim_no: 'claim_no' } },
            { type: 'ps', on: { claim_no: '$id', amount: 'claim_no', nope: 'claim_no' } },
            { type: 'note', on: { claim: 'claim_no' } },
            { type: 'serve', on: {} },
            { type: 'apply', on: { claim_no: 'number' } },
          ],
        },
      ],
    });
    const messages = defs.definitionErrors(bad).map((g: { message: string }) => g.message);
    expect(messages).toEqual(expect.arrayContaining([
      'Subject “{subject}” is a “{type}”, which is not a type.',
      'Two subjects are named “{subject}”.',
      'Subject “{subject}” is named by “{field}”, which is not a field of {type}.',
      'Link {link} of subject “{subject}” hangs off “{of}”, which is not the subject’s type or a type tied before it.',
      'Link {link} of subject “{subject}” ties “{type}”, which is not a type.',
      'Link {link} of subject “{subject}” ties {type}.{field} to the id of {of}; only a reference to {of} holds its id.',
      'Link {link} of subject “{subject}” ties {type}.{field} ({kind}) to {of}.{other} ({otherKind}); tie fields of one kind.',
      'Link {link} of subject “{subject}” ties by “{field}”, which is not a field of {type}.',
      'Link {link} of subject “{subject}” ties the reference {type}.{field} to {of}.{other}; tie a reference to “{id}”, the id of the record it points at.',
      'Link {link} of subject “{subject}” needs the fields it is tied by (on).',
      'Link {link} of subject “{subject}” ties to “{other}”, which is not a field of {of}.',
    ]));
    const empty = defs.readDefinition({ ...raw, subjects: [{ key: 'claim', type: 'claim', related: [] }] });
    expect(defs.definitionErrors(empty).map((g: { message: string }) => g.message)).toContain('Subject “{subject}” needs the records tied to it (related).');
  });

  it('refuses the lines of an allocation as a subject or a link: their history is the record they split', () => {
    const split = defs.readDefinition({
      ...raw,
      types: [...raw.types, { key: 'line', kind: 'commitment', fields: [{ key: 'claim', type: 'ref', ref: 'claim' }, { key: 'amount', type: 'money', currency: 'AUD' }] }],
      allocations: [{ key: 'lines', from: 'claim', amount: 'total', to: 'line', into: 'amount', ref: 'claim', lines: '[{"amount": total}]' }],
      subjects: [
        { key: 'line', type: 'line', related: [{ type: 'serve', on: { claim_no: 'claim_no' } }] },
        { key: 'claim', type: 'claim', related: [{ type: 'line', on: { claim: '$id' } }] },
      ],
    });
    const messages = defs.definitionErrors(split).map((g: { message: string }) => g.message);
    expect(messages).toEqual(expect.arrayContaining([
      'Subject “{subject}” is a {type}, the lines of allocation “{allocation}”; make it the {from} they are part of.',
      'Link {link} of subject “{subject}” ties {type}, the lines of allocation “{allocation}”; tie the {from} they are part of.',
    ]));
  });

  it('takes subjects through the tools as the other typed parts', () => {
    const next = tools.applyDefinitionInput(defs.readDefinition({}), { subjects: raw.subjects });
    expect(next.subjects).toEqual(raw.subjects);
    expect(() => tools.applyDefinitionInput(defs.readDefinition({}), { subjects: [{ key: 's', type: 'claim', related: [{ type: 'serve', on: { claim_no: 1 } }] }] }))
      .toThrow('subjects[0].related[0].on');
    expect(() => tools.applyDefinitionInput(defs.readDefinition({}), { subjects: [{ key: 's', type: 'claim', related: {} }] }))
      .toThrow('subjects[0].related');
    expect(tools.DEFINITION_INPUT_KEYS).toContain('subjects');
    expect(tools.SUSTAINMENT_TOOL_NAMES.has('getSustainmentSubjectHistory')).toBe(true);
  });
});

describe('subjectHistory', () => {
  it('lays out every record tied to the claim in the order recorded, with where each came from (S010 C6)', () => {
    const l = ledgerOfPC02();
    const got = ledger.subjectHistory(def, l.rows, 'claim', { value: 'P301-PC02' });
    expect('error' in got).toBe(false);
    expect(got.history.map((r: Row) => r.id)).toEqual(
      [l.draft, l.reversal, l.fixed, l.serve, l.served, l.ps, l.t9002, l.apply, l.blankApply, l.note].map((r) => r.id),
    );
    const of = (row: Row) => got.history.find((r: Row) => r.id === row.id);
    expect(of(l.draft)).toMatchObject({ line: l.draft.id, type: 'claim', tie: null, source: 'ai', agent: 'Agent' });
    expect(of(l.reversal)).toMatchObject({ line: l.draft.id, type: 'claim', tie: null });
    expect(of(l.served)).toMatchObject({ line: l.serve.id, type: 'serve', tie: 1 });
    expect(of(l.ps)).toMatchObject({ type: 'ps', tie: 2, note: '2026-10-14 に届いた', fields: { late: true } });
    // The bank line whose reference does not match comes through the application.
    expect(of(l.apply)).toMatchObject({ type: 'apply', tie: 4 });
    expect(of(l.t9002)).toMatchObject({ type: 'receipt', tie: 5, source: 'intake', intake_key: 'bank_csv', row_key: 'T-9002#1' });
    expect(of(l.note)).toMatchObject({ type: 'note', tie: 6 });
    expect(got.records.find((r: Row) => r.id === l.draft.id)).toEqual({ id: l.draft.id, type: 'claim', current: l.fixed.id, tie: null });
    // Recorded order is time order.
    const at = got.history.map((r: Row) => r.recorded_at as string);
    expect([...at].sort()).toEqual(at);
  });

  it('ties nothing by an empty field, and nothing of another claim', () => {
    const l = ledgerOfPC02();
    const got = ledger.subjectHistory(def, l.rows, undefined, { value: 'P301-PC02' });
    const ids = got.history.map((r: Row) => r.id);
    for (const row of [l.blank, l.other, l.otherServe, l.t9003]) expect(ids).not.toContain(row.id);
  });

  it('finds the claim by any row of its line, or a line of its allocation', () => {
    const l = ledgerOfPC02();
    const byValue = ledger.subjectHistory(def, l.rows, 'claim', { value: 'P301-PC02' });
    for (const pick of [l.draft.id, l.fixed.id, l.reversal.id, `${l.fixed.id}:lines:1`]) {
      expect(ledger.subjectHistory(def, l.rows, 'claim', { id: pick })).toEqual(byValue);
    }
    // Found by the number it was first recorded under, too.
    expect(ledger.subjectHistory(def, l.rows, 'claim', { value: 'P301-PC2' })).toEqual(byValue);
  });

  it('says why when it cannot read the subject', () => {
    const l = ledgerOfPC02();
    expect(ledger.subjectHistory(def, l.rows, 'invoice', { value: 'x' }).error).toContain('対象「invoice」は定義書にありません');
    expect(ledger.subjectHistory(def, l.rows, 'claim', { id: l.serve.id }).error).toContain('型「serve」の記録');
    expect(ledger.subjectHistory(def, l.rows, 'claim', { id: id() }).error).toContain('この機能の台帳にありません');
    expect(ledger.subjectHistory(def, l.rows, 'claim', { value: 'P999' }).error).toContain('記録は台帳にありません');
    expect(ledger.subjectHistory(defs.readDefinition({ ...raw, subjects: [] }), l.rows, undefined, { value: 'x' }).error).toContain('subjects');
  });
});

describe('getSustainmentSubjectHistory', () => {
  /** Just enough of PostgREST for the reads the tool makes. */
  function fakeDb(rows: Row[], status = 'published') {
    const fnRow = { id: FN, status, definition: raw, activity_space_id: 'space' };
    return {
      from(table: string) {
        const q = {
          filters: [] as [string, unknown][],
          select() { return q; },
          eq(col: string, v: unknown) { q.filters.push([col, v]); return q; },
          order() { return q; },
          async range(from: number, to: number) {
            const hit = rows.filter((r) => q.filters.every(([c, v]) => r[c] === v)).sort((a, b) => (a.seq as number) - (b.seq as number));
            return { data: hit.slice(from, to + 1), error: null };
          },
          async maybeSingle() {
            return { data: table === 'sustainment_functions' && q.filters.every(([c, v]) => (fnRow as Row)[c] === v) ? fnRow : null, error: null };
          },
        };
        return q;
      },
    };
  }

  it('reads the subject through the tools, by value or by record', async () => {
    const l = ledgerOfPC02();
    const db = fakeDb(l.rows);
    const byValue = await tools.runSustainmentTool(db, 'getSustainmentSubjectHistory', { functionId: FN, value: 'P301-PC02' });
    expect(byValue.ok).toBe(true);
    expect(byValue.data.subject).toBe('claim');
    expect(byValue.meta.rows).toBe(byValue.data.history.length);
    const byRecord = await tools.runSustainmentTool(db, 'getSustainmentSubjectHistory', { functionId: FN, subject: 'claim', record: l.fixed.id });
    expect(byRecord.data).toEqual(byValue.data);
  });

  it('refuses a call that names the subject twice or not at all, and a draft', async () => {
    const l = ledgerOfPC02();
    const db = fakeDb(l.rows);
    for (const input of [{ functionId: FN }, { functionId: FN, record: l.draft.id, value: 'P301-PC02' }]) {
      const got = await tools.runSustainmentTool(db, 'getSustainmentSubjectHistory', input);
      expect(got).toEqual({ ok: false, error: '対象は record か value のどちらか一方で渡してください' });
    }
    expect((await tools.runSustainmentTool(db, 'getSustainmentSubjectHistory', { functionId: FN, record: 'PC02' })).error).toContain('record は記録の UUID');
    const draft = await tools.runSustainmentTool(fakeDb(l.rows, 'draft'), 'getSustainmentSubjectHistory', { functionId: FN, value: 'P301-PC02' });
    expect(draft.ok).toBe(false);
  });
});

describe('subjectHistory over several keys and two steps (S003 C7, S004 C3)', () => {
  // A supplier's invoice: its lines carry its number, and a credit note's
  // lines name the invoice they correct, so the credit note's header is
  // reached through them.
  const s003 = defs.readDefinition({
    intent: '仕入先の請求書の照合',
    sections: { commitments: ['請求書'] },
    types: [
      { key: 'invoice', kind: 'commitment', fields: [{ key: 'number', type: 'text' }, { key: 'doc', type: 'choice', options: ['invoice', 'credit'] }] },
      { key: 'invoice_line', kind: 'commitment', fields: [{ key: 'number', type: 'text' }, { key: 'corrects', type: 'text' }, { key: 'qty', type: 'number' }] },
    ],
    subjects: [{
      key: 'invoice', type: 'invoice', by: ['number'], related: [
        { type: 'invoice_line', on: { number: 'number' } },
        { type: 'invoice_line', on: { corrects: 'number' } },
        { type: 'invoice', of: 'invoice_line', on: { number: 'number' } },
      ],
    }],
  });

  it('reads the invoice, its lines, the credit note that corrects it and their confirmations', () => {
    expect(defs.definitionErrors(s003)).toEqual([]);
    const re4 = claim('invoice', { number: 'RE4', doc: 'invoice' });
    const line = claim('invoice_line', { number: 'RE4', qty: 550 }, { evidence: { norms: { broken: [{ rule: 'qty_ok' }] } } });
    const re5 = claim('invoice', { number: 'RE5', doc: 'invoice' });
    const gs1 = claim('invoice', { number: 'GS1', doc: 'credit' });
    const credit = claim('invoice_line', { number: 'GS1', corrects: 'RE4', qty: -50 });
    const ok = act('confirm', line, { source: 'person' });
    const rows = [re4, line, re5, gs1, credit, ok];
    const got = ledger.subjectHistory(s003, rows, 'invoice', { value: 'RE4' });
    expect(got.history.map((r: Row) => [r.id, r.tie])).toEqual([[re4.id, null], [line.id, 1], [gs1.id, 3], [credit.id, 2], [ok.id, 1]]);
  });

  it('names a subject by several fields, as an object or its JSON', () => {
    const day = defs.readDefinition({
      intent: '勤怠',
      sections: { facts: ['打刻'] },
      types: [
        { key: 'day', kind: 'fact', fields: [{ key: 'employee', type: 'text' }, { key: 'date', type: 'date' }] },
        { key: 'punch', kind: 'fact', fields: [{ key: 'employee', type: 'text' }, { key: 'date', type: 'date' }, { key: 'at', type: 'text' }] },
      ],
      subjects: [{ key: 'day', type: 'day', by: ['employee', 'date'], related: [{ type: 'punch', on: { employee: 'employee', date: 'date' } }] }],
    });
    const d17 = claim('day', { employee: 'E103', date: '2026-11-17' });
    const d18 = claim('day', { employee: 'E103', date: '2026-11-18' });
    const p17 = claim('punch', { employee: 'E103', date: '2026-11-17', at: '08:58' }, { source: 'intake', intake_key: 'clock' });
    const p18 = claim('punch', { employee: 'E103', date: '2026-11-18', at: '09:02' }, { source: 'intake', intake_key: 'clock' });
    const other = claim('punch', { employee: 'E104', date: '2026-11-17', at: '09:00' });
    const rows = [d17, d18, p17, p18, other];
    const want = [d17.id, p17.id];
    expect(ledger.subjectHistory(day, rows, 'day', { value: { employee: 'E103', date: '2026-11-17' } }).history.map((r: Row) => r.id)).toEqual(want);
    expect(ledger.subjectHistory(day, rows, 'day', { value: '{"employee":"E103","date":"2026-11-17"}' }).history.map((r: Row) => r.id)).toEqual(want);
    expect(ledger.subjectHistory(day, rows, 'day', { value: 'E103' }).error).toContain('employee・date');
    expect(ledger.subjectHistory(day, rows, 'day', { value: { employee: 'E103' } }).error).toContain('date がありません');
  });
});
