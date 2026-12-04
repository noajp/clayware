import { describe, expect, it } from 'vitest';

const def = await import(new URL('../../supabase/functions/_shared/sustainment/sustainmentDefinition.ts', import.meta.url).pathname);

// Vessel S004 (a 200-person BPO in India, attendance), C1, C2 and C5: the
// matching window, the grace for lateness, the hours worked and the overtime
// all come from the company's values through expressions. The evaluator knows
// times and lengths of time in min and h, and nothing of shifts or overtime.
const S004 = def.readDefinition({
  intent: 'Attendance from punches against the roster',
  types: [
    {
      key: 'roster', kind: 'commitment', fields: [
        { key: 'emp_code', type: 'text' },
        { key: 'date', type: 'date' },
        { key: 'shift', type: 'choice', options: ['D', 'A', 'N'] },
        { key: 'start_at', type: 'text' },
        { key: 'end_at', type: 'text' },
        { key: 'win_from', type: 'text' },
        { key: 'win_to', type: 'text' },
        { key: 'late_after', type: 'text' },
      ],
    },
    { key: 'punch', kind: 'fact', fields: [{ key: 'emp_code', type: 'text' }, { key: 'at', type: 'datetime' }] },
    {
      key: 'attendance', kind: 'fact', fields: [
        { key: 'roster', type: 'ref', ref: 'roster' },
        { key: 'emp_code', type: 'text' },
        { key: 'punches', type: 'number' },
        { key: 'in_at', type: 'text' },
        { key: 'out_at', type: 'text' },
        { key: 'worked', type: 'quantity', unit: 'min' },
        { key: 'late', type: 'boolean' },
        { key: 'overtime', type: 'quantity', unit: 'h' },
      ],
    },
  ],
  norms: [
    { key: 'shift_d_start', value: '09:00', valid_from: '2026-01-01', version: 1 },
    { key: 'shift_a_start', value: '13:30', valid_from: '2026-01-01', version: 1 },
    { key: 'shift_n_start', value: '18:30', valid_from: '2026-01-01', version: 1 },
    { key: 'shift_length', value: { amount: '9', unit: 'h' }, valid_from: '2026-01-01', version: 1 },
    { key: 'window_before', value: { amount: '120', unit: 'min' }, valid_from: '2026-01-01', version: 1 },
    { key: 'window_after', value: { amount: '360', unit: 'min' }, valid_from: '2026-01-01', version: 1 },
    { key: 'late_grace', value: { amount: '15', unit: 'min' }, valid_from: '2026-01-01', version: 1 },
    { key: 'ot_step', value: { amount: '30', unit: 'min' }, valid_from: '2026-01-01', version: 1 },
    { key: 'roster_start', on: 'roster', derive: 'start_at', valid_from: '2026-01-01', version: 1,
      expr: 'date + " " + (shift == "D" ? shift_d_start : shift == "A" ? shift_a_start : shift_n_start)' },
    { key: 'roster_end', on: 'roster', derive: 'end_at', expr: 'addMinutes(start_at, shift_length)', valid_from: '2026-01-01', version: 1 },
    { key: 'roster_win_from', on: 'roster', derive: 'win_from', expr: 'addMinutes(start_at, -window_before)', valid_from: '2026-01-01', version: 1 },
    { key: 'roster_win_to', on: 'roster', derive: 'win_to', expr: 'addMinutes(end_at, window_after)', valid_from: '2026-01-01', version: 1 },
    { key: 'roster_late_after', on: 'roster', derive: 'late_after', expr: 'addMinutes(start_at, late_grace)', valid_from: '2026-01-01', version: 1 },
    { key: 'att_punches', on: 'attendance', derive: 'punches', valid_from: '2026-01-01', version: 1,
      expr: 'count(punch.filter(p, p.emp_code == emp_code && p.at >= roster.win_from && p.at <= roster.win_to))' },
    { key: 'att_in', on: 'attendance', derive: 'in_at', valid_from: '2026-01-01', version: 1,
      expr: 'punches >= 1 ? min(punch.filter(p, p.emp_code == emp_code && p.at >= roster.win_from && p.at <= roster.win_to).map(p, p.at)) : ""' },
    { key: 'att_out', on: 'attendance', derive: 'out_at', valid_from: '2026-01-01', version: 1,
      expr: 'punches >= 2 ? max(punch.filter(p, p.emp_code == emp_code && p.at >= roster.win_from && p.at <= roster.win_to).map(p, p.at)) : ""' },
    { key: 'att_worked', on: 'attendance', derive: 'worked', expr: 'punches >= 2 ? minutesBetween(in_at, out_at) : 0', valid_from: '2026-01-01', version: 1 },
    { key: 'att_late', on: 'attendance', derive: 'late', expr: 'punches >= 1 && in_at > roster.late_after', valid_from: '2026-01-01', version: 1 },
    { key: 'att_overtime', on: 'attendance', derive: 'overtime', expr: 'floorTo(max(worked - shift_length, 0), ot_step)', valid_from: '2026-01-01', version: 1 },
  ],
});

