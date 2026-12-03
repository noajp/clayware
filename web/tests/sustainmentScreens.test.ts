import { describe, expect, it } from 'vitest';
import { BUSINESS_TEMPLATES, definitionFromTemplate, templateOf } from '@/Function/sustainment/businessTemplates';
import { definitionErrors, evaluateNorms, projectMatches, readDefinition, viewRows, type FunctionDefinition } from '@/Function/sustainment/definition';
import {
  boardColumns, changedFields, defaultColumns, defaultTotals, draftOf, lookupOf, matchesFilters, matchesSearch, metricText, readForm,
  recordName, recordsCsv, relatedLists, screenOfType, screensOf, sortRecords, standingIndex, sumField, titleField, usualUnit,
  valueText, withRefs, type AppRecord,
} from '@/Function/sustainment/screens';

// The screens a definition gives: which there are, how a record reads on
// them and what a form sends to the ledger. A wrong sum, a filter that drops
// records or a form that loses a value is a wrong book.

const def: FunctionDefinition = readDefinition({
  intent: 'x',
  types: [
    { key: 'customer', kind: 'party', label: '取引先', fields: [{ key: 'since', type: 'date' }, { key: 'name', type: 'text' }] },
    { key: 'invoice', kind: 'commitment', label: '請求', title: 'no', fields: [
      { key: 'no', type: 'text' }, { key: 'customer', type: 'ref', ref: 'customer' }, { key: 'state', type: 'choice', options: ['b', 'a'] },
      { key: 'total', type: 'money' }, { key: 'due', type: 'date' }, { key: 'sent', type: 'boolean' }] },
    { key: 'paid', kind: 'fact', fields: [{ key: 'memo', type: 'text' }, { key: 'on', type: 'date' }, { key: 'amount', type: 'money' }] },
    { key: 'applied', kind: 'fact', fields: [{ key: 'invoice', type: 'ref', ref: 'invoice' }, { key: 'paid', type: 'ref', ref: 'paid' }, { key: 'amount', type: 'money' }] },
  ],
  matches: [{ key: 'm', type: 'applied', amount: 'amount', commitment: { field: 'invoice', amount: 'total' }, fact: { field: 'paid', amount: 'amount' } }],
  views: [{ key: 'open', type: 'invoice', columns: { no: 'no', total: 'total' }, export: { columns: [{ column: 'no', name: '番号' }] } }],
  screens: [{ key: 'board', type: 'invoice', label: '請求の進み', layout: 'board', group: 'state' }],
});
const type = (key: string) => def.types.find((t) => t.key === key)!;

let n = 0;
const rec = (t: string, fields: Record<string, unknown>, over: Partial<AppRecord> = {}): AppRecord => ({
  id: `r${++n}`, type: t, fields, stage: 'confirmed', current: true, occurredOn: null, recordedAt: `2026-12-01T00:00:${String(n).padStart(2, '0')}Z`, source: 'person', restatedBy: [], ...over,
});
const plain = { locale: 'en-US', yes: 'Yes', no: 'No', day: (d: string) => d, time: (d: string) => d };
const words = (records: AppRecord[]) => withRefs(def, standingIndex(records), plain);

