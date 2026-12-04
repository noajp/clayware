import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// Deno dependencies belong to the Edge runtime, not the web compiler graph.
const ledger = await import(new URL('../../supabase/functions/_shared/sustainment/sustainmentLedger.ts', import.meta.url).pathname);
const def = await import(new URL('../../supabase/functions/_shared/sustainment/sustainmentDefinition.ts', import.meta.url).pathname);
const reading = await import(new URL('../../supabase/functions/_shared/sustainment/sustainmentReading.ts', import.meta.url).pathname);

// S003 (a German parts maker): bar stock comes in kg, plating and tools in
// pieces (Stk), and an order line, a receipt and an invoice line each hold
// one quantity in whichever. The units are the company's; the vessel keeps
// a quantity's unit on each record and never adds or compares two units.
const receiptsCsv = readFileSync(new URL('../../vessel/simulations/S003/receipts-2026-11.csv', import.meta.url).pathname, 'utf8');

const definition = def.readDefinition({
  intent: '購買の三点照合',
  types: [
    { key: 'po_line', kind: 'commitment', fields: [{ key: 'line_ref', type: 'text' }, { key: 'qty', type: 'quantity', units: ['kg', 'Stk'] }] },
    { key: 'receipt', kind: 'fact', fields: [
      { key: 'date', type: 'date' }, { key: 'delivery_note', type: 'text' }, { key: 'po_ref', type: 'text' },
      { key: 'qty', type: 'quantity', units: ['kg', 'Stk'] },
      { key: 'line_qty', type: 'quantity', units: ['kg', 'Stk'] },
    ] },
  ],
  norms: [
    { key: 'within_order', on: 'receipt', expr: 'qty <= po_line.filter(l, l.line_ref == po_ref).map(l, l.qty)[0]', version: 1 },
    { key: 'copy_qty', on: 'receipt', derive: 'line_qty', expr: 'qty', version: 1 },
  ],
  intakes: [
    { key: 'receipts', type: 'receipt', columns: { date: '日付', delivery_note: '納品書', po_ref: '発注・明細', qty: '数量', 'qty.unit': '単位' },
      row_key: ['delivery_note', 'po_ref'], occurred: 'date' },
  ],
});

type Rec = { id: string; type: string; fields: Record<string, unknown> };
const lookupOf = (records: Rec[]) => ({
  record: (id: string) => records.find((r) => r.id === id) ?? null,
  records: (type: string) => records.filter((r) => r.type === type),
});

