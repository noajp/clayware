import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { approvalAssignee, assigneePath, definitionErrors, readDefinition } from '@/Function/sustainment/definition';
import { claimViews as webClaimViews } from '@/Function/sustainment/ledger';
import { SUSTAINMENT_TRANSLATIONS } from '@/Function/i18n/sustainmentMessages';

// Who confirms a step, read from the claim, and hand-overs for a while
// (ELE_GAP-033): a step's assignee follows the claim's references to a
// worker field, and a delegation lets someone confirm in the place of one
// the step names (supabase/migrations/…_sustainment_step_assignees.sql).
const ledger = await import(new URL('../../supabase/functions/_shared/sustainmentLedger.ts', import.meta.url).pathname);

const T01 = '11111111-0000-4000-8000-000000000001';
const T02 = '11111111-0000-4000-8000-000000000002';
const M01 = '11111111-0000-4000-8000-000000000003';

// S004: overtime is the employee's TL's to confirm, and above 2 hours the
// manager's after; a TL away hands their steps to another for some days.
const RAW = {
  intent: '残業の申請をその人の TL が認める',
  types: [
    { key: 'employee', kind: 'party', fields: [{ key: 'code', type: 'text' }, { key: 'tl', type: 'worker' }, { key: 'manager', type: 'worker' }] },
    { key: 'ot_request', kind: 'document', fields: [{ key: 'emp', type: 'ref', ref: 'employee' }, { key: 'hours', type: 'number' }] },
    { key: 'delegation', kind: 'document', fields: [
      { key: 'from_tl', type: 'worker' }, { key: 'to_tl', type: 'worker' }, { key: 'valid_from', type: 'date' }, { key: 'valid_to', type: 'date' },
    ] },
  ],
  approvals: [
    { key: 'ot', type: 'ot_request', steps: [{ label: 'TL', assignee: 'emp.tl' }, { label: '責任者', assignee: 'emp.manager', when: 'hours > 2' }] },
    { key: 'cover', type: 'delegation', steps: [{ assignee: 'from_tl' }] },
    { key: 'people', type: 'employee', steps: [{ label: '人事', role: 'owner' }] },
  ],
  delegations: [{ key: 'tl_cover', label: 'TL の不在', type: 'delegation', from: 'from_tl', to: 'to_tl', valid_from: 'valid_from', valid_to: 'valid_to', timezone: 'Asia/Kolkata' }],
};
const def = readDefinition(RAW);

let seq = 0;
const row = (over: Record<string, unknown>) => ({
  id: `r${++seq}`, seq, function_id: 'f', function_published_at: '', action: 'assert', type_key: null, kind: null, fields: null,
  target_id: null, source: 'person', intake_key: null, row_key: null, occurred_on: null, recorded_at: '', recorded_by: null,
  agent: null, note: null, ...over,
});

