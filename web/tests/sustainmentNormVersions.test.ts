import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { definitionErrors, normOn, readDefinition, withNormVersion } from '@/Function/sustainment/definition';
import { SUSTAINMENT_TRANSLATIONS } from '@/Function/i18n/sustainmentMessages';
import { NOTIFICATION_KIND_META } from '@/Function/shared/notificationKinds';

// A rule's new version, proposed and approved (ELE_GAP-048,
// supabase/migrations/…_sustainment_norm_proposals.sql): the definition
// names who approves a rule's versions (norm_approvals); a version waits
// outside the definition until its last step, and then comes in after the
// version before it, with who proposed and approved it.
// Deno dependencies belong to the Edge runtime, not the web compiler graph.
const versions = await import(new URL('../../supabase/functions/_shared/sustainmentNormVersions.ts', import.meta.url).pathname);
const tools = await import(new URL('../../supabase/functions/_shared/sustainment/sustainmentTools.ts', import.meta.url).pathname);
const external = await import(new URL('../../supabase/functions/_shared/externalTools.ts', import.meta.url).pathname);
const catalog = await import(new URL('../../supabase/functions/_shared/catalog.ts', import.meta.url).pathname);
const api = await import(new URL('../../supabase/functions/clayware-api/routes.ts', import.meta.url).pathname);

type Row = Record<string, unknown>;

const FN = '6f1d2c3b-4a59-4e8f-9b7c-1d2e3f4a5b6c';
const DIRECTOR = '2c3d4e5f-6a7b-4c8d-9e0f-1a2b3c4d5e6f';
const DIRECTOR_2 = '3d4e5f6a-7b8c-4d9e-8f0a-2b3c4d5e6f7a';
const IDEC_USER = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const DIRECTOR_USER = '1b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e';
const PROPOSAL = 'aa11bb22-cc33-4d44-8e55-ff6677889900';

// S008 (a care home in France): the night's AS staffing is 2 in 2026; the
// IDEC puts forward 3 from 2027-01-01, and the director approves it. The
// numbers and who approves are the company's; the vessel keeps the shape.
const RAW = {
  intent: '夜勤の人員の基準を守る',
  sections: { things: ['持ち場'] },
  types: [{ key: 'shift', kind: 'commitment', fields: [{ key: 'date', type: 'date' }, { key: 'as_count', type: 'number' }] }],
  norms: [
    { key: 'as_nuit', label: 'Nuit の AS', value: { amount: '2' }, valid_from: '2026-01-01', version: 1 },
    { key: 'as_enough', on: 'shift', expr: 'as_count >= as_nuit', version: 1 },
  ],
  norm_approvals: [{ key: 'staffing_change', label: '人員の基準の改定', norm: 'as_nuit', steps: [{ label: '施設長', workers: [DIRECTOR, DIRECTOR_2], not_by: ['claimant'] }] }],
};

const messages = (raw: unknown) => definitionErrors(readDefinition(raw)).map((g) => g.message);

