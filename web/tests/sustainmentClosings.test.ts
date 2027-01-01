import { describe, expect, it } from 'vitest';
// Deno dependencies belong to the Edge runtime, not the web compiler graph.
const ledger = await import(new URL('../../supabase/functions/_shared/sustainment/sustainmentLedger.ts', import.meta.url).pathname);
const defs = await import(new URL('../../supabase/functions/_shared/sustainment/sustainmentDefinition.ts', import.meta.url).pathname);

// Closing a period (ELE_GAP-031), on a small attendance cycle shaped like
// S004's: a roster day with no approved leave is a day of loss of pay, the
// cycle runs from the 26th to the 25th, and HR closes it. The cycle, the
// names and the expressions are the company's; the vessel keeps the shape.
const FN = '6f1d2c3b-4a59-4e8f-9b7c-1d2e3f4a5b6c';
const LOP = 'count(roster.filter(r, r.emp_code == code && r.date >= cycle_start && r.date <= cycle_end && !leave.exists(l, l.emp_code == code && l.date == r.date)))';
const raw = {
  intent: '勤怠のサイクルを締める',
  sections: { things: ['従業員'], facts: ['休暇'] },
  types: [
    { key: 'employee', kind: 'party', fields: [{ key: 'code', type: 'text' }] },
    { key: 'roster', kind: 'commitment', fields: [{ key: 'emp_code', type: 'text' }, { key: 'date', type: 'date' }] },
    { key: 'leave', kind: 'fact', fields: [{ key: 'emp_code', type: 'text' }, { key: 'date', type: 'date' }] },
  ],
  norms: [
    { key: 'cycle_start', value: '2026-10-26', valid_from: '2026-10-26', valid_to: '2026-11-25', version: 1 },
    { key: 'cycle_start', value: '2026-11-26', valid_from: '2026-11-26', valid_to: '2026-12-25', version: 2 },
    { key: 'cycle_end', value: '2026-11-25', valid_from: '2026-10-26', valid_to: '2026-11-25', version: 1 },
    { key: 'cycle_end', value: '2026-12-25', valid_from: '2026-11-26', valid_to: '2026-12-25', version: 2 },
  ],
  views: [{
    key: 'pay', type: 'employee',
    columns: { LOP_DAYS: LOP, LOP_REVERSAL_DAYS: 'has(closed.LOP_DAYS) ? closed.LOP_DAYS - closed_now.LOP_DAYS : 0' },
  }],
  closings: [{ key: 'cycle', label: 'サイクルの締め', types: ['roster', 'leave'], role: 'owner', requires: ['confirmed'], views: ['pay'] }],
};
const def = defs.readDefinition(raw);

type Row = Record<string, unknown>;
let seq = 0;
const id = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;
function claim(type: string, fields: Row, occurred: string | null, recorded = '2026-11-01T09:00:00Z'): Row {
  return {
    id: id(), seq, function_id: FN, function_published_at: '2026-11-01T00:00:00Z', action: 'assert', type_key: type, kind: null,
    fields, target_id: null, source: 'ai', intake_key: null, row_key: null, occurred_on: occurred, recorded_at: recorded,
    recorded_by: null, agent: 'Claude', note: null, evidence: null, step: null, final: null,
  };
}
function confirm(target: Row): Row {
  return { ...claim('x', {}, null), action: 'confirm', type_key: null, fields: null, target_id: target.id, step: 1, final: true };
}

function ledgerOfTheCycle() {
  const emp = claim('employee', { code: 'E103' }, null);
  const r1 = claim('roster', { emp_code: 'E103', date: '2026-11-19' }, '2026-11-19');
  const r2 = claim('roster', { emp_code: 'E103', date: '2026-11-27' }, '2026-11-27');
  return { emp, r1, r2, rows: [emp, r1, confirm(r1), r2, confirm(r2)] };
}

