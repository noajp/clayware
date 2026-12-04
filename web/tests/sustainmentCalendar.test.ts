import { describe, expect, it } from 'vitest';
// Deno dependencies belong to the Edge runtime, not the web compiler graph.
const defs = await import(new URL('../../supabase/functions/_shared/sustainment/sustainmentDefinition.ts', import.meta.url).pathname);

// The calendar in the vessel's expressions (ELE_GAP-051): a day some months
// or years on, and a day's year, month, day of the month and day of the
// week, on books shaped like S009's (a lender's schedule: k months after
// the disbursement, the next day when that is a Sunday or a holiday) and
// S008's (a training valid until the day before the same day N years on).
// The holidays, the products and the lengths are the company's.

type Outcome = { rule: string; status: string; value?: unknown; reason?: string };

const raw = {
  intent: '予定表と有効の期間を持つ',
  sections: { facts: ['予定表の回', '研修の証明'] },
  types: [
    { key: 'inst', kind: 'commitment', fields: [
      { key: 'product', type: 'text' }, { key: 'disbursed', type: 'date' }, { key: 'k', type: 'number' },
      { key: 'base', type: 'date' }, { key: 'due', type: 'date' },
    ] },
    { key: 'cert', kind: 'fact', fields: [
      { key: 'qual', type: 'text' }, { key: 'obtained', type: 'date' }, { key: 'valid_to', type: 'date' },
    ] },
  ],
  norms: [
    { key: 'inst_base', on: 'inst', derive: 'base', version: 1,
      expr: 'product == "KIK" ? addDays(disbursed, 7 * k) : addMonths(disbursed, k)' },
    { key: 'inst_due', on: 'inst', derive: 'due', version: 1,
      expr: '[base, addDays(base, 1), addDays(base, 2), addDays(base, 3)]'
        + '.filter(d, d.getDayOfWeek() != 0 && !(d in ["2026-12-25", "2026-12-26", "2027-01-01"]))[0]' },
    { key: 'afgsu_years', value: { amount: '4', unit: 'year' }, valid_from: '2000-01-01', version: 1 },
    { key: 'incendie_years', value: { amount: '1', unit: 'year' }, valid_from: '2000-01-01', version: 1 },
    { key: 'cert_valid_to', on: 'cert', derive: 'valid_to', version: 1,
      expr: 'addDays(addYears(obtained, qual == "AFGSU 2" ? afgsu_years.amount : incendie_years.amount), -1)' },
  ],
};
const def = defs.readDefinition(raw);

const filled = (type: string, fields: Record<string, unknown>, day = '2026-12-01') =>
  defs.evaluateNorms(def, type, fields, { day }).fields;

describe('the calendar in rules', () => {
  it('can be published', () => {
    expect(defs.definitionErrors(def)).toEqual([]);
  });

  it('works out S009’s due days: months on, the next day on a Sunday or a holiday', () => {
    const due = (product: string, disbursed: string, k: number) => filled('inst', { product, disbursed, k: String(k) }).due;
    // L-1006: 2027-01-03 is a Sunday.
    expect(due('BIA', '2026-12-03', 1)).toBe('2027-01-04');
    expect(due('BIA', '2026-12-03', 2)).toBe('2027-02-03');
    expect(due('BIA', '2026-12-03', 6)).toBe('2027-06-03');
    // L-1001: 01-31 and 02-28 (the last day of February) are Sundays.
    expect(due('BIA', '2026-08-31', 5)).toBe('2027-02-01');
    expect(due('BIA', '2026-08-31', 6)).toBe('2027-03-01');
    // L-1002: 2026-11-15 is a Sunday.
    expect(due('BIA', '2026-07-15', 4)).toBe('2026-11-16');
    // L-1004, weekly: 12-25 and 12-26 are holidays and 12-27 a Sunday; 01-01 a holiday.
    expect(due('KIK', '2026-11-20', 5)).toBe('2026-12-28');
    expect(due('KIK', '2026-11-20', 6)).toBe('2027-01-02');
    expect(due('KIK', '2026-11-20', 7)).toBe('2027-01-08');
  });

  it('works out S008’s last valid days: the day before the same day N years on', () => {
    const last = (qual: string, obtained: string) => filled('cert', { qual, obtained }).valid_to;
    expect(last('AFGSU 2', '2022-12-20')).toBe('2026-12-19'); // M102
    expect(last('AFGSU 2', '2022-10-03')).toBe('2026-10-02'); // M207
    expect(last('Incendie', '2025-12-31')).toBe('2026-12-30'); // M203
    expect(last('Incendie', '2026-01-29')).toBe('2027-01-28'); // M205
    expect(last('Incendie', '2026-02-05')).toBe('2027-02-04'); // M206
    expect(last('Incendie', '2026-01-31')).toBe('2027-01-30'); // M208
    expect(last('AFGSU 2', '2026-12-10')).toBe('2030-12-09'); // M102's renewal
  });
});