describe('the screens a definition gives', () => {
  it('opens the declared ones first, then one for each type and view nothing shows, the work before the master data', () => {
    expect(screensOf(def).map((s) => s.key)).toEqual(['board', 'type:paid', 'type:applied', 'type:customer', 'view:open']);
    expect(screensOf(def).map((s) => s.group)).toEqual(['work', 'work', 'work', 'masters', 'reports']);
    expect(screensOf(def)[4].labels).toEqual({ no: '番号' });
  });
  it('gives a definition with no screens one for every type', () => {
    expect(screensOf({ ...def, screens: [] }).map((s) => s.key)).toEqual(['type:invoice', 'type:paid', 'type:applied', 'type:customer', 'view:open']);
  });
  it('opens a record on its type’s unfiltered table when there is one', () => {
    const screens = screensOf({ ...def, screens: [...def.screens, { key: 'list', type: 'invoice' }] });
    expect(screenOfType(screens, 'invoice')?.key).toBe('list');
    expect(screenOfType(screensOf(def), 'invoice')?.key).toBe('board');
  });
  it('adds up money, but not a price beside a quantity, unless a match, a rule or a figure works with it', () => {
    const d = readDefinition({
      types: [
        { key: 'line', kind: 'fact', fields: [{ key: 'qty', type: 'quantity', unit: 'kg' }, { key: 'price', type: 'money' }, { key: 'total', type: 'money' }] },
        { key: 'cash', kind: 'fact', fields: [{ key: 'a', type: 'money' }, { key: 'b', type: 'money' }] }],
      norms: [{ key: 'line_total', on: 'line', derive: 'total', expr: 'price * 2', version: 1 }],
    });
    expect(defaultTotals(d, d.types[0])).toEqual(['total']);
    expect(defaultTotals(d, d.types[0], [{ key: 'm', sum: 'qty' }])).toEqual(['qty', 'total']);
    expect(defaultTotals(d, d.types[1])).toEqual(['a', 'b']);
    expect(screensOf(def).find((s) => s.view === 'open')?.totals).toEqual([]);
  });
  it('calls a record by the field its type names, else its first text', () => {
    expect(titleField(type('invoice'))?.key).toBe('no');
    expect(titleField(type('customer'))?.key).toBe('name');
    expect(titleField(type('applied'))?.key).toBe('invoice');
    expect(defaultColumns(type('customer'))).toEqual(['since']);
  });
});

describe('the check of the screens', () => {
  const said = (screens: unknown[]) => definitionErrors(readDefinition({ ...def, screens })).map((g) => g.message);
  it('passes what the screens above declare', () => expect(definitionErrors(def)).toEqual([]));
  it('refuses a screen of nothing, of both, of an unknown type, field or layout', () => {
    expect(said([{ key: 'a' }])).toEqual(['Screen “{screen}” shows the records of one type or the rows of one view; give it one of them.']);
    expect(said([{ key: 'a', type: 'invoice', view: 'open' }])).toHaveLength(1);
    expect(said([{ key: 'a', type: 'nope' }])).toEqual(['Screen “{screen}” shows “{type}”, which is not a type.']);
    expect(said([{ key: 'a', type: 'invoice', columns: ['nope'] }])).toEqual(['Screen “{screen}” uses “{field}”, which is not a field of {type}.']);
    expect(said([{ key: 'a', type: 'invoice', layout: 'gantt' }])).toHaveLength(1);
    expect(said([{ key: 'a', type: 'invoice' }, { key: 'a', type: 'paid' }])).toEqual(['Two screens are named “{screen}”.']);
  });
  it('asks a board for a field that makes columns, a calendar for a date, a figure for an amount, a filter for a known choice', () => {
    expect(said([{ key: 'a', type: 'invoice', layout: 'board', group: 'total' }])).toHaveLength(1);
    expect(said([{ key: 'a', type: 'invoice', layout: 'calendar' }])).toHaveLength(1);
    expect(said([{ key: 'a', type: 'invoice', metrics: [{ key: 'm', sum: 'no' }] }])).toEqual(['Screen “{screen}” adds up “{field}”, which is not an amount or a number.']);
    expect(said([{ key: 'a', type: 'invoice', filter: [{ field: 'state', is: ['z'] }] }])).toEqual(['Screen “{screen}” lists by “{value}”, which is not a choice of “{field}”.']);
    expect(said([{ key: 'a', type: 'invoice', filter: 'state' }])).toHaveLength(1);
  });
});