// punches-2026-11-16.csv and roster-2026-11-16.csv of vessel/simulations/S004.
const PUNCHES: [string, string][] = [
  ['E101', '2026-11-16 18:22'], ['E101', '2026-11-17 03:34'], ['E101', '2026-11-17 18:41'], ['E101', '2026-11-18 03:36'],
  ['E101', '2026-11-18 18:20'], ['E101', '2026-11-19 06:05'], ['E101', '2026-11-19 18:25'], ['E101', '2026-11-20 03:31'],
  ['E101', '2026-11-20 18:28'], ['E101', '2026-11-21 03:40'],
  ['E102', '2026-11-16 18:50'], ['E102', '2026-11-17 03:35'], ['E102', '2026-11-17 18:47'], ['E102', '2026-11-18 03:33'],
  ['E102', '2026-11-18 18:52'], ['E102', '2026-11-19 03:38'], ['E102', '2026-11-19 18:30'], ['E102', '2026-11-20 03:32'],
  ['E102', '2026-11-20 18:45'], ['E102', '2026-11-21 03:30'],
  ['E103', '2026-11-16 18:29'], ['E103', '2026-11-17 03:30'], ['E103', '2026-11-17 18:29'], ['E103', '2026-11-20 18:30'],
  ['E103', '2026-11-21 05:10'],
  ['E104', '2026-11-16 08:52'], ['E104', '2026-11-16 18:04'], ['E104', '2026-11-17 08:58'], ['E104', '2026-11-17 18:05'],
  ['E104', '2026-11-18 09:20'], ['E104', '2026-11-18 18:10'], ['E104', '2026-11-19 08:55'], ['E104', '2026-11-19 08:56'],
  ['E104', '2026-11-19 18:02'], ['E104', '2026-11-20 08:59'], ['E104', '2026-11-20 18:00'],
];
const DAYS = ['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20'];
const ROSTER = ['E101', 'E102', 'E103', 'E104'].flatMap((emp) => DAYS.map((date) => ({ emp, date, shift: emp === 'E104' ? 'D' : 'N' })));

function attendance(norms = S004) {
  const rosters = new Map(ROSTER.map((r) => {
    const id = `${r.emp}-${r.date}`;
    const ev = def.evaluateNorms(norms, 'roster', { emp_code: r.emp, date: r.date, shift: r.shift }, { day: r.date });
    return [id, { type: 'roster', id, fields: ev.fields }];
  }));
  const punches = PUNCHES.map(([emp_code, at], i) => ({ id: `p${i}`, fields: { emp_code, at } }));
  const ctx = (day: string) => ({ day, record: (id: string) => rosters.get(id) ?? null, records: (t: string) => (t === 'punch' ? punches : []) });
  return new Map(ROSTER.map((r) => {
    const id = `${r.emp}-${r.date}`;
    return [id, def.evaluateNorms(norms, 'attendance', { roster: id, emp_code: r.emp }, ctx(r.date))];
  }));
}