/** A check on a record of `inst` with the given expression, worked out. */
function check(expr: string, records?: Record<string, { id: string; fields: Record<string, unknown>; stage?: string }[]>): Outcome {
  const d = defs.readDefinition({
    ...raw,
    norms: [
      { key: 'step', value: { amount: '90', unit: 'min' }, valid_from: '2000-01-01', version: 1 },
      { key: 'probe', on: 'inst', version: 1, expr },
    ],
  });
  const out = defs.evaluateNorms(d, 'inst', { product: 'BIA', disbursed: '2026-12-03', k: '2' }, {
    day: '2026-12-03',
    records: (type: string) => records?.[type] ?? [],
  }).outcomes as Outcome[];
  return out.find((o) => o.rule === 'probe')!;
}

describe('months and years on', () => {
  it.each([
    ['addMonths("2024-01-31", 1)', '2024-02-29'],
    ['addMonths("2026-01-31", 1)', '2026-02-28'],
    ['addMonths("2026-03-31", -1)', '2026-02-28'],
    ['addMonths("2026-11-30", 3)', '2027-02-28'],
    ['addMonths("2026-12-15", 1)', '2027-01-15'],
    ['addMonths("2026-01-15", -13)', '2024-12-15'],
    ['addYears("2024-02-29", 1)', '2025-02-28'],
    ['addYears("2024-02-29", 4)', '2028-02-29'],
    ['addYears("0099-06-15", 1)', '0100-06-15'],
    ['addYears("2026-06-15", -100)', '1926-06-15'],
  ])('%s is %s', (expr, want) => {
    expect(check(`${expr} == "${want}"`).status).toBe('kept');
  });

  it.each([
    ['addMonths("9999-12-01", 1)', 'goes past the days yyyy-MM-dd can write'],
    ['addMonths("2026-01-01", 1201)', 'whole number from -1200 to 1200'],
    ['addYears("2026-01-01", 1.5)', 'whole number from -100 to 100'],
    ['addMonths("2026-02-30", 1)', 'takes days written yyyy-MM-dd'],
    ['addYears("2026-01-01 10:00", 1)', 'takes days written yyyy-MM-dd'],
  ])('%s cannot be worked out', (expr, reason) => {
    const o = check(`${expr} == ""`);
    expect(o.status).toBe('unevaluated');
    expect(o.reason).toContain(reason);
  });
});

describe('the parts of a day', () => {
  it.each([
    ['"2027-01-03".getDayOfWeek()', 0],
    ['"2027-01-04".getDayOfWeek()', 1],
    ['"2027-01-02".getDayOfWeek()', 6],
    ['"2027-01-03".getMonth()', 1],
    ['"2026-12-31".getMonth()', 12],
    ['"2026-12-31".getDayOfMonth()', 31],
    ['"2026-12-31".getFullYear()', 2026],
    // A time's day as written, not UTC's.
    ['"2027-01-03T01:00+09:00".getDayOfMonth()', 3],
    ['"2027-01-03 23:30".getDayOfWeek()', 0],
    ['disbursed.getMonth()', 12],
  ])('%s is %s', (expr, want) => {
    expect(check(`${expr} == ${want}`).status).toBe('kept');
  });

  it('cannot read a part of what is not a day', () => {
    const o = check('"soon".getMonth() == 1');
    expect(o.status).toBe('unevaluated');
    expect(o.reason).toContain('reads a day written yyyy-MM-dd');
  });

  it('builds the first day of a quarter from the parts', () => {
    expect(check('addMonths(addDays("2026-11-17", 1 - "2026-11-17".getDayOfMonth()), -(("2026-11-17".getMonth() - 1) % 3)) == "2026-10-01"').status).toBe('kept');
  });
});

