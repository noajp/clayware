import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { definitionErrors, gapText, readDefinition } from '@/Function/sustainment/definition';
import { claimViews, type LedgerRow } from '@/Function/sustainment/ledger';
import { refusalKey } from '@/ActivitySpace/sustainment/FunctionRecords';
import { SUSTAINMENT_TRANSLATIONS } from '@/Function/i18n/sustainmentMessages';
import { splitInbox } from '@/Function/shared/inboxModel';
import { NOTIFICATION_KINDS } from '@/Function/shared/notificationKinds';

// The confirming flow (ELE_GAP-014): a definition's approvals say who
// confirms a type's claims, in which steps; the ledger holds it and asks
// each step's people in the Inbox (supabase/migrations/…_sustainment_approvals.sql).
const ledger = await import(new URL('../../supabase/functions/_shared/sustainment/sustainmentLedger.ts', import.meta.url).pathname);
const tools = await import(new URL('../../supabase/functions/_shared/sustainment/sustainmentTools.ts', import.meta.url).pathname);

const MANAGER = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
const HR = '1b2c3d4e-5f6a-4b7c-9d8e-0f1a2b3c4d5e';

// S004: overtime is confirmed by the manager, then by HR.
const RAW = {
  intent: '残業の申請を上長と人事が確定する',
  types: [
    { key: 'overtime', label: '残業申請', kind: 'fact', fields: [{ key: 'hours', type: 'number' }, { key: 'day', type: 'date' }] },
    { key: 'resident', label: '住民票', kind: 'document', fields: [{ key: 'name', type: 'text' }] },
  ],
  approvals: [
    { key: 'overtime_flow', type: 'overtime', steps: [{ label: '上長', workers: [MANAGER] }, { label: '人事', workers: [HR], ai: false }] },
    { key: 'resident_check', type: 'resident', steps: [{ role: 'owner', ai: true }] },
  ],
};

const messages = (raw: unknown) => definitionErrors(readDefinition(raw)).map((g) => g.message);

describe('approvals in the definition', () => {
  it('reads approvals as values, and only a plain true lets the Agent confirm', () => {
    const def = readDefinition({ ...RAW, approvals: [...RAW.approvals, { key: 'x', type: 'overtime', steps: [{ role: 'member', ai: 'yes' }, 'junk'] }] });
    expect(def.approvals[0]).toEqual({ key: 'overtime_flow', type: 'overtime', steps: [{ label: '上長', workers: [MANAGER] }, { label: '人事', workers: [HR] }] });
    expect(def.approvals[1].steps).toEqual([{ role: 'owner', ai: true }]);
    expect(def.approvals[2].steps).toEqual([{ role: 'member' }, {}]);
    expect(readDefinition({}).approvals).toEqual([]);
    const upper = readDefinition({ approvals: [{ key: 'u', type: 't', steps: [{ workers: [HR.toUpperCase()] }] }] });
    expect(upper.approvals[0].steps[0].workers).toEqual([HR]);
  });

  it('passes a two-step approval and a one-step one the Agent may confirm', () => {
    expect(messages(RAW)).toEqual([]);
  });

  it('reports what keeps an approval from being read, in words the page translates', () => {
    const all = messages({
      ...RAW,
      approvals: [
        ...RAW.approvals,
        { key: 'overtime_flow', type: 'overtime', steps: [{ role: 'boss' }, {}, { workers: ['bob'] }] },
        { key: '1bad', type: 'nothing', steps: [] },
        { key: 'long', type: 'resident', steps: Array.from({ length: 9 }, () => ({ role: 'member' })) },
        { key: 'alone', type: 'resident', steps: [{ workers: [HR] }, { workers: [HR] }] },
      ],
    });
    expect(all).toContain('Steps {a} and {b} of approval “{approval}” leave it to the same one person, who confirms only one step.');
    expect(all).toEqual(expect.arrayContaining([
      'Two approvals are named “{approval}”.',
      'Two approvals confirm type “{type}”; give it one, with its steps in order.',
      'Step {step} of approval “{approval}” is for “{role}”, which is not owner or member.',
      'Step {step} of approval “{approval}” names nobody to confirm it: give it a role or Workers.',
      'Step {step} of approval “{approval}” names “{worker}”, which is not a Worker id.',
      'The name of approval “{approval}” must use letters, digits and _, starting with a letter.',
      'Approval “{approval}” confirms “{type}”, which is not a type.',
      'Approval “{approval}” needs at least one step.',
      'Approval “{approval}” has more than {max} steps.',
    ]));
    for (const m of all) expect(SUSTAINMENT_TRANSLATIONS.ja[m], m).toBeDefined();
    const gap = definitionErrors(readDefinition({ ...RAW, approvals: [{ key: 'a', type: 'overtime', steps: [{ role: 'boss' }] }] }))[0];
    expect(gapText(gap)).toBe('Step 1 of approval “a” is for “boss”, which is not owner or member.');
  });

  it('takes approvals through the definition tools, refusing steps that are not objects', () => {
    const next = tools.applyDefinitionInput(readDefinition(RAW), { approvals: [{ key: 'a', type: 'resident', steps: [{ role: 'member' }] }] });
    expect(next.approvals).toEqual([{ key: 'a', type: 'resident', steps: [{ role: 'member' }] }]);
    expect(next.types).toHaveLength(2);
    expect(() => tools.applyDefinitionInput(readDefinition({}), { approvals: [{ key: 'a', type: 't', steps: 'manager' }] })).toThrow(/steps/);
    expect(() => tools.applyDefinitionInput(readDefinition({}), { approvals: [{ key: 'a', type: 't', steps: [{ workers: 'x' }] }] })).toThrow(/workers/);
    expect(() => tools.applyDefinitionInput(readDefinition({}), { approvals: [{ key: 'a', type: 't', steps: [{ ai: 'yes' }] }] })).toThrow(/ai/);
    const [fn] = tools.initialFunctions([{ name: '勤怠', definition: RAW }]);
    expect((fn.definition as { approvals: unknown[] }).approvals).toHaveLength(2);
  });
});