describe('closings in the definition', () => {
  it('reads a closing and accepts it', () => {
    expect(def.closings).toEqual([{ key: 'cycle', label: 'サイクルの締め', types: ['roster', 'leave'], role: 'owner', requires: ['confirmed'], views: ['pay'] }]);
    expect(defs.definitionErrors(def)).toEqual([]);
  });

  it('refuses a closing that freezes nothing, names nobody, or asks for what the vessel does not know', () => {
    const bad = defs.readDefinition({ ...raw, closings: [{ key: 'cycle', types: ['punch'], requires: ['signed'], views: ['payroll'] }, { key: 'cycle', types: [] , role: 'admin' }] });
    const messages = defs.definitionErrors(bad).map((g: { message: string }) => g.message);
    expect(messages).toEqual(expect.arrayContaining([
      'Closing “{closing}” freezes “{type}”, which is not a type.',
      'Closing “{closing}” names nobody to close it: give it a role or Workers.',
      'Closing “{closing}” requires “{need}”, which is not confirmed or no_exceptions.',
      'Closing “{closing}” keeps “{view}”, which is not a view.',
      'Two closings are named “{closing}”.',
      'Closing “{closing}” needs the types whose records it freezes.',
      'Closing “{closing}” is for “{role}”, which is not owner or member.',
    ]));
  });
});

describe('closingCheck', () => {
  it('keeps the view as it stands at the end of the period when nothing is left', () => {
    const { emp, rows } = ledgerOfTheCycle();
    const check = ledger.closingCheck(def, rows, [], 'cycle', '2026-10-26', '2026-11-25');
    expect(check.problems).toEqual([]);
    expect(check.outstanding).toEqual([]);
    expect(check.snapshot.pay).toEqual({ day: '2026-11-25', rows: [{ id: emp.id, line: emp.id, kept: { LOP_DAYS: { amount: '1' }, LOP_REVERSAL_DAYS: { amount: '0' } } }] });
    expect(check.ledgerSeq).toBe(Math.max(...rows.map((r) => r.seq as number)));
  });

  it('refuses while a record of the period is not confirmed, and names it; a record of another period does not count', () => {
    const { rows } = ledgerOfTheCycle();
    const pending = claim('leave', { emp_code: 'E103', date: '2026-11-20' }, '2026-11-20');
    const later = claim('leave', { emp_code: 'E103', date: '2026-11-28' }, '2026-11-28');
    const check = ledger.closingCheck(def, [...rows, pending, later], [], 'cycle', '2026-10-26', '2026-11-25');
    expect(check.outstanding).toEqual([{ id: pending.id, type: 'leave', day: '2026-11-20', why: '確定されていない', fields: pending.fields }]);
  });

  it('uses the day a record was recorded when it has no day it occurred', () => {
    const { rows } = ledgerOfTheCycle();
    const pending = claim('leave', { emp_code: 'E103', date: '2026-11-02' }, null, '2026-11-24T23:00:00Z');
    expect(ledger.closingCheck(def, [...rows, pending], [], 'cycle', '2026-10-26', '2026-11-25').outstanding.map((o: Row) => o.id)).toEqual([pending.id]);
  });

  it('finds a record breaking a rule when the closing asks for none', () => {
    const strict = defs.readDefinition({
      ...raw,
      norms: [...raw.norms, { key: 'in_cycle', on: 'roster', expr: 'date >= "2026-11-01"', valid_from: '2026-01-01', version: 1 }],
      closings: [{ key: 'cycle', types: ['roster'], role: 'owner', requires: ['no_exceptions'] }],
    });
    const early = claim('roster', { emp_code: 'E103', date: '2026-10-30' }, '2026-10-30');
    const check = ledger.closingCheck(strict, [...ledgerOfTheCycle().rows, early], [], 'cycle', '2026-10-26', '2026-11-25');
    expect(check.outstanding).toHaveLength(1);
    expect(check.outstanding[0]).toMatchObject({ id: early.id, type: 'roster', day: '2026-10-30' });
    expect(check.outstanding[0].why).toMatch(/^規範に反している：/);
  });

  it('refuses an unknown closing and a period overlapping one already closed', () => {
    const { rows } = ledgerOfTheCycle();
    expect(ledger.closingCheck(def, rows, [], 'month', '2026-10-26', '2026-11-25').problems[0]).toMatch(/締め「month」は定義書にありません。ある締め: cycle/);
    expect(ledger.closingCheck(def, rows, [], 'cycle', '2026-11-25', '2026-10-26').problems).toEqual(['from は to より前の日にしてください']);
    const closed = { closing_key: 'cycle', period_from: '2026-10-26', period_to: '2026-11-25' };
    expect(ledger.closingCheck(def, rows, [closed], 'cycle', '2026-11-20', '2026-12-25', new Date('2027-01-01T00:00:00Z')).problems).toEqual(['2026-10-26〜2026-11-25 がすでに閉じていて、重なります']);
  });
});