describe('the definition’s rule approvals', () => {
  it('reads norm_approvals with an approval’s steps, and passes the check', () => {
    const def = readDefinition(RAW);
    expect(def.norm_approvals).toEqual([{ key: 'staffing_change', label: '人員の基準の改定', norm: 'as_nuit', steps: [{ label: '施設長', workers: [DIRECTOR, DIRECTOR_2], not_by: ['claimant'] }] }]);
    expect(messages(RAW)).toEqual([]);
    expect(readDefinition({}).norm_approvals).toEqual([]);
  });

  it('keeps a version’s proposal only when it is an id', () => {
    const def = readDefinition({ norms: [{ key: 'a', value: true, proposal: PROPOSAL.toUpperCase() }, { key: 'b', value: true, proposal: 'x' }] });
    expect(def.norms[0].proposal).toBe(PROPOSAL);
    expect(def.norms[1]).not.toHaveProperty('proposal');
  });

  it('reports what keeps one from being followed, in words every language the page speaks has', () => {
    const bad = (norm_approvals: unknown) => messages({ ...RAW, norm_approvals });
    const cases: [unknown, string][] = [
      [[{ key: '1x', norm: 'as_nuit', steps: [{ role: 'owner' }] }], 'The name of rule approval “{approval}” must use letters, digits and _, starting with a letter.'],
      [[{ key: 'a', norm: 'as_nuit', steps: [{ role: 'owner' }] }, { key: 'a', norm: 'as_enough', steps: [{ role: 'owner' }] }], 'Two rule approvals are named “{approval}”.'],
      [[{ key: 'a', norm: 'nope', steps: [{ role: 'owner' }] }], 'Rule approval “{approval}” approves versions of “{rule}”, which is not a rule.'],
      [[{ key: 'a', norm: 'as_nuit', steps: [{ role: 'owner' }] }, { key: 'b', norm: 'as_nuit', steps: [{ role: 'owner' }] }], 'Two rule approvals approve versions of rule “{rule}”; give it one, with its steps in order.'],
      [[{ key: 'a', norm: 'as_nuit', steps: [] }], 'Rule approval “{approval}” needs at least one step.'],
      [[{ key: 'a', norm: 'as_nuit', steps: Array.from({ length: 9 }, () => ({ role: 'member' })) }], 'Rule approval “{approval}” has more than {max} steps.'],
      [[{ key: 'a', norm: 'as_nuit', steps: [{ workers: [DIRECTOR] }, { workers: [DIRECTOR] }] }], 'Steps {a} and {b} of rule approval “{approval}” leave it to the same one person, who approves only one step.'],
      [[{ key: 'a', norm: 'as_nuit', steps: [{ role: 'admin' }] }], 'Step {step} of rule approval “{approval}” is for “{role}”, which is not owner or member.'],
      [[{ key: 'a', norm: 'as_nuit', steps: [{ label: 'x' }] }], 'Step {step} of rule approval “{approval}” names nobody to approve it: give it a role or Workers.'],
      [[{ key: 'a', norm: 'as_nuit', steps: [{ workers: ['someone'] }] }], 'Step {step} of rule approval “{approval}” names “{worker}”, which is not a Worker id.'],
      [[{ key: 'a', norm: 'as_nuit', steps: [{ role: 'owner', not_by: ['approver'] }] }], 'Step {step} of rule approval “{approval}” keeps “{who}” from approving it, which is not claimant.'],
      [[{ key: 'a', norm: 'as_nuit', steps: [{ workers: [DIRECTOR], not_by: ['claimant'] }] }], 'Step {step} of rule approval “{approval}” keeps whoever proposed the version out but names only one person, so a version they propose could never be approved; name more people or a role.'],
      [[{ key: 'a', norm: 'as_nuit', steps: [{ role: 'owner', when: 'true' }] }], 'Step {step} of rule approval “{approval}” has a condition; every version of a rule goes through every step, so leave it out.'],
    ];
    for (const [given, m] of cases) {
      expect(bad(given), m).toContain(m);
      for (const lang of Object.keys(SUSTAINMENT_TRANSLATIONS) as (keyof typeof SUSTAINMENT_TRANSLATIONS)[]) {
        expect(SUSTAINMENT_TRANSLATIONS[lang][m], `${lang}: ${m}`).toBeDefined();
      }
    }
  });

  it('takes norm_approvals through the definition tools, as approvals are taken', () => {
    const next = tools.applyDefinitionInput(readDefinition({ norms: RAW.norms }), { norm_approvals: RAW.norm_approvals });
    expect(next.norm_approvals[0].norm).toBe('as_nuit');
    expect(() => tools.applyDefinitionInput(readDefinition({}), { norm_approvals: [{ key: 'a', norm: 'x', steps: 'owner' }] })).toThrow(/steps は段階/);
    expect(tools.DEFINITION_INPUT_KEYS).toContain('norm_approvals');
    expect(tools.flattenDefinitionArg({ definition: { norm_approvals: [] } })).toEqual({ norm_approvals: [] });
  });
});

describe('a version coming in after the one before it', () => {
  it('ends the version with no end the day before, numbers it next, and the rule reads by the day', () => {
    const def = readDefinition(RAW);
    const v2 = readDefinition({ norms: [{ key: 'as_nuit', label: 'Nuit の AS', value: { amount: '3' }, valid_from: '2027-01-01', proposal: PROPOSAL }] }).norms[0];
    const next = withNormVersion(def, v2);
    const nuit = next.norms.filter((n) => n.key === 'as_nuit');
    expect(nuit.map((n) => [n.version, n.valid_from, n.valid_to, n.value, n.proposal])).toEqual([
      [1, '2026-01-01', '2026-12-31', { amount: '2' }, undefined],
      [2, '2027-01-01', undefined, { amount: '3' }, PROPOSAL],
    ]);
    expect(normOn(next, 'as_nuit', '2026-12-31')?.value).toEqual({ amount: '2' });
    expect(normOn(next, 'as_nuit', '2027-01-01')?.value).toEqual({ amount: '3' });
    expect(definitionErrors(next)).toEqual([]);
    // Until it is approved, the definition is what it was.
    expect(normOn(def, 'as_nuit', '2027-01-01')?.value).toEqual({ amount: '2' });
  });

  it('leaves a version that already ends as it is, and the check reports an overlap', () => {
    const def = readDefinition({ ...RAW, norms: [{ ...RAW.norms[0], valid_to: '2026-12-31' }, RAW.norms[1]] });
    const later = withNormVersion(def, { key: 'as_nuit', value: { amount: '3' }, valid_from: '2027-01-01', version: 1 });
    expect(later.norms.find((n) => n.key === 'as_nuit' && n.version === 1)?.valid_to).toBe('2026-12-31');
    expect(versions.versionGaps(def, { key: 'as_nuit', value: { amount: '3' }, valid_from: '2026-06-01' }).length).toBeGreaterThan(0);
    expect(versions.versionGaps(def, { key: 'as_nuit', value: { amount: '3' }, valid_from: '2027-01-01' })).toEqual([]);
  });
});