let seq = 0;
const row = (over: Partial<LedgerRow>): LedgerRow => ({
  id: `r${++seq}`, seq, function_id: 'f', function_published_at: '2026-11-29T00:00:00Z', action: 'assert',
  type_key: 'overtime', kind: 'fact', fields: { hours: '2' }, target_id: null, source: 'person',
  intake_key: null, row_key: null, occurred_on: null, recorded_at: `2026-11-29T00:00:${String(seq).padStart(2, '0')}Z`,
  recorded_by: 'u', agent: null, note: null, ...over,
});
const confirmOf = (target: LedgerRow, over: Partial<LedgerRow>) =>
  row({ action: 'confirm', target_id: target.id, type_key: null, kind: null, fields: null, ...over });

describe('a claim confirmed in steps', () => {
  seq = 0;
  const halfway = row({});
  const done = row({});
  const before = row({});
  const rows = [
    halfway, done, before,
    confirmOf(halfway, { step: 1, final: false, recorded_by: 'manager' }),
    confirmOf(done, { step: 1, final: false, recorded_by: 'manager' }),
    confirmOf(done, { step: 2, final: true, recorded_by: 'hr' }),
    // A confirmation from before approvals carries neither: it was the last.
    confirmOf(before, {}),
  ];
  const byId = new Map(claimViews(rows).map((v) => [v.id, v]));

  it('waits to be confirmed until its last step is', () => {
    expect(byId.get(halfway.id)).toMatchObject({ stage: 'claim', confirmed: null });
    expect(byId.get(halfway.id)?.steps.map((s) => [s.step, s.by])).toEqual([[1, 'manager']]);
    expect(byId.get(done.id)).toMatchObject({ stage: 'confirmed', confirmed: { by: 'hr' } });
    expect(byId.get(done.id)?.steps.map((s) => s.step)).toEqual([1, 2]);
    expect(byId.get(before.id)).toMatchObject({ stage: 'confirmed' });
    expect(byId.get(before.id)?.steps.map((s) => s.step)).toEqual([1]);
  });

  it('reads the same for the tools as on the screen', () => {
    expect(claimViews(rows)).toEqual(ledger.claimViews(rows));
  });
});

describe('the ledger’s refusals', () => {
  const notNamed = { code: '42501', message: 'You are not one of the people who confirm step 2 of approval "overtime_flow".' };
  const notAi = { code: '42501', message: 'Step 1 of approval "overtime_flow" is confirmed by a person, not an AI.' };

  it('tell a person the step does not name them, on the screen and through the tools', () => {
    const key = refusalKey(notNamed);
    expect(key).toBe('The definition’s approval does not name you for this step, so you cannot confirm it.');
    expect(SUSTAINMENT_TRANSLATIONS.ja[key]).toBeDefined();
    expect(ledger.ledgerRefusal(notNamed.message, notNamed.code)).toMatch(/確定できる人ではありません/);
    expect(ledger.ledgerRefusal(notAi.message, notAi.code)).toMatch(/AI は確定できません/);
    const twice = { code: '42501', message: 'You confirmed an earlier step of this claim; step 2 of approval "overtime_flow" is someone else\'s.' };
    expect(refusalKey(twice)).toBe('You confirmed an earlier step of this record; the next step is someone else’s.');
    expect(SUSTAINMENT_TRANSLATIONS.ja[refusalKey(twice)]).toBeDefined();
    expect(ledger.ledgerRefusal(twice.message, twice.code)).toMatch(/次の段階を確定できません/);
  });
});

describe('the Inbox', () => {
  it('puts a claim waiting on the person among what waits, until the ledger marks it read', () => {
    const n = [
      { id: 'a', kind: 'sustainment_review', is_read: false },
      { id: 'b', kind: 'sustainment_review', is_read: true },
    ];
    const { waiting, rest } = splitInbox(n, new Set());
    expect(waiting.map((x) => x.id)).toEqual(['a']);
    expect(rest.map((x) => x.id)).toEqual(['b']);
  });

  it('lets the database store every kind the app knows', () => {
    // The constraint as the latest migration that redefines it leaves it.
    const dir = new URL('../../supabase/migrations/', import.meta.url);
    const latest = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()
      .filter((f) => readFileSync(new URL(f, dir), 'utf8').includes('add constraint notifications_kind_check')).pop()!;
    const sql = readFileSync(new URL(latest, dir), 'utf8');
    const constraint = sql.slice(sql.indexOf('add constraint notifications_kind_check'), sql.indexOf(']::text[]'));
    const stored = [...constraint.matchAll(/''([a-z_]+)''/g)].map((m) => m[1]);
    expect([...stored].sort()).toEqual([...NOTIFICATION_KINDS].sort());
  });
});
