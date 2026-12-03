import { describe, expect, it } from 'vitest';

import {
  DEFINITION_SECTIONS, definitionErrors, emptyDefinition, gapText, nextOrder, normOn, parseExpression, publishGaps, readDefinition,
  statusPatch, withSection,
} from '@/Function/sustainment/definition';
import { BUSINESS_TEMPLATES, definitionFromTemplate, say } from '@/Function/sustainment/businessTemplates';
import { parseItemIcon } from '@/Function/shared/itemIcon/itemIconValue';

describe('readDefinition', () => {
  it('reads a missing or malformed definition as empty', () => {
    for (const raw of [null, undefined, 'text', [], { sections: 'no' }]) {
      const def = readDefinition(raw);
      expect(def.intent).toBe('');
      expect(Object.values(def.sections).flat()).toEqual([]);
      expect(Object.keys(def.sections)).toEqual([...DEFINITION_SECTIONS]);
    }
  });
  it('keeps only non-empty text lines of the sections it knows', () => {
    const def = readDefinition({ intent: 'Bill customers', sections: { things: [' Invoice ', '', 3, null], other: ['x'] } });
    expect(def.intent).toBe('Bill customers');
    expect(def.sections.things).toEqual(['Invoice']);
    expect(Object.values(def.sections).flat()).toEqual(['Invoice']);
  });
});

describe('withSection', () => {
  it('replaces one section and drops blank lines, leaving the rest', () => {
    const base = withSection(emptyDefinition('x'), 'facts', ['Deposit']);
    const next = withSection(base, 'things', ['Account', '  ', ' Contact ']);
    expect(next.sections.things).toEqual(['Account', 'Contact']);
    expect(next.sections.facts).toEqual(['Deposit']);
    expect(base.sections.things).toEqual([]);
  });
});

describe('publishGaps', () => {
  it('asks for an intent, a thing, and a commitment or fact', () => {
    expect(publishGaps(emptyDefinition())).toHaveLength(4);
    const def = withSection(withSection(emptyDefinition('Bill customers'), 'things', ['Invoice']), 'facts', ['Invoice sent']);
    expect(publishGaps({ ...def, types: [{ key: 'sent', kind: 'fact', fields: [] }] })).toEqual([]);
  });
  it('asks for a type of record: lines alone give no screens', () => {
    const def = withSection(withSection(emptyDefinition('Bill customers'), 'things', ['Invoice']), 'facts', ['Invoice sent']);
    expect(publishGaps(def).map((g) => g.message)).toEqual(['Add at least one type of record with its fields. Without one the function has no screens.']);
  });
  it('counts typed things, commitments and facts as well as lines', () => {
    const def = readDefinition({ intent: 'x', types: [{ key: 'payee', kind: 'party', fields: [] }, { key: 'paid', kind: 'fact', fields: [] }] });
    expect(publishGaps(def)).toEqual([]);
    const onlyFacts = readDefinition({ intent: 'x', types: [{ key: 'paid', kind: 'fact', fields: [] }] });
    expect(publishGaps(onlyFacts).map((g) => g.message)).toEqual(['Add at least one thing it keeps track of.']);
  });
});

// A household's own definition (vessel S001 C1): its categories and a
// monthly budget, as values the kernel reads. The categories are the
// household's words, written here and nowhere in the vessel's code.
const HOUSEHOLD = {
  contract: 'sustainment/v0',
  intent: 'Match card statements to receipts and keep spending within the monthly budget',
  sections: { things: ['Card'], facts: ['A purchase on the card'] },
  types: [
    { key: 'card', label: 'カード', kind: 'resource', fields: [{ key: 'name', type: 'text' }] },
    {
      key: 'purchase', label: '買い物', kind: 'fact', fields: [
        { key: 'day', type: 'date' },
        { key: 'amount', label: '金額', type: 'money', currency: 'JPY' },
        { key: 'category', label: '区分', type: 'choice', options: ['食費', '日用品', '交通費'] },
        { key: 'card', type: 'ref', ref: 'card' },
      ],
    },
  ],
  norms: [
    { key: 'food_budget', label: '食費の予算', value: { amount: '60000', currency: 'JPY' }, per: 'month', valid_from: '2026-01-01', valid_to: '2026-06-30', version: 1 },
    { key: 'food_budget', label: '食費の予算', value: { amount: 65000, currency: 'JPY' }, per: 'month', valid_from: '2026-07-01', version: 2 },
    {
      key: 'food_within_budget', label: '食費が予算内',
      expr: "sum(purchase.filter(p, p.category == '食費').map(p, p.amount.amount)) <= double(food_budget.amount)", version: 1,
    },
    { key: 'card_named', on: 'purchase', expr: "size(card.name) > 0 && has(card.name)", version: 1 },
  ],
};