describe('the business templates', () => {
  const all = BUSINESS_TEMPLATES.flatMap((b) => b.functions);
  it('give every function records and screens, in both languages', () => {
    for (const f of all) {
      for (const locale of ['en', 'ja']) {
        const d = definitionFromTemplate(f, locale);
        expect(definitionErrors(d), `${f.key}:${locale}`).toEqual([]);
        expect(d.screens.length, f.key).toBeGreaterThan(0);
        // Stored and read back, a definition is the same definition.
        expect(readDefinition(JSON.parse(JSON.stringify(d)))).toEqual(d);
        for (const t of d.types) expect(t.fields.some((x) => x.key === t.title), `${f.key}.${t.key}`).toBe(true);
      }
    }
  });
  it('is found again from the key a function keeps', () => {
    expect(templateOf('crm.accounts')?.key).toBe('crm.accounts');
    expect(templateOf('gone')).toBeNull();
    expect(templateOf(null)).toBeNull();
  });
  it('works out what is left to pay, by its own rule and view', () => {
    const d = definitionFromTemplate(templateOf('accounting.invoicing')!, 'en');
    const yen = (amount: string) => ({ amount, currency: 'JPY' });
    expect(evaluateNorms(d, 'invoice', { number: 'A', amount: yen('1000'), tax: yen('100') }, { day: '2026-12-01' }).fields.total).toEqual(yen('1100'));
    const a = { id: 'a', fields: { number: 'A', status: 'Sent', total: yen('1100'), due_on: '2026-11-30', customer: 'c' }, stage: 'confirmed' };
    const b = { id: 'b', fields: { number: 'B', status: 'Void', total: yen('500'), due_on: '2026-12-31', customer: 'c' }, stage: 'confirmed' };
    const c = { id: 'd', fields: { number: 'C', status: 'Sent', total: yen('300'), due_on: '2026-12-31', customer: 'c' }, stage: 'confirmed' };
    const app = { id: 'x', fields: { memo: 'm', invoice: 'a', deposit: 'p', amount: yen('400') }, stage: 'confirmed' };
    const full = { id: 'y', fields: { memo: 'm', invoice: 'd', deposit: 'p', amount: yen('300') }, stage: 'confirmed' };
    const one: Record<string, { type: string; id: string; fields: Record<string, unknown> }> = {
      a: { type: 'invoice', ...a }, b: { type: 'invoice', ...b }, d: { type: 'invoice', ...c }, c: { type: 'customer', id: 'c', fields: { name: 'Acme' } }, p: { type: 'deposit', id: 'p', fields: { payer: 'x', amount: yen('400') } },
    };
    const of: Record<string, { id: string; fields: Record<string, unknown>; stage: string }[]> = { invoice: [a, b, c], application: [app, full], deposit: [], customer: [] };
    const result = viewRows(d, 'receivables', of.invoice, { day: '2026-12-03', record: (id) => one[id] ?? null, records: (t) => of[t] ?? [] });
    expect(result.undecided).toEqual([]);
    expect(result.rows.map((r) => r.columns)).toEqual([{ number: 'A', customer: 'Acme', due_on: '2026-11-30', total: yen('1100'), left: yen('700'), overdue: true }]);
  });
});

describe('how values read', () => {
  const c = rec('customer', { name: 'Acme' });
  const corrected = rec('customer', { name: 'Acme Ltd' });
  const old = rec('customer', { name: 'Acm' }, { current: false, restatedBy: [corrected.id] });
  const w = words([c, old, corrected]);
  it('writes money, quantities and yes/no as people do, exactly', () => {
    expect(valueText({ type: 'money' }, { amount: '1234567', currency: 'JPY' }, w)).toBe('¥1,234,567');
    const usd = (amount: string) => valueText({ type: 'money' }, { amount, currency: 'USD' }, w);
    expect(['1234.5', '0.125', '12345678901234567890'].map(usd)).toEqual(['$1,234.50', '$0.125', '12345678901234567890\u00a0USD']);
    expect(valueText({ type: 'quantity' }, { amount: '1200', unit: 'kg' }, w)).toBe('1,200\u00a0kg');
    expect(valueText({ type: 'boolean' }, false, w)).toBe('No');
    expect(valueText({ type: 'text' }, undefined, w)).toBe('');
  });
  it('names the record a reference points at, the one now standing', () => {
    expect(valueText({ type: 'ref' }, c.id, w)).toBe('Acme');
    expect(valueText({ type: 'ref' }, old.id, w)).toBe('Acme Ltd');
    expect(valueText({ type: 'ref' }, 'unknown', w)).toBe('');
    expect(recordName(def, rec('invoice', {}), w)).toBe('請求');
  });
});