describe('a step’s assignee and the definition’s delegations', () => {
  it('reads them, and passes a path ending at a worker field and a delegation over worker and date fields', () => {
    expect(def.approvals[0].steps[0]).toEqual({ label: 'TL', assignee: 'emp.tl' });
    expect(def.delegations).toEqual([{ ...RAW.delegations[0] }]);
    expect(readDefinition({}).delegations).toEqual([]);
    expect(definitionErrors(def)).toEqual([]);
    expect(assigneePath(def, 'ot_request', 'emp.tl')).toEqual({ ok: true, refs: ['emp'], field: 'tl' });
  });

  it('reports a path that does not end at a worker field, and delegations that cannot be read', () => {
    const bad = readDefinition({
      ...RAW,
      approvals: [
        { key: 'ot', type: 'ot_request', steps: [{ assignee: 'emp.code' }, { assignee: 'hours.tl' }, { assignee: 'emp..tl' }, { assignee: 'emp' }] },
      ],
      delegations: [
        { key: 'a', type: 'delegation', from: 'from_tl', to: 'from_tl', valid_from: 'from_tl', valid_to: 'valid_to', timezone: 'not a zone' },
        { key: 'a', type: 'nothing', from: 'x', to: 'y', valid_from: 'z', valid_to: 'w' },
      ],
    });
    const messages = definitionErrors(bad).map((g) => g.message);
    expect(messages).toEqual(expect.arrayContaining([
      'Step {step} of approval “{approval}” asks “{assignee}”: “{field}” is not a worker field of {type}.',
      'Step {step} of approval “{approval}” asks “{assignee}”: “{field}” is not a reference of {type}.',
      'Step {step} of approval “{approval}” asks “{assignee}”: it must be fields joined by “.”, at most {max} references then a worker field (employee.team_lead).',
      'Delegation “{delegation}” hands over from and to the same field.',
      'Delegation “{delegation}” takes “{side}” from “{field}”, which is not a date field of {type}.',
      'Delegation “{delegation}” has a time zone “{zone}” that is not an IANA name.',
      'Two delegations are named “{delegation}”.',
      'Delegation “{delegation}” reads “{type}”, which is not a type.',
      'Delegation “{delegation}” reads hand-overs of “{type}”, which has no approval; say who confirms them (the one handing over: assignee “{from}”).',
    ]));
    // Whoever may confirm an employee's record names the TL, so it needs an approval of its own.
    const noPeople = definitionErrors(readDefinition({ ...RAW, approvals: [RAW.approvals[0], RAW.approvals[1]] })).map((g) => g.message);
    expect(noPeople).toEqual(['Step {step} of approval “{approval}” asks “{assignee}” through records of “{type}”, which has no approval; say who confirms them.',
      'Step {step} of approval “{approval}” asks “{assignee}” through records of “{type}”, which has no approval; say who confirms them.']);
    for (const m of noPeople) expect(SUSTAINMENT_TRANSLATIONS.ja[m], m).toBeDefined();
    expect(definitionErrors(readDefinition({ ...RAW, approvals: [RAW.approvals[0], RAW.approvals[2]] })).map((g) => g.message))
      .toContain('Delegation “{delegation}” reads hand-overs of “{type}”, which has no approval; say who confirms them (the one handing over: assignee “{from}”).');
    expect(definitionErrors(readDefinition({ ...RAW, types: [...RAW.types, { key: 'x', kind: 'fact', fields: [{ key: 'w', type: 'worker' }] }] }))).toEqual([]);
    for (const m of messages) expect(SUSTAINMENT_TRANSLATIONS.ja[m], m).toBeDefined();
  });

  it('a step may name its people by assignee alone', () => {
    const messages = definitionErrors(def).map((g) => g.message);
    expect(messages).not.toContain('Step {step} of approval “{approval}” names nobody to confirm it: give it a role, Workers or an assignee.');
  });

  it('follows each reference to the record now standing in its line, as the kernel does', () => {
    seq = 0;
    const rows = [
      row({ id: 'e104', type_key: 'employee', fields: { code: 'E104', tl: T01, manager: M01 } }),
      row({ id: 'q2', type_key: 'ot_request', fields: { emp: 'e104', hours: '1' } }),
    ];
    const lookup = ledger.ledgerLookup(rows);
    expect(approvalAssignee(def, 'ot_request', 'emp.tl', { emp: 'e104' }, lookup)).toBe(T01);
    expect(approvalAssignee(def, 'ot_request', 'emp.manager', { emp: 'e104' }, lookup)).toBe(M01);
    // E104 moves to T02's team: a correction (reverse, then a restatement).
    rows.push(row({ id: 'x1', action: 'reverse', target_id: 'e104' }));
    rows.push(row({ id: 'e104b', type_key: 'employee', target_id: 'e104', fields: { code: 'E104', tl: T02, manager: M01 } }));
    expect(approvalAssignee(def, 'ot_request', 'emp.tl', { emp: 'e104' }, ledger.ledgerLookup(rows))).toBe(T02);
    // Nobody: an empty reference, a record of another type, a field with no Worker.
    expect(approvalAssignee(def, 'ot_request', 'emp.tl', {}, lookup)).toBeNull();
    expect(approvalAssignee(def, 'ot_request', 'emp.tl', { emp: 'q2' }, lookup)).toBeNull();
    expect(approvalAssignee(def, 'delegation', 'from_tl', { from_tl: 'T01' }, lookup)).toBeNull();
  });

  it('names nobody through a record that is not confirmed, as the kernel reads it', () => {
    seq = 0;
    const rows = [
      row({ id: 'e104', type_key: 'employee', fields: { code: 'E104', tl: T01, manager: M01 } }),
      row({ id: 'c0', action: 'confirm', target_id: 'e104', step: 1, final: true }),
    ];
    expect(approvalAssignee(def, 'ot_request', 'emp.tl', { emp: 'e104' }, ledger.confirmedLookup(rows))).toBe(T01);
    // Someone restates E104 with themselves as TL, and does not get it confirmed.
    rows.push(row({ id: 'e104b', type_key: 'employee', target_id: 'e104', fields: { code: 'E104', tl: T02, manager: M01 } }));
    expect(approvalAssignee(def, 'ot_request', 'emp.tl', { emp: 'e104' }, ledger.ledgerLookup(rows))).toBe(T02);
    expect(approvalAssignee(def, 'ot_request', 'emp.tl', { emp: 'e104' }, ledger.confirmedLookup(rows))).toBeNull();
  });

  it('says who may confirm the next step, and the hand-overs from them with their days', () => {
    seq = 0;
    const rows = [
      row({ id: 'e104', type_key: 'employee', fields: { code: 'E104', tl: T01, manager: M01 } }),
      row({ id: 'c0', action: 'confirm', target_id: 'e104', step: 1, final: true }),
      row({ id: 'q3', type_key: 'ot_request', fields: { emp: 'e104', hours: '2.5' }, route: [1, 2] }),
      row({ id: 'd1', type_key: 'delegation', fields: { from_tl: T01, to_tl: T02, valid_from: '2026-11-19', valid_to: '2026-11-20' } }),
      row({ id: 'c1', action: 'confirm', target_id: 'd1', step: 1, final: true }),
      // Not confirmed: it does not count.
      row({ id: 'd2', type_key: 'delegation', fields: { from_tl: T01, to_tl: T02, valid_from: '2026-11-01', valid_to: '2026-12-31' } }),
    ];
    // 2026-11-20 20:00 UTC is already 11-21 in India.
    const late = ledger.stepPeopleText(def, rows, 'q3', new Date('2026-11-20T20:00:00Z'));
    expect(late).toContain(`段階 1（TL）を確定できるのは：この主張の emp.tl が指す Worker ${T01}（主張を書いた本人なら除く）`);
    expect(late).toContain(`委任「TL の不在」（記録 d1）：Worker ${T02} が Worker ${T01} の代わりに 2026-11-19〜2026-11-20 に確定できる。今日（2026-11-21、Asia/Kolkata）は期間の外`);
    expect(late).not.toContain('d2');
    expect(ledger.stepPeopleText(def, rows, 'q3', new Date('2026-11-19T12:00:00Z'))).toContain('今日（2026-11-19、Asia/Kolkata）は期間の中');
    // After T02 confirmed the TL step in T01's place, the manager's step is next.
    rows.push(row({ id: 'c2', action: 'confirm', target_id: 'q3', step: 1, final: false, on_behalf_of: 'u-t01', delegation_id: 'd1' }));
    expect(ledger.stepPeopleText(def, rows, 'q3')).toContain(`段階 2（責任者）を確定できるのは：この主張の emp.manager が指す Worker ${M01}`);
    // The confirmation keeps whom it was made for, read the same by the screen and the tools.
    const q3 = ledger.claimViews(rows).find((v: { id: string }) => v.id === 'q3');
    expect(q3.steps[0]).toMatchObject({ step: 1, onBehalfOf: 'u-t01', delegation: 'd1' });
    expect(webClaimViews(rows as never)).toEqual(ledger.claimViews(rows));
  });

  it('reads a worker field from a source and from a call as a Worker id', () => {
    const tl = def.types[0].fields[1];
    expect(ledger.readCell(tl, T01.toUpperCase(), {})).toEqual({ ok: true, value: T01 });
    expect(ledger.readCell(tl, 'T01', {}).ok).toBe(false);
    expect(ledger.recordFields(def.types[0], { tl: T02 })).toEqual({ tl: T02 });
    expect(() => ledger.recordFields(def.types[0], { tl: 'T02' })).toThrow(/Worker の id/);
  });

  it('the kernel sets whom a confirmation was made for, and reads the assignee and hand-overs itself', () => {
    const sql = readFileSync(new URL('../../supabase/migrations/20270211090000_sustainment_step_assignees.sql', import.meta.url), 'utf8');
    expect(sql).toContain('new.on_behalf_of := null;');
    // The claimant never checks their own claim through its assignee, and
    // only confirmed records name anyone.
    expect(sql).toContain('a.user_id is distinct from p_claimant');
    expect(sql).toContain('if new.recorded_by is not distinct from v_target_by then');
    expect(sql).toContain('where h.user_id is distinct from v_claim_by');
    expect(sql).toMatch(/r\.type_key = v_field->>'ref'\s+and exists \(select 1 from public\.sustainment_records c/);
    expect(sql).toContain('alcon_internal.sustainment_claim_step_people(');
    expect(sql).toContain('alcon_internal.sustainment_hand_overs(');
    expect(sql).toMatch(/to_regclass\('public\.sustainment_records'\) is null/);
  });
});