describe('a version as proposed', () => {
  const def = readDefinition(RAW);

  it('says what changes and keeps the rest of the version before it', () => {
    expect(versions.proposedVersion(def, { key: 'as_nuit', value: { amount: '3' }, valid_from: '2027-01-01' }))
      .toEqual({ key: 'as_nuit', label: 'Nuit の AS', value: { amount: '3' }, valid_from: '2027-01-01' });
    // What the rule is checked on and does with a claim stays the rule's.
    const checked = readDefinition({ ...RAW, norm_approvals: [{ key: 'e', norm: 'as_enough', steps: [{ role: 'owner' }] }] });
    expect(versions.proposedVersion(checked, { key: 'as_enough', expr: 'as_count >= as_nuit + 1', valid_from: '2027-01-01' }))
      .toEqual({ key: 'as_enough', on: 'shift', expr: 'as_count >= as_nuit + 1', valid_from: '2027-01-01' });
  });

  it('refuses what a version cannot say, a version without its first day, and a rule nobody approves', () => {
    expect(versions.proposedVersion(def, { key: 'as_nuit', on: 'shift', valid_from: '2027-01-01' })).toMatch(/on は書けません|on・derive・refuse は前の版のまま/);
    expect(versions.proposedVersion(def, { key: 'as_nuit', value: { amount: '3' } })).toMatch(/valid_from/);
    expect(versions.proposedVersion(def, { key: 'as_nuit', value: { amount: '3' }, valid_from: '2027-01-01', valid_to: 5 })).toMatch(/valid_to/);
    expect(versions.proposedVersion(def, { key: 'as_enough', expr: 'true', valid_from: '2027-01-01' })).toMatch(/norm_approvals/);
    expect(versions.proposedVersion(def, { key: 'nope', valid_from: '2027-01-01' })).toMatch(/ありません/);
  });

  // S007 (a Singapore trader): the currencies it deals in, version 2
  // approved by the finance manager.
  it('writes S007’s currencies as a rule whose versions the finance manager approves', () => {
    const s007 = readDefinition({
      intent: '扱う通貨を決める',
      types: [{ key: 'invoice', kind: 'commitment', fields: [{ key: 'currency', type: 'text' }] }],
      norms: [
        { key: 'currencies', value: 'SGD,USD', valid_from: '2026-01-01', version: 1 },
        { key: 'dealt_in', on: 'invoice', expr: 'currencies.contains(currency)', refuse: true, version: 1 },
      ],
      norm_approvals: [{ key: 'ccy_policy', norm: 'currencies', steps: [{ label: '財務部長', role: 'member', not_by: ['claimant'] }] }],
    });
    expect(definitionErrors(s007)).toEqual([]);
    const v2 = versions.proposedVersion(s007, { key: 'currencies', value: 'SGD,USD,MYR', valid_from: '2026-12-01' });
    expect(v2).toEqual({ key: 'currencies', value: 'SGD,USD,MYR', valid_from: '2026-12-01' });
    expect(versions.versionGaps(s007, v2)).toEqual([]);
  });
});

