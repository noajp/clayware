import { describe, expect, it } from 'vitest';

// HG-3 (inside P-22): the generic dispatch-time schema validation
// (supabase/functions/_shared/validateArgs.ts). A call that breaks
// its tool's declared schema is refused before the executor runs;
// these tests pin the mechanical subset the validator judges — and
// that it never invents rules the schema did not declare.

const mod = await import(new URL('../../supabase/functions/_shared/validateArgs.ts', import.meta.url).pathname) as unknown as {
  validateArgs: (schema: unknown, args: Record<string, unknown>) => string[];
  schemaViolationMessage: (toolName: string, problems: string[]) => string;
  withoutRetiredArgs: (name: string, input: Record<string, unknown>) => Record<string, unknown>;
};
const events = await import(new URL('../../supabase/functions/_shared/runEvents.ts', import.meta.url).pathname) as unknown as {
  SCHEMA_VIOLATION_PREFIX: string;
};

const schema = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    count: { type: 'number', minimum: 1, maximum: 10 },
    kind: { type: 'string', enum: ['a', 'b'] },
    code: { type: 'string', pattern: '^TC-\\d+$' },
    nested: { type: 'object', properties: { flag: { type: 'boolean' } }, required: ['flag'] },
    items: { type: 'array', items: { type: 'string' } },
  },
  required: ['title'],
};

describe('validateArgs', () => {
  it('passes a conforming call', () => {
    expect(mod.validateArgs(schema, { title: 'x', count: 3, kind: 'a', code: 'TC-001', nested: { flag: true }, items: ['a'] })).toEqual([]);
  });

  it('names a missing required argument', () => {
    const p = mod.validateArgs(schema, {});
    expect(p.some((x) => x.includes('title'))).toBe(true);
  });

  it('judges type, enum, pattern and range mechanically', () => {
    const p = mod.validateArgs(schema, { title: 5, count: 99, kind: 'z', code: 'XX-1' });
    expect(p.length).toBeGreaterThanOrEqual(4);
    expect(mod.validateArgs(schema, { title: 'x', count: 0 }).some((x) => x.includes('count'))).toBe(true);
  });

  it('descends into nested objects and array items', () => {
    expect(mod.validateArgs(schema, { title: 'x', nested: {} }).some((x) => x.includes('nested.flag'))).toBe(true);
    expect(mod.validateArgs(schema, { title: 'x', items: ['ok', 4] }).some((x) => x.includes('items[1]'))).toBe(true);
  });

  it('integer accepts whole numbers only; number accepts both', () => {
    const s = { type: 'object', properties: { n: { type: 'integer' }, m: { type: 'number' } } };
    expect(mod.validateArgs(s, { n: 2, m: 2.5 })).toEqual([]);
    expect(mod.validateArgs(s, { n: 2.5 })).toHaveLength(1);
  });

  it('an absent or shapeless schema judges nothing', () => {
    expect(mod.validateArgs(undefined, { a: 1 })).toEqual([]);
    expect(mod.validateArgs({}, { a: 1 })).toEqual([]);
    expect(mod.validateArgs(null, {})).toEqual([]);
  });

  it('a closed schema (additionalProperties: false) names an undeclared key instead of letting it be dropped', () => {
    const closed = { ...schema, additionalProperties: false };
    const p = mod.validateArgs(closed, { title: 'x', definition: {} });
    expect(p.some((x) => x.includes('definition') && x.includes('この引数はありません'))).toBe(true);
    expect(mod.validateArgs(closed, { title: 'x', count: 2 })).toEqual([]);
  });

  it('an open schema leaves undeclared keys alone, and a closed nested object judges its own keys', () => {
    expect(mod.validateArgs(schema, { title: 'x', anything: 1 })).toEqual([]);
    const closed = { ...schema, properties: { ...schema.properties, nested: { type: 'object', properties: { flag: { type: 'boolean' } }, additionalProperties: false } } };
    expect(mod.validateArgs(closed, { title: 'x', nested: { flag: true, extra: 1 } }).some((x) => x.includes('nested.extra'))).toBe(true);
  });

  it('a union type (a list) accepts any member — a spreadsheet cell is string, number, boolean or null', () => {
    const s = { type: 'object', properties: { sheets: { type: 'array', items: { type: 'object', properties: { rows: { type: 'array', items: { type: 'array', items: { type: ['string', 'number', 'boolean', 'null'] } } } } } } } };
    expect(mod.validateArgs(s, { sheets: [{ rows: [['品名', 2, 1.5, true, null]] }] })).toEqual([]);
    expect(mod.validateArgs(s, { sheets: [{ rows: [[{ bad: 1 }]] }] }).some((x) => x.includes('sheets[0].rows[0][0]'))).toBe(true);
    const nullable = { type: 'object', properties: { id: { type: ['string', 'null'] } } };
    expect(mod.validateArgs(nullable, { id: null })).toEqual([]);
    expect(mod.validateArgs(nullable, { id: 3 })).toHaveLength(1);
  });

  it('the refusal carries the prefix the log files schema violations by', () => {
    const msg = mod.schemaViolationMessage('updateElement', ['title: 必須です']);
    expect(msg.startsWith(events.SCHEMA_VIOLATION_PREFIX)).toBe(true);
    expect(msg).toContain('title');
  });
});

describe('withoutRetiredArgs', () => {
  it('drops the Element priority an older caller still sends, and nothing else', () => {
    expect(mod.withoutRetiredArgs('updateElement', { id: 'e', priority: 'high', title: 't' })).toEqual({ id: 'e', title: 't' });
    expect(mod.withoutRetiredArgs('listElements', { priority: 'low', status: 'todo' })).toEqual({ status: 'todo' });
    expect(mod.withoutRetiredArgs('createElements', { objectId: 'o', elements: [{ title: 'A', priority: 'high' }, { title: 'B' }] }))
      .toEqual({ objectId: 'o', elements: [{ title: 'A' }, { title: 'B' }] });
  });

  it('leaves other tools and clean calls as they are', () => {
    const clean = { id: 'e', title: 't' };
    expect(mod.withoutRetiredArgs('updateElement', clean)).toBe(clean);
    const other = { priority: 'high' };
    expect(mod.withoutRetiredArgs('someConnectorTool', other)).toBe(other);
  });
});