describe('a fact learned after the period closed (S004 C7)', () => {
  const { emp, rows } = ledgerOfTheCycle();
  const check = ledger.closingCheck(def, rows, [], 'cycle', '2026-10-26', '2026-11-25');
  const closing = {
    id: 'c1', seq: 1, function_id: FN, closing_key: 'cycle', period_from: '2026-10-26', period_to: '2026-11-25', types: ['roster', 'leave'],
    snapshot: check.snapshot, ledger_seq: check.ledgerSeq, source: 'person', closed_at: '2026-11-26T05:00:00Z', closed_by: null, agent: null, note: null,
  };
  // The leave for 11-19 approved on 11-27: a record of the open cycle.
  const late = claim('leave', { emp_code: 'E103', date: '2026-11-19' }, '2026-11-27', '2026-11-27T10:00:00Z');
  const after = [...rows, late, confirm(late)];

  it('leaves what the closed period kept as it was', () => {
    expect(ledger.closingView(closing).views.pay.rows).toEqual([{ id: emp.id, columns: { LOP_DAYS: '1', LOP_REVERSAL_DAYS: '0' } }]);
    // Counted again now, the closed cycle would say 0.
    const now = ledger.projectionOf(def, after, { view: 'pay', day: '2026-11-25', closings: [closing] });
    expect(now.view.rows[0].columns.LOP_DAYS).toBe('0');
    expect(now.view.closedFrom).toBeUndefined();
  });

  it('reads the difference in the open cycle through closed and closed_now', () => {
    const open = ledger.projectionOf(def, after, { view: 'pay', day: '2026-12-25', closings: [closing] });
    expect(open.view.rows).toEqual([{ id: emp.id, stage: 'claim', columns: { LOP_DAYS: '1', LOP_REVERSAL_DAYS: '1' } }]);
    expect(open.view.closedFrom).toEqual({ closing: 'cycle', from: '2026-10-26', to: '2026-11-25', day: '2026-11-25' });
  });

  it('reads no difference before anything changed, and none for a closing closed after asOf', () => {
    const same = ledger.projectionOf(def, rows, { view: 'pay', day: '2026-12-25', closings: [closing] });
    expect(same.view.rows[0].columns.LOP_REVERSAL_DAYS).toBe('0');
    const before = ledger.projectionOf(def, after, { view: 'pay', day: '2026-12-25', asOf: '2026-11-25', closings: [closing] });
    expect(before.view.closedFrom).toBeUndefined();
  });

  it('keeps the difference when the open cycle is closed in turn, and reads it from the cycle after', () => {
    const NOW = new Date('2026-12-27T00:00:00Z');
    const second = ledger.closingCheck(def, after, [closing], 'cycle', '2026-11-26', '2026-12-25', NOW);
    expect(second.problems).toEqual([]);
    expect(second.snapshot.pay.rows).toEqual([{ id: emp.id, line: emp.id, kept: { LOP_DAYS: { amount: '1' }, LOP_REVERSAL_DAYS: { amount: '1' } } }]);
    const closing2 = { ...closing, id: 'c2', seq: 2, period_from: '2026-11-26', period_to: '2026-12-25', snapshot: second.snapshot, closed_at: '2026-12-26T05:00:00Z' };
    // Nothing changed since: the cycle after reads no difference from the second, whose reversal counts the same again.
    const third = ledger.projectionOf(def, after, { view: 'pay', day: '2027-01-25', closings: [closing, closing2] });
    expect(third.view.closedFrom).toMatchObject({ from: '2026-11-26', to: '2026-12-25' });
    expect(third.view.rows[0].columns.LOP_REVERSAL_DAYS).toBe('0');
  });

  it('refuses to close a period that is not over, its last day included', () => {
    const refused = (now: string) => ledger.closingCheck(def, after, [closing], 'cycle', '2026-11-26', '2026-12-25', new Date(now)).problems;
    expect(refused('2026-12-20T00:00:00Z')[0]).toMatch(/^2026-12-25 はまだ終わっていません/);
    expect(refused('2026-12-25T23:59:59Z')[0]).toMatch(/^2026-12-25 はまだ終わっていません/);
    expect(refused('2026-12-26T00:00:00Z')).toEqual([]);
  });

  it('still reads what the closing kept for a record corrected after it', () => {
    // The employee's record corrected after the closing: reversed, and claimed again restating it.
    const reversal: Row = { ...claim('x', {}, null, '2026-11-28T09:00:00Z'), action: 'reverse', type_key: null, fields: null, target_id: emp.id };
    const corrected: Row = { ...claim('employee', { code: 'E103' }, null, '2026-11-28T09:00:00Z'), target_id: emp.id };
    const open = ledger.projectionOf(def, [...after, reversal, corrected], { view: 'pay', day: '2026-12-25', closings: [closing] });
    expect(open.view.rows).toEqual([{ id: corrected.id, stage: 'claim', columns: { LOP_DAYS: '1', LOP_REVERSAL_DAYS: '1' } }]);
  });

  it('says in the tools’ words why the ledger refused a record of a closed period', () => {
    const said = ledger.ledgerRefusal('The period 2026-10-26 to 2026-11-25 of closing "cycle" is closed; the record falls on 2026-11-19.', '23514');
    expect(said).toMatch(/^2026-10-26〜2026-11-25（締め「cycle」）は閉じています。起きた日が 2026-11-19 の記録は/);
  });
});