describe('typed definition', () => {
  it('reads back the categories and a budget as values with currency and days in effect (S001 C1)', () => {
    const def = readDefinition(JSON.parse(JSON.stringify(HOUSEHOLD)));
    expect(definitionErrors(def)).toEqual([]);
    expect(publishGaps(def)).toEqual([]);
    const category = def.types.find((t) => t.key === 'purchase')!.fields.find((f) => f.key === 'category')!;
    expect(category.options).toEqual(['食費', '日用品', '交通費']);
    expect(normOn(def, 'food_budget', '2026-03-15')).toMatchObject({
      value: { amount: '60000', currency: 'JPY' }, per: 'month', valid_from: '2026-01-01', valid_to: '2026-06-30', version: 1,
    });
    expect(normOn(def, 'food_budget', '2026-07-01')?.value).toEqual({ amount: '65000', currency: 'JPY' });
    expect(normOn(def, 'food_budget', 'someday')).toBeNull();
  });

  it('refuses a rule that uses a field the type does not have', () => {
    const def = readDefinition({
      ...HOUSEHOLD,
      norms: [{ key: 'over', expr: "purchase.exists(p, p.shop == 'x')", version: 1 }],
    });
    expect(definitionErrors(def)).toEqual([{
      message: 'Rule “{rule}” uses “{type}.{field}”, which is not a field of {type}.',
      values: { rule: 'over', type: 'purchase', field: 'shop' },
    }]);
    expect(publishGaps(def).length).toBeGreaterThan(0);
  });

  it('refuses unknown names, functions, unreadable expressions and circles', () => {
    const messages = (norms: unknown[]) => definitionErrors(readDefinition({ ...HOUSEHOLD, norms })).map((g) => g.values);
    expect(messages([{ key: 'a', expr: 'nothing > 1', version: 1 }])).toEqual([{ rule: 'a', name: 'nothing' }]);
    expect(messages([{ key: 'a', expr: 'shell(1)', version: 1 }])).toEqual([{ rule: 'a', fn: 'shell' }]);
    expect(messages([{ key: 'a', on: 'purchase', expr: 'amount >', version: 1 }])[0]).toMatchObject({ rule: 'a', at: 9 });
    expect(messages([{ key: 'a', expr: 'b + 1', version: 1 }, { key: 'b', expr: 'a + 1', version: 1 }]))
      .toEqual([{ rules: 'a → b → a' }]);
  });

  it('checks names, field types, values and days in effect', () => {
    const def = readDefinition({
      intent: 'x',
      types: [
        { key: 'bad name', kind: 'thing', fields: [{ key: 'q', type: 'quantity' }, { key: 'm', type: 'money', currency: 'yen' }, { key: 'c', type: 'choice' }, { key: 'r', type: 'ref', ref: 'nope' }] },
        { key: 'x', kind: 'party', fields: [{ key: 'a', type: 'text' }, { key: 'a', type: 'colour' }] },
      ],
      norms: [
        { key: 'x', value: true, version: 1 },
        { key: 'n', version: 1.5 },
        { key: 'v', value: { amount: 'ten', currency: 'EUR' }, per: 'fortnight', valid_from: '2026-02-30', version: 1 },
        { key: 'w', value: '0.1', valid_from: '2026-05-01', valid_to: '2026-04-01', version: 1 },
        { key: 'o', value: 1, valid_from: '2026-01-01', version: 1 },
        { key: 'o', value: 2, valid_from: '2026-06-01', version: 2 },
        { key: 'o', value: 3, valid_from: '2026-07-01', version: 2 },
      ],
    });
    const found = definitionErrors(def).map((g) => g.message);
    for (const m of [
      'The name of type “{type}” must use letters, digits and _, starting with a letter.',
      'Type “{type}” must be one of: {kinds}.',
      'Field “{type}.{field}” is a quantity and needs a unit, or the units its values may be in.',
      'Field “{type}.{field}” has a currency that is not a three-letter code.',
      'Field “{type}.{field}” needs at least one choice.',
      'Field “{type}.{field}” refers to “{ref}”, which is not a type.',
      'Type “{type}” has two fields named “{field}”.',
      'Field “{type}.{field}” must be one of: {fieldTypes}.',
      'Rule “{rule}” has the same name as a type.',
      'Rule “{rule}” needs a version that is a whole number from 1.',
      'Rule “{rule}” needs an expression or a value.',
      'Rule “{rule}” has an amount that is not a number.',
      'Rule “{rule}” must repeat per one of: {periods}.',
      'Rule “{rule}” starts on a day that is not a calendar day (yyyy-MM-dd).',
      'Rule “{rule}” ends before it starts.',
      'Rule “{rule}” has two versions numbered {version}.',
      'Versions {a} and {b} of rule “{rule}” are in effect on the same days.',
    ]) expect(found, m).toContain(m);
  });

  it('keeps the text lines and drops typed rows without a key', () => {
    const def = readDefinition({ ...HOUSEHOLD, types: [...HOUSEHOLD.types, { kind: 'party' }, 'x'], norms: [null, { expr: '1' }] });
    expect(def.sections.things).toEqual(['Card']);
    expect(def.types.map((t) => t.key)).toEqual(['card', 'purchase']);
    expect(def.norms).toEqual([]);
  });

  it('asks for an amount past 2^53 as text, since it may have been rounded on its way in', () => {
    const def = readDefinition({ ...HOUSEHOLD, norms: [{ key: 'cap', value: { amount: 9007199254740993, currency: 'JPY' }, version: 1 }] });
    expect(definitionErrors(def).map(gapText)).toEqual(['Rule “cap” has an amount that is not a number.']);
    const asText = readDefinition({ ...HOUSEHOLD, norms: [{ key: 'cap', value: { amount: '9007199254740993', currency: 'JPY' }, version: 1 }] });
    expect(asText.norms[0].value).toEqual({ amount: '9007199254740993', currency: 'JPY' });
    expect(definitionErrors(asText)).toEqual([]);
  });

  it('reports a currency that is not text instead of dropping it', () => {
    const def = readDefinition({ ...HOUSEHOLD, norms: [{ key: 'cap', value: { amount: '1', currency: 840 }, version: 1 }] });
    expect(definitionErrors(def).map(gapText)).toEqual(['Rule “cap” has a currency that is not a three-letter code.']);
  });

  it('checks a field read from one item of a type', () => {
    const def = readDefinition({ ...HOUSEHOLD, norms: [{ key: 'first', expr: 'purchase[0].shop == 1', version: 1 }] });
    expect(definitionErrors(def).map(gapText)).toEqual(['Rule “first” uses “purchase.shop”, which is not a field of purchase.']);
  });

  it('keeps long runs and chains within what the check can walk', () => {
    expect(parseExpression(`${'!'.repeat(1990)}true`)).toMatchObject({ ok: false, error: expect.stringMatching(/nests more than/) });
    const chain = readDefinition({ ...HOUSEHOLD, norms: [{ key: 'sum', expr: Array(999).fill('1').join('+'), version: 1 }] });
    expect(() => definitionErrors(chain)).not.toThrow();
  });
});