describe('listing', () => {
  const acme = rec('customer', { name: 'Acme' });
  const a = rec('invoice', { no: 'A', state: 'a', total: { amount: '9', currency: 'JPY' }, due: '2026-12-02', customer: acme.id, sent: true });
  const b = rec('invoice', { no: 'B', state: 'b', total: { amount: '10', currency: 'JPY' }, sent: false });
  const c = rec('invoice', { no: 'C', total: { amount: '0.5', currency: 'USD' }, due: '2026-12-01' });
  const all = [acme, a, b, c];
  const w = words(all);
  const order = (column: string, desc = false) => sortRecords(type('invoice'), [a, b, c], [{ column, desc }], w).map((r) => r.fields.no);
  it('orders amounts by size, choices in the company’s order, and the empty last either way', () => {
    expect(sortRecords(type('invoice'), [b, a], [{ column: 'total' }], w).map((r) => r.fields.no)).toEqual(['A', 'B']);
    expect(order('state')).toEqual(['B', 'A', 'C']);
    expect(order('due')).toEqual(['C', 'A', 'B']);
    expect(order('due', true)).toEqual(['A', 'C', 'B']);
  });
  it('narrows by value and looks through the names of references', () => {
    expect([a, b, c].filter((r) => matchesFilters(r, [{ field: 'sent', is: ['true'] }]))).toEqual([a]);
    expect([a, b, c].filter((r) => matchesFilters(r, [{ field: 'state', is: ['a', 'b'] }]))).toEqual([a, b]);
    expect([a, b, c].filter((r) => matchesSearch(type('invoice'), r, 'acme', w))).toEqual([a]);
  });
  it('adds up exactly, one sum per currency', () => {
    const f = type('invoice').fields.find((x) => x.key === 'total')!;
    expect(sumField(f, [a, b, c])).toEqual([{ amount: '19', currency: 'JPY' }, { amount: '0.5', currency: 'USD' }]);
    const many = Array.from({ length: 3 }, () => rec('invoice', { total: { amount: '0.1', currency: 'USD' } }));
    expect(sumField(f, many)).toEqual([{ amount: '0.3', currency: 'USD' }]);
    expect(sumField(f, [rec('invoice', { total: { amount: '-0.05', currency: 'USD' } }), many[0]])).toEqual([{ amount: '0.05', currency: 'USD' }]);
    expect(metricText(type('invoice'), { key: 'n', filter: [{ field: 'state', is: ['a'] }] }, [a, b, c], 'en-US')).toBe('1');
    expect(metricText(type('invoice'), { key: 'n', sum: 'total' }, [a, b, c], 'en-US')).toBe('¥19 + $0.50');
  });
  it('leaves no record off a board', () => {
    const cols = boardColumns(type('invoice').fields.find((f) => f.key === 'state')!, [a, b, c], w);
    expect(cols.map((x) => [x.value, x.records.map((r) => r.fields.no)])).toEqual([['b', ['B']], ['a', ['A']], [null, ['C']]]);
    const odd = rec('invoice', { no: 'D', state: 'an option since removed' });
    expect(boardColumns(type('invoice').fields.find((f) => f.key === 'state')!, [odd], w).at(-1)).toMatchObject({ value: null, records: [odd] });
  });
  it('lists the records that point at one, and what is left of it', () => {
    const p = rec('paid', { memo: 'x', amount: { amount: '4', currency: 'JPY' } });
    const m = rec('applied', { invoice: a.id, paid: p.id, amount: { amount: '4', currency: 'JPY' } });
    const records = [...all, p, m];
    const standing = standingIndex(records);
    expect(relatedLists(def, acme, records, standing).map((r) => [r.type.key, r.records])).toEqual([['invoice', [a]]]);
    expect(relatedLists(def, a, records, standing).map((r) => [r.type.key, r.field.key, r.records])).toEqual([['applied', 'invoice', [m]]]);
    const side = projectMatches(def, lookupOf(records, standing))[0].commitments.find((s) => s.id === a.id);
    expect(side).toMatchObject({ matched: { amount: '4', currency: 'JPY' }, left: { amount: '5', currency: 'JPY' } });
  });
  it('keeps a formula a spreadsheet would run as text', () => {
    const csv = recordsCsv(type('invoice'), ['no', 'total'], [rec('invoice', { no: '=1+1', total: { amount: '-5', currency: 'JPY' } }), rec('invoice', { no: 'a,"b"' })], w);
    expect(csv).toBe("no,total,currency\r\n'=1+1,-5,JPY\r\n\"a,\"\"b\"\"\",,\r\n");
  });
});