describe('what became of each version', () => {
  const def = readDefinition(RAW);
  const proposal = { id: PROPOSAL, function_id: FN, norm_key: 'as_nuit', norm: { key: 'as_nuit', value: { amount: '3' }, valid_from: '2027-01-01' }, source: 'person', proposed_at: '2026-12-15T09:00:00Z', proposed_by: IDEC_USER, agent: null, note: '2027 年の夜勤の基準' };
  const names = new Map([[IDEC_USER, 'IDEC'], [DIRECTOR_USER, '施設長']]);

  it('waits at the director’s step, and says who may approve it', () => {
    const [view] = versions.proposalViews(def, [proposal], [], names);
    expect(view).toMatchObject({ rule: 'as_nuit', state: 'waiting', proposedBy: { id: IDEC_USER, name: 'IDEC' }, steps: [] });
    expect(view.waitingOn).toEqual({ step: 1, of: 1, label: '施設長', people: `Worker ${DIRECTOR}, ${DIRECTOR_2}` });
  });

  it('reads back version 2 with who proposed it and who approved it, and when', () => {
    const approved = withNormVersion(def, readDefinition({ norms: [{ ...proposal.norm, proposal: PROPOSAL }] }).norms[0]);
    const decision = { id: 'd1', proposal_id: PROPOSAL, action: 'approve', step: 1, final: true, source: 'person', decided_at: '2026-12-15T10:00:00Z', decided_by: DIRECTOR_USER, agent: null, note: null, seq: 1 };
    const [view] = versions.proposalViews(approved, [proposal], [decision], names);
    expect(view).toMatchObject({
      state: 'approved', version: 2, proposedBy: { name: 'IDEC' }, proposedAt: '2026-12-15T09:00:00Z',
      steps: [{ step: 1, label: '施設長', action: 'approve', by: { id: DIRECTOR_USER, name: '施設長' }, at: '2026-12-15T10:00:00Z', source: 'person' }],
    });
    expect(view).not.toHaveProperty('waitingOn');
  });

  it('reads a rejected version as rejected', () => {
    const decision = { id: 'd1', proposal_id: PROPOSAL, action: 'reject', step: 1, final: false, source: 'person', decided_at: '2026-12-16T10:00:00Z', decided_by: DIRECTOR_USER, agent: null, note: '予算が足りない', seq: 1 };
    expect(versions.proposalViews(def, [proposal], [decision], names)[0]).toMatchObject({ state: 'rejected', steps: [{ action: 'reject', note: '予算が足りない' }] });
  });
});

describe('the tools', () => {
  function fakeDb(definition: unknown, opts: { error?: string; proposals?: Row[] } = {}) {
    const calls: { name: string; args: Row }[] = [];
    const from = (table: string) => {
      const filters: [string, unknown][] = [];
      const rows = () => {
        const src: Row[] = table === 'sustainment_functions' ? [{ id: FN, status: 'published', definition }]
          : table === 'sustainment_norm_proposals' ? opts.proposals ?? [] : [];
        return src.filter((r) => filters.every(([k, v]) => r[k] === v));
      };
      const q = {
        select: () => q,
        eq: (k: string, v: unknown) => { filters.push([k, v]); return q; },
        in: () => q,
        order: () => q,
        maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
        then: (resolve: (v: unknown) => void) => resolve({ data: rows(), error: null }),
      };
      return q;
    };
    const rpc = async (name: string, args: Row) => {
      calls.push({ name, args });
      return opts.error ? { data: null, error: { message: opts.error } } : { data: PROPOSAL, error: null };
    };
    return { db: { from, rpc }, calls };
  }
  const actor = { agent: 'Agent', userId: IDEC_USER };

  it('proposes S008’s version 2 as the Agent’s, with the version as the definition reads it', async () => {
    const { db, calls } = fakeDb(RAW);
    const out = await versions.runNormVersionTool(db, 'proposeSustainmentNormVersion', { functionId: FN, norm: { key: 'as_nuit', value: 3, valid_from: '2027-01-01' }, note: 'IDEC の提出' }, actor);
    expect(out.ok).toBe(true);
    expect(calls).toEqual([{ name: 'propose_sustainment_norm_version', args: {
      p_function_id: FN, p_norm: { key: 'as_nuit', label: 'Nuit の AS', value: { amount: '3' }, valid_from: '2027-01-01' },
      p_source: 'ai', p_agent: 'Agent', p_note: 'IDEC の提出',
    } }]);
  });

  it('refuses a version that would overlap, before the ledger sees it', async () => {
    const { db, calls } = fakeDb(RAW);
    const out = await versions.runNormVersionTool(db, 'proposeSustainmentNormVersion', { functionId: FN, norm: { key: 'as_nuit', value: 3, valid_from: '2025-06-01' } }, actor);
    expect(out.ok).toBe(false);
    expect(calls).toEqual([]);
  });

  it('tells the Agent the director’s step is a person’s, and who may approve it', async () => {
    const proposals = [{ id: PROPOSAL, function_id: FN, norm_key: 'as_nuit', norm: { key: 'as_nuit', value: { amount: '3' }, valid_from: '2027-01-01' }, source: 'ai', proposed_at: 't', proposed_by: IDEC_USER, agent: 'Agent', note: null }];
    const { db } = fakeDb(RAW, { proposals, error: 'Step 1 of rule approval "staffing_change" is approved by a person, not an AI.' });
    const out = await versions.runNormVersionTool(db, 'confirmSustainmentNormVersion', { id: PROPOSAL }, { agent: 'Agent', userId: DIRECTOR_USER });
    expect(out).toEqual({ ok: false, error: expect.stringMatching(/人が決めることになっています[\s\S]*待っている段階：1 \/ 1（施設長）/) });
  });

  it('asks for a reason to reject', async () => {
    const { db, calls } = fakeDb(RAW, { proposals: [{ id: PROPOSAL, function_id: FN, norm: {} }] });
    expect(await versions.runNormVersionTool(db, 'rejectSustainmentNormVersion', { id: PROPOSAL }, actor)).toMatchObject({ ok: false, error: expect.stringMatching(/理由/) });
    expect(calls).toEqual([]);
  });

  it('says the kernel’s refusals in the tools’ words', () => {
    expect(versions.normVersionRefusal('You proposed this version; step 1 of rule approval "a" is approved by someone other than who proposed it.')).toMatch(/出した人/);
    expect(versions.normVersionRefusal('A version of rule "as_nuit" is already waiting for approval.')).toMatch(/すでに一つ承認を待って/);
    expect(versions.normVersionRefusal('You approved an earlier step of this version; step 2 of rule approval "a" is someone else\'s.')).toMatch(/前の段階/);
  });

  it('are offered to an FDE outside the app, through MCP, REST and the CLI', () => {
    const names = ['proposeSustainmentNormVersion', 'confirmSustainmentNormVersion', 'rejectSustainmentNormVersion'];
    for (const name of names) {
      const tool = catalog.CATALOG.find((t: { name: string }) => t.name === name);
      expect(tool, name).toMatchObject({ area: 'sustainment', effect: 'write' });
      expect(external.EXTERNAL_WRITE_TOOLS, name).toContain(name);
      expect(api.ROUTES.some((r: { tool: string }) => r.tool === name), name).toBe(true);
    }
    const routes = JSON.parse(readFileSync(new URL('../../sdk/cli/routes.json', import.meta.url), 'utf8'));
    for (const name of names) expect(JSON.stringify(routes)).toContain(name);
  });
});