describe('parseExpression', () => {
  it('reads CEL: members, calls, macros, lists, maps, conditions and in', () => {
    for (const src of [
      'a.b.c[0] + f(1, 2.5, "x\\n", \'y\') * -3 % 2',
      '[1, 2,].exists(x, x in [2]) ? {"k": true}["k"] : null',
      '!(a && b || c) != false',
      '0x1F + 3u + .5e2',
    ]) expect(parseExpression(src), src).toMatchObject({ ok: true });
  });
  it('says where an expression stops making sense', () => {
    expect(parseExpression('')).toMatchObject({ ok: false });
    expect(parseExpression('a +')).toMatchObject({ ok: false, at: 3 });
    expect(parseExpression('"open')).toMatchObject({ ok: false, at: 0 });
    expect(parseExpression('a b')).toMatchObject({ ok: false, at: 2 });
    expect(parseExpression('a; b')).toMatchObject({ ok: false, at: 1 });
    expect(parseExpression('if > 1')).toMatchObject({ ok: false, at: 0 });
    expect(parseExpression('('.repeat(40) + '1' + ')'.repeat(40))).toMatchObject({ ok: false });
    expect(parseExpression('1+'.repeat(1001) + '1')).toMatchObject({ ok: false });
  });
});

describe('nextOrder', () => {
  it('puts a new function after the last one', () => {
    expect(nextOrder([])).toBe(1);
    expect(nextOrder([{ order_index: 2 }, { order_index: null }])).toBe(3);
  });
});

describe('statusPatch', () => {
  it('stamps the time on publishing and clears it on going back to a draft', () => {
    const now = new Date('2026-11-28T03:00:00.000Z');
    expect(statusPatch('published', now)).toEqual({ status: 'published', published_at: '2026-11-28T03:00:00.000Z' });
    expect(statusPatch('draft', now)).toEqual({ status: 'draft', published_at: null });
  });
});

const FUNCTION_TEMPLATES = BUSINESS_TEMPLATES.flatMap((b) => b.functions);

describe('business templates', () => {
  it('gives every template and function a unique key and an icon the app can draw', () => {
    const keys = [...BUSINESS_TEMPLATES.map((b) => b.key), ...FUNCTION_TEMPLATES.map((f) => f.key)];
    expect(new Set(keys).size).toBe(keys.length);
    for (const item of [...BUSINESS_TEMPLATES, ...FUNCTION_TEMPLATES]) expect(parseItemIcon(item.icon), item.key).not.toBeNull();
  });
  it('starts every function with a definition that can be published as it is', () => {
    for (const f of FUNCTION_TEMPLATES) {
      for (const locale of ['en', 'ja']) expect(publishGaps(definitionFromTemplate(f, locale)), `${f.key}:${locale}`).toEqual([]);
    }
  });
  it('writes the definition in Japanese for ja and English otherwise', () => {
    const f = FUNCTION_TEMPLATES.find((t) => t.key === 'accounting.invoicing')!;
    expect(definitionFromTemplate(f, 'ja').intent).toBe(f.intent.ja);
    expect(definitionFromTemplate(f, 'fr').intent).toBe(f.intent.en);
    expect(say(BUSINESS_TEMPLATES[0].name, 'ja')).toBe('顧客管理');
  });
});