describe('quantities that carry their own unit', () => {
  it('passes the check with a list of units, and refuses both, neither or a unit twice', () => {
    expect(def.definitionErrors(definition)).toEqual([]);
    const errors = (field: Record<string, unknown>) => def.definitionErrors(def.readDefinition({
      types: [{ key: 't', kind: 'fact', fields: [{ key: 'q', type: 'quantity', ...field }] }],
    })).map((g: { message: string }) => g.message);
    expect(errors({ unit: 'kg', units: ['kg'] })).toEqual(['Field “{type}.{field}” has one unit (unit) and a list of units (units); give it one of them.']);
    expect(errors({ units: [] })).toEqual(['Field “{type}.{field}” is a quantity and needs a unit, or the units its values may be in.']);
    expect(errors({ units: ['kg', 'kg'] })).toEqual(['Field “{type}.{field}” lists unit “{unit}” twice.']);
    expect(errors({ unit: 'kg' })).toEqual([]);
  });

  it('checks an intake’s unit column', () => {
    const errors = (intake: Record<string, unknown>, fields: unknown[] = [{ key: 'q', type: 'quantity', units: ['kg'] }, { key: 'u', type: 'quantity', unit: 'kg' }]) =>
      def.definitionErrors(def.readDefinition({ types: [{ key: 't', kind: 'fact', fields }], intakes: [{ key: 'i', type: 't', ...intake }] }))
        .map((g: { message: string }) => g.message);
    expect(errors({ columns: { q: 'Q', 'q.unit': 'U' } })).toEqual([]);
    expect(errors({ columns: { 'q.unit': 'U' } })).toEqual(['Intake “{intake}” reads the unit of “{field}” but not its amount.']);
    expect(errors({ columns: { u: 'Q', 'u.unit': 'U' } })).toEqual(['Intake “{intake}” reads a unit for “{field}”, which is not a quantity field of {type} with a list of units.']);
    expect(errors({ columns: { q: 'Q', 'q.unit': 'U' }, row_key: ['q.unit'] })).toEqual(['Intake “{intake}” tells rows apart by “{field}”, a unit column; use the quantity “{quantity}”, whose value holds its unit.']);
    expect(errors({ reads: 'file', columns: { q: 'Menge', 'q.unit': 'Einheit' } })).toEqual(['Intake “{intake}” reads a file, which gives a quantity’s unit with its amount; leave out “{field}.unit”.']);
  });

  it('reads each receipt’s unit from the unit column of S003’s CSV (C2)', () => {
    const out = ledger.intakeRecords(definition, 'receipts', ledger.csvObjects(receiptsCsv));
    expect(out.errors).toEqual([]);
    expect(out.records.map((r: { fields: Record<string, unknown> }) => r.fields.qty)).toEqual([
      { amount: '800', unit: 'kg' }, { amount: '1200', unit: 'kg' }, { amount: '1500', unit: 'kg' },
      { amount: '4950', unit: 'Stk' }, { amount: '200', unit: 'Stk' }, { amount: '800', unit: 'kg' }, { amount: '50', unit: 'kg' },
    ]);
    // The unit column is read with the quantity, never as a field of its own.
    expect(Object.keys(out.records[0].fields)).not.toContain('qty.unit');
  });

  it('reads a unit written after the amount, and refuses one the field does not take', () => {
    const field = definition.types[1].fields.find((f: { key: string }) => f.key === 'qty');
    expect(ledger.readCell(field, '1.234,5 kg', { decimal: ',' })).toEqual({ ok: true, value: { amount: '1234.5', unit: 'kg' } });
    expect(ledger.readCell(field, '4950Stk', {})).toEqual({ ok: true, value: { amount: '4950', unit: 'Stk' } });
    expect(ledger.readCell(field, '800', {}, 'Stk')).toEqual({ ok: true, value: { amount: '800', unit: 'Stk' } });
    expect(ledger.readCell(field, '800 lb', {}).ok).toBe(false);
    expect(ledger.readCell(field, '800', {}).ok).toBe(false);
    expect(ledger.readCell(field, '800 kg', {}, 'Stk').ok).toBe(false);
    // A field with one unit reads as before, and still refuses another unit.
    const fixed = { key: 'w', type: 'quantity', unit: 'kg' };
    expect(ledger.readCell(fixed, '1,200', {})).toEqual({ ok: true, value: { amount: '1200', unit: 'kg' } });
    expect(ledger.readCell(fixed, '1200 Stk', {}).ok).toBe(false);
  });

  it('takes a claim’s unit from its value, among the field’s units', () => {
    const receipt = definition.types[1];
    expect(ledger.recordFields(receipt, { qty: { amount: '4950', unit: 'Stk' } })).toEqual({ qty: { amount: '4950', unit: 'Stk' } });
    expect(() => ledger.recordFields(receipt, { qty: { amount: '4950', unit: 'lb' } })).toThrow(/単位「lb」.*kg \/ Stk/);
    expect(() => ledger.recordFields(receipt, { qty: '4950' })).toThrow(/kg \/ Stk/);
    const fixed = { key: 't', kind: 'fact', fields: [{ key: 'w', type: 'quantity', unit: 'kg' }] };
    expect(ledger.recordFields(fixed, { w: 3 })).toEqual({ w: { amount: '3', unit: 'kg' } });
    expect(() => ledger.recordFields(fixed, { w: { amount: '3', unit: 'Stk' } })).toThrow();
  });

  it('totals each order line in its own unit (C2: B1-1 2,000 kg, B3-1 4,950 Stk)', () => {
    const rows = ledger.intakeRecords(definition, 'receipts', ledger.csvObjects(receiptsCsv)).records;
    const records: Rec[] = rows.map((r: { fields: Record<string, unknown> }, i: number) => ({ id: `r${i}`, type: 'receipt', fields: r.fields }));
    const totals = def.totalsOf(definition, lookupOf(records), { type: 'receipt', sum: 'qty', by: ['po_ref'] });
    const of = (ref: string | null) => totals.find((g: { by: Record<string, unknown> }) => g.by.po_ref === ref)?.sum;
    expect(of('B1-1')).toEqual([{ amount: '2000', unit: 'kg' }]);
    expect(of('B3-1')).toEqual([{ amount: '4950', unit: 'Stk' }]);
    // Over all receipts: one sum per unit, kg never added to Stk.
    const all = def.totalsOf(definition, lookupOf(records), { type: 'receipt', sum: 'qty' });
    expect(all[0].sum).toEqual([{ amount: '4350', unit: 'kg' }, { amount: '5150', unit: 'Stk' }]);
  });

  it('cannot compare kg with Stk, and a filled field keeps the value’s unit', () => {
    const lines: Rec[] = [
      { id: 'p1', type: 'po_line', fields: { line_ref: 'B1-1', qty: { amount: '2000', unit: 'kg' } } },
      { id: 'p3', type: 'po_line', fields: { line_ref: 'B3-1', qty: { amount: '5000', unit: 'Stk' } } },
    ];
    const ctx = { day: '2026-11-12', ...lookupOf(lines) };
    const same = def.evaluateNorms(definition, 'receipt', { po_ref: 'B3-1', qty: { amount: '4950', unit: 'Stk' } }, ctx);
    expect(same.outcomes.find((o: { rule: string }) => o.rule === 'within_order')?.status).toBe('kept');
    expect(same.fields.line_qty).toEqual({ amount: '4950', unit: 'Stk' });
    const mixed = def.evaluateNorms(definition, 'receipt', { po_ref: 'B3-1', qty: { amount: '4950', unit: 'kg' } }, ctx);
    const outcome = mixed.outcomes.find((o: { rule: string }) => o.rule === 'within_order');
    expect(outcome?.status).toBe('unevaluated');
    expect(outcome?.reason).toMatch(/kg and Stk/);
  });

  it('tells the reader of a file to write the unit after the amount', () => {
    const intake = { key: 'mail', reads: 'file', type: 'receipt', columns: { qty: 'Menge' } };
    expect(reading.readingPrompt(definition.types[1], intake, '')).toContain('kg / Stk');
  });
});