describe('a form', () => {
  const t = type('invoice');
  const field = (key: string) => t.fields.find((f) => f.key === key)!;
  it('reads numbers as people type them', () => {
    const typed = (text: string) => {
      const read = readForm(t, { no: { text: 'x', unit: '' }, total: { text, unit: 'JPY' } }, new Set());
      return read.problems.total ? null : (read.fields.total as { amount: string } | undefined)?.amount;
    };
    expect(['1,200', '１２００', ' 1 200.50 ', '-3', '007', '.5', ''].map(typed)).toEqual(['1200', '1200', '1200.50', '-3', '7', '0.5', undefined]);
    expect(['abc', '1.2.3', '1e5', '--1'].map(typed)).toEqual([null, null, null, null]);
  });
  it('sends what was written, and says what is wrong by field', () => {
    const drafts = { no: { text: ' INV-1 ', unit: '' }, total: { text: '1,200', unit: 'jpy' }, due: { text: '2026-12-31', unit: '' }, sent: { text: 'false', unit: '' }, state: { text: 'a', unit: '' }, customer: { text: '', unit: '' } };
    expect(readForm(t, drafts, new Set())).toEqual({ fields: { no: 'INV-1', state: 'a', total: { amount: '1200', currency: 'JPY' }, due: '2026-12-31', sent: false }, problems: {} });
    expect(Object.keys(readForm(t, { ...drafts, no: { text: ' ', unit: '' }, total: { text: 'x', unit: 'JPY' } }, new Set()).problems)).toEqual(['no', 'total']);
    expect(readForm(t, { ...drafts, total: { text: '5', unit: 'Y' } }, new Set()).problems.total).toContain('three-letter');
    expect(readForm(t, drafts, new Set(['total'])).fields).not.toHaveProperty('total');
  });
  it('starts from what is stored and sends only what changed, null for what was cleared', () => {
    const before = { no: 'A', total: { amount: '5', currency: 'JPY' }, due: '2026-12-01', sent: true };
    const drafts = Object.fromEntries(t.fields.map((f) => [f.key, draftOf(f, (before as Record<string, unknown>)[f.key], usualUnit(f, [], 'USD'))]));
    expect(readForm(t, drafts, new Set()).fields).toEqual(before);
    expect(changedFields(t, before, readForm(t, drafts, new Set()).fields, new Set())).toEqual({});
    const after = readForm(t, { ...drafts, due: { text: '', unit: '' }, total: { text: '6', unit: 'JPY' } }, new Set()).fields;
    expect(changedFields(t, before, after, new Set())).toEqual({ total: { amount: '6', currency: 'JPY' }, due: null });
    // The database writes an object's keys in its own order.
    expect(changedFields(t, { total: { currency: 'JPY', amount: '5' } }, { total: { amount: '5', currency: 'JPY' } }, new Set())).toEqual({});
  });
  it('takes an instant to and from the local day and time', () => {
    const f = { key: 'at', type: 'datetime' };
    const stored = new Date(2026, 11, 3, 9, 30).toISOString();
    expect(draftOf(f, stored, '').text).toBe('2026-12-03T09:30');
    const when = { key: 'shift', kind: 'fact', fields: [{ key: 'name', type: 'text' }, f] };
    expect(readForm(when, { name: { text: 'x', unit: '' }, at: { text: '2026-12-03T09:30', unit: '' } }, new Set()).fields.at).toBe(stored);
  });
  it('reads a day as people type one, and refuses one that does not exist', () => {
    const typed = (text: string) => readForm(t, { no: { text: 'x', unit: '' }, due: { text, unit: '' } }, new Set());
    expect(['2026-12-03', '2026/12/3', '20261203', '２０２６／１２／３', '2026年12月3日'].map((d) => typed(d).fields.due)).toEqual(Array(5).fill('2026-12-03'));
    for (const bad of ['2026-02-30', '12/3', 'tomorrow', '2026-13-01']) expect(Object.keys(typed(bad).problems), bad).toEqual(['due']);
    const when = { key: 'shift', kind: 'fact', fields: [{ key: 'name', type: 'text' }, { key: 'at', type: 'datetime' }] };
    expect(readForm(when, { name: { text: 'x', unit: '' }, at: { text: '2026/12/3T', unit: '' } }, new Set()).problems.at).toBe('Enter the time too.');
  });
  it('opens an amount in its own currency, else the one its records are in most', () => {
    expect(usualUnit({ key: 'x', type: 'money', currency: 'EUR' }, [], 'USD')).toBe('EUR');
    expect(usualUnit(field('total'), [rec('invoice', { total: { amount: '1', currency: 'JPY' } })], 'USD')).toBe('JPY');
    expect(usualUnit(field('total'), [], 'USD')).toBe('USD');
  });
});