describe('the Inbox', () => {
  it('has a kind for a rule’s version to approve, in every language', () => {
    expect(NOTIFICATION_KIND_META.sustainment_norm_review.label).toBe('Rule version to approve');
    for (const lang of Object.keys(SUSTAINMENT_TRANSLATIONS) as (keyof typeof SUSTAINMENT_TRANSLATIONS)[]) {
      expect(SUSTAINMENT_TRANSLATIONS[lang]['Rule version to approve']).toBeDefined();
    }
  });
});

describe('the migration', () => {
  const dir = new URL('../../supabase/migrations/', import.meta.url);
  const name = readdirSync(dir).find((f) => f.endsWith('_sustainment_norm_proposals.sql'))!;
  const sql = readFileSync(new URL(name, dir), 'utf8');

  it('replays on an empty database', () => {
    expect(sql).toMatch(/to_regclass\('public\.sustainment_functions'\) is null/);
    expect(sql).toMatch(/to_regprocedure\('alcon_internal\.sync_sustainment_intake_triggers\(\)'\) is not null/);
  });

  it('keeps the kinds the Inbox had, and adds the rule’s version to approve', () => {
    for (const kind of Object.keys(NOTIFICATION_KIND_META)) expect(sql, kind).toContain(`''${kind}''`);
  });

  it('keeps intake triggers acting as whoever last changed them, not whoever approved a rule', () => {
    expect(sql).toMatch(/when \(old\.status is distinct from new\.status\s+or old\.definition->'intakes' is distinct from new\.definition->'intakes'\)/);
    expect(sql).toContain('create trigger sustainment_functions_intake_triggers_insert');
  });

  it('keeps what the rule is checked on and does with a claim from the latest version, whatever a caller sends', () => {
    expect(sql).toContain("where e.key in ('label', 'expr', 'value', 'per', 'valid_from', 'valid_to');");
    expect(sql).toContain("where e.key in ('on', 'derive', 'refuse');");
    expect(sql).toContain('new.norm := v_kept || v_prev || jsonb_build_object(\'key\', v_key);');
  });

  it('puts the version in at the last step, with its proposal, and stamps the definition', () => {
    expect(sql).toMatch(/if new\.final then\s+update public\.sustainment_functions\s+set definition = alcon_internal\.sustainment_with_norm_version\(definition, v_p\.norm \|\| jsonb_build_object\('proposal', v_p\.id\)\),\s+published_at = clock_timestamp\(\)/);
  });
});