describe('closeSustainmentPeriod', () => {
  function fakeDb(definition: unknown, records: Row[]) {
    const calls: { name: string; args: Row }[] = [];
    const from = (table: string) => {
      const filters: [string, unknown][] = [];
      let range: [number, number] | null = null;
      const rows = () => {
        const src: Row[] = table === 'sustainment_functions' ? [{ id: FN, status: 'published', definition, activity_space_id: 'space' }]
          : table === 'sustainment_records' ? records : [];
        const hit = src.filter((r) => filters.every(([k, v]) => r[k] === v));
        return range ? hit.slice(range[0], range[1] + 1) : hit;
      };
      const q = {
        select: () => q,
        eq: (k: string, v: unknown) => { filters.push([k, v]); return q; },
        order: () => q,
        range: (a: number, b: number) => { range = [a, b]; return q; },
        maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
        then: (resolve: (v: unknown) => void) => resolve({ data: rows(), error: null }),
      };
      return q;
    };
    const rpc = async (name: string, args: Row) => { calls.push({ name, args }); return { data: 'closing-id', error: null }; };
    return { db: { from, rpc }, calls };
  }
  const actor = { agent: 'Agent', userId: 'u1' };

  it('refuses the Agent when the closing is a person’s, and says what is left', async () => {
    const { rows } = ledgerOfTheCycle();
    const pending = claim('leave', { emp_code: 'E103', date: '2026-11-20' }, '2026-11-20');
    const { db, calls } = fakeDb(raw, [...rows, pending]);
    const done = await ledger.runLedgerTool(db, 'closeSustainmentPeriod', { functionId: FN, closing: 'cycle', from: '2026-10-26', to: '2026-11-25' }, actor);
    expect(done.ok).toBe(false);
    expect(done.error).toMatch(/締め「サイクルの締め」は、定義書で人が閉じることになっています。AI は閉じられません。閉じられる人：Space の owner/);
    expect(done.error).toContain(`- leave ${pending.id}（2026-11-20）：確定されていない`);
    expect(calls).toEqual([]);
  });

  it('closes through the kernel when the closing lets the Agent and nothing is left', async () => {
    const { rows, emp } = ledgerOfTheCycle();
    const { db, calls } = fakeDb({ ...raw, closings: [{ ...raw.closings[0], ai: true }] }, rows);
    const done = await ledger.runLedgerTool(db, 'closeSustainmentPeriod', { functionId: FN, closing: 'cycle', from: '2026-10-26', to: '2026-11-25', note: '人事の締め' }, actor);
    expect(done).toMatchObject({ ok: true, data: { id: 'closing-id', closing: 'cycle', views: { pay: { day: '2026-11-25', rows: [{ id: emp.id, columns: { LOP_DAYS: '1' } }] } } } });
    expect(calls).toHaveLength(1);
    expect(calls[0].name).toBe('close_sustainment_period');
    expect(calls[0].args).toMatchObject({ p_function_id: FN, p_closing: 'cycle', p_from: '2026-10-26', p_to: '2026-11-25', p_source: 'ai', p_agent: 'Agent', p_note: '人事の締め', p_after_seq: Math.max(...rows.map((r) => r.seq as number)), p_known_closings: 0 });
  });
});