describe('times and lengths of time (S004)', () => {
  it('works out the window and the line of lateness from the values (C1)', () => {
    const ev = def.evaluateNorms(S004, 'roster', { emp_code: 'E101', date: '2026-11-18', shift: 'N' }, { day: '2026-11-18' });
    expect(ev.fields).toMatchObject({
      start_at: '2026-11-18 18:30', end_at: '2026-11-19 03:30',
      win_from: '2026-11-18 16:30', win_to: '2026-11-19 09:30', late_after: '2026-11-18 18:45',
    });
    const day = def.evaluateNorms(S004, 'roster', { emp_code: 'E104', date: '2026-11-18', shift: 'D' }, { day: '2026-11-18' });
    expect(day.fields).toMatchObject({ win_from: '2026-11-18 07:00', win_to: '2026-11-19 00:00', late_after: '2026-11-18 09:15' });
  });

  it('matches punches, works out the hours worked and the four late arrivals (C2)', () => {
    const att = attendance();
    expect(att.get('E101-2026-11-18')!.fields).toMatchObject({ in_at: '2026-11-18 18:20', out_at: '2026-11-19 06:05', worked: { amount: '705', unit: 'min' } });
    expect(att.get('E101-2026-11-19')!.fields).toMatchObject({ in_at: '2026-11-19 18:25' });
    expect(att.get('E103-2026-11-20')!.fields.worked).toEqual({ amount: '640', unit: 'min' });
    expect(att.get('E104-2026-11-17')!.fields.worked).toEqual({ amount: '547', unit: 'min' });
    expect(att.get('E104-2026-11-19')!.fields).toMatchObject({ punches: '3', in_at: '2026-11-19 08:55', out_at: '2026-11-19 18:02' });
    const late = [...att].filter(([, ev]) => ev.fields.late === true).map(([id]) => id);
    expect(late).toEqual(['E102-2026-11-16', 'E102-2026-11-17', 'E102-2026-11-18', 'E104-2026-11-18']);
  });

  it('changes with the grace, not with a time the FDE wrote (C1)', () => {
    const tighter = {
      ...S004,
      norms: S004.norms.map((n: { key: string }) => (n.key === 'late_grace' ? { ...n, value: { amount: '10', unit: 'min' } } : n)),
    };
    const late = [...attendance(tighter)].filter(([, ev]) => ev.fields.late === true).map(([id]) => id);
    expect(late).toContain('E102-2026-11-20');
  });

  it('cuts the overtime down to 30 minutes and writes it in hours (C5)', () => {
    const att = attendance();
    expect(att.get('E101-2026-11-18')!.fields.overtime).toEqual({ amount: '2.5', unit: 'h' });
    expect(att.get('E103-2026-11-20')!.fields.overtime).toEqual({ amount: '1.5', unit: 'h' });
    expect(att.get('E104-2026-11-17')!.fields.overtime).toEqual({ amount: '0', unit: 'h' });
  });
});