describe('the functions the check lets through', () => {
  // One call of each, true when the ledger works it out right. A function
  // added to the check without one here fails below.
  const SAMPLES: Record<string, string> = {
    size: 'size("ab") == 2', int: 'int("3") == 3', double: 'double("1.5") == 1.5', string: 'string(2) == "2"',
    bool: 'bool("true")', dyn: 'dyn(1) == 1', has: 'has(k)',
    sum: 'sum([1, 2]) == 3', count: 'count([1, 2]) == 2', min: 'min(1, 2) == 1', max: 'max([1, 2]) == 2',
    avg: 'avg([1, 3]) == 2', abs: 'abs(-1) == 1', round: 'round(1.5) == 2', floor: 'floor(1.5) == 1', ceil: 'ceil(1.2) == 2',
    addDays: 'addDays("2026-12-31", 1) == "2027-01-01"', addMonths: 'addMonths("2026-12-31", 2) == "2027-02-28"',
    addYears: 'addYears("2026-12-31", 1) == "2027-12-31"', daysBetween: 'daysBetween("2026-12-31", "2027-01-02") == 2',
    minutesBetween: 'minutesBetween("2026-12-31 08:00", "2026-12-31 09:30").amount == 90',
    addMinutes: 'addMinutes("2026-12-31 08:00", step) == "2026-12-31 09:30"', floorTo: 'floorTo(7, 5) == 5',
    confirmed: 'count(confirmed(inst)) == 1',
  };
  const METHOD_SAMPLES: Record<string, string> = {
    size: '"ab".size() == 2', contains: '"abc".contains("b")', startsWith: '"abc".startsWith("a")', endsWith: '"abc".endsWith("c")',
    getFullYear: '"2026-12-31".getFullYear() == 2026', getMonth: '"2026-12-31".getMonth() == 12',
    getDayOfMonth: '"2026-12-31".getDayOfMonth() == 31', getDayOfWeek: '"2026-12-31".getDayOfWeek() == 4',
  };
  const records = { inst: [
    { id: 'a', fields: { product: 'BIA', disbursed: '2026-12-01', k: '1' }, stage: 'confirmed' },
    { id: 'b', fields: { product: 'BIA', disbursed: '2026-12-02', k: '1' }, stage: 'claim' },
  ] };

  it('names a sample for each', () => {
    expect([...defs.EXPRESSION_FUNCTIONS].filter((fn: string) => !(fn in SAMPLES))).toEqual([]);
    expect([...defs.EXPRESSION_METHODS.keys()].filter((fn: string) => !(fn in METHOD_SAMPLES))).toEqual([]);
  });

  it.each([...Object.entries(SAMPLES), ...Object.entries(METHOD_SAMPLES)])('works out %s', (_fn, expr) => {
    expect(check(expr, records)).toMatchObject({ status: 'kept' });
  });

  it.each([
    ['"2026-12-31".getDate() == 31', 'calls “getDate”, which is not a function rules can use'],
    ['"2026-12-31".getDayOfYear() == 364', 'calls “getDayOfYear”, which is not a function rules can use'],
    ['"2026-12-31 08:00".getHours() == 8', 'calls “getHours”, which is not a function rules can use'],
    ['matches(product, "B.*")', 'calls “matches”, which is not a function rules can use'],
    ['product.matches("B.*")', 'calls “matches”, which is not a function rules can use'],
    ['uint(k) == 2', 'calls “uint”, which is not a function rules can use'],
    ['timestamp(disbursed) == disbursed', 'calls “timestamp”, which is not a function rules can use'],
    ['addMonths(disbursed) == disbursed', 'calls “addMonths” with 1 values; it takes 2'],
    ['addDays(disbursed, 1, 2) == disbursed', 'calls “addDays” with 3 values; it takes 2'],
    ['disbursed.getMonth(1) == 1', 'calls “getMonth” with 1 values; it takes 0'],
  ])('does not publish %s', (expr, message) => {
    const d = defs.readDefinition({ ...raw, norms: [{ key: 'probe', on: 'inst', version: 1, expr }] });
    expect(defs.definitionErrors(d).map(defs.gapText).join('\n')).toContain(message);
  });
});