describe('the evaluator on times', () => {
  const one = (expr: string) => {
    const d = def.readDefinition({
      intent: 't',
      types: [{ key: 'x', kind: 'fact', fields: [{ key: 'v', type: 'text' }, { key: 'q', type: 'quantity', units: ['min', 'h', 'day'] }] }],
      norms: [{ key: 'r', on: 'x', derive: 'v', expr: `string(${expr})`, valid_from: '2026-01-01', version: 1 }],
    });
    const out = def.evaluateNorms(d, 'x', {}, { day: '2026-11-30' }).outcomes[0];
    return out.status === 'derived' ? out.value : `! ${out.reason}`;
  };

  it('keeps the way a time is written, seconds and offset included', () => {
    expect(one('addMinutes("2026-11-30 10:00", 1)')).toMatch(/length of time in min or h/);
    const d = def.readDefinition({
      intent: 't',
      types: [{ key: 'x', kind: 'fact', fields: [{ key: 'v', type: 'text' }] }],
      norms: [
        { key: 'hour', value: { amount: '1.5', unit: 'h' }, valid_from: '2026-01-01', version: 1 },
        { key: 'r', on: 'x', derive: 'v', expr: 'addMinutes("2026-11-30T23:30:15+05:30", hour)', valid_from: '2026-01-01', version: 1 },
      ],
    });
    expect(def.evaluateNorms(d, 'x', {}, { day: '2026-11-30' }).fields.v).toBe('2026-12-01T01:00:15+05:30');
  });

  it('counts minutes across offsets and refuses a time without one against a time with one', () => {
    expect(one('minutesBetween("2026-11-30T10:00Z", "2026-11-30T15:30+05:30").amount')).toBe('0');
    expect(one('minutesBetween("2026-11-30 10:00", "2026-11-30 10:00:30").amount')).toBe('0.5');
    expect(one('minutesBetween("2026-11-30 10:00", "2026-11-30T10:00Z")')).toMatch(/offset from UTC/);
    expect(one('minutesBetween("2026-11-30", "2026-11-30 10:00")')).toMatch(/takes times/);
    expect(one('minutesBetween("2026-02-30 10:00", "2026-11-30 10:00")')).toMatch(/takes times/);
    // The ledger keeps more digits of a second than a millisecond; the evaluator reads to the millisecond.
    expect(one('minutesBetween("2026-11-30T10:00:00.123456Z", "2026-11-30T10:01:00.123Z").amount')).toBe('1');
  });

  it('takes a length given in h as the same as the minutes a rule works out', () => {
    const d = def.readDefinition({
      intent: 't',
      types: [{ key: 'x', kind: 'fact', fields: [{ key: 'a', type: 'text' }, { key: 'b', type: 'text' }, { key: 'q', type: 'quantity', units: ['min', 'h'] }] }],
      norms: [{ key: 'r', on: 'x', derive: 'q', expr: 'minutesBetween(a, b)', valid_from: '2026-01-01', version: 1 }],
    });
    const given = { a: '2026-11-30 10:00', b: '2026-11-30 11:30' };
    expect(def.evaluateNorms(d, 'x', { ...given, q: { amount: '1.5', unit: 'h' } }, { day: '2026-11-30' }).outcomes[0].status).toBe('kept');
    expect(def.evaluateNorms(d, 'x', { ...given, q: { amount: '1.4', unit: 'h' } }, { day: '2026-11-30' }).outcomes[0].status).toBe('broken');
  });

  it('floors to a step, below zero too, and keeps other units apart', () => {
    expect(one('floorTo(7.3, 0.5)')).toBe('7');
    expect(one('floorTo(-7.3, 0.5)')).toBe('-7.5');
    expect(one('floorTo(7.3, 0)')).toMatch(/more than zero/);
    expect(one('floorTo(minutesBetween("2026-11-30 10:00", "2026-11-30 12:45"), 30).amount')).toBe('150');
  });

  it('is checked when the definition is saved', () => {
    const errs = (expr: string) => def.definitionErrors(def.readDefinition({
      intent: 't',
      types: [{ key: 'x', kind: 'fact', fields: [{ key: 'at', type: 'text' }, { key: 'v', type: 'text' }] }],
      norms: [{ key: 'r', on: 'x', derive: 'v', expr, valid_from: '2026-01-01', version: 1 }],
    })).map((e: { message: string }) => e.message);
    expect(errs('addMinutes(at, 15)')).toContain('Rule “{rule}” gives “{fn}” a plain number where it takes a length of time in min or h.');
    expect(errs('addMinutes(at, -30)')).toContain('Rule “{rule}” gives “{fn}” a plain number where it takes a length of time in min or h.');
    expect(errs('minutesBetween(at)')).toContain('Rule “{rule}” calls “{fn}” with {count} values; it takes {takes}.');
    expect(errs('string(floorTo(minutesBetween(at, at), 30))')).toEqual([]);
  });
});
