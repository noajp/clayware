import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { refusalKey } from '@/ActivitySpace/sustainment/FunctionRecords';
import { SUSTAINMENT_TRANSLATIONS } from '@/Function/i18n/sustainmentMessages';
// Deno dependencies belong to the Edge runtime, not the web compiler graph.
const ledger = await import(new URL('../../supabase/functions/_shared/sustainmentLedger.ts', import.meta.url).pathname);
const def = await import(new URL('../../supabase/functions/_shared/sustainmentDefinition.ts', import.meta.url).pathname);
const tools = await import(new URL('../../supabase/functions/_shared/sustainmentTools.ts', import.meta.url).pathname);

// Rules that hold a confirmation (ELE_GAP-027,
// supabase/migrations/…_sustainment_confirm_holds.sql). S003 (a German parts
// maker's three-way match): a quantity billed beyond what was received is
// accepted by nobody; the invoice waits for a credit note or another
// receipt. The rule and its wording are the company's; the vessel keeps
// only "this rule holds confirmation".
const S003 = new URL('../../vessel/simulations/S003/', import.meta.url).pathname;
const file = (name: string) => readFileSync(`${S003}${name}`, 'utf8');
const HOLD = {
  key: 'no_qty_overrun', label: '数量の超過（貸方票か追加の入荷を待つ）', on: 'supplier_invoice',
  expr: '!qty_overrun', blocks_confirm: true, valid_from: '2026-01-01', version: 1,
};
const base = JSON.parse(file('function.json'));
const raw = { ...base, norms: [...base.norms, HOLD] };

const FN = '6f1d2c3b-4a59-4e8f-9b7c-1d2e3f4a5b6c';
const ME = '9a1c2e44-0d4b-4f53-9f7e-3b1c6a2d8e10';
const actor = { agent: 'Claude (MCP · OAuth)', userId: ME };
type Row = Record<string, unknown>;

/**
 * The kernel as far as confirmations go: what sustainment_record_check
 * does with a claim's steps and the rules that hold it. `as` is who writes
 * (the role the Space gives them).
 */
function fakeKernel(definition: { norms: Row[]; approvals: { type: string; key: string; steps: Row[] }[] }) {
  const records: Row[] = [];
  const as = { role: 'owner' as 'owner' | 'member' };
  let seq = 0;
  const fail = (message: string) => ({ data: null, error: { message } });
  const steps = (approval: { steps: Row[] }, route: number[] | null) => {
    const all = approval.steps.map((_, i) => i + 1);
    const picked = all.filter((n) => !route || route.includes(n) || typeof approval.steps[n - 1].when !== 'string');
    return picked.length ? picked : all;
  };
  const check = (r: Row): string | Row => {
    if (r.action !== 'confirm') return {};
    const target = records.find((x) => x.id === r.target_id && x.action === 'assert');
    if (!target) return 'The target is not a claim of this function.';
    if (records.some((x) => x.target_id === target.id && x.action === 'reverse')) return 'The claim has been reversed.';
    const done = records.filter((x) => x.target_id === target.id && x.action === 'confirm');
    if (done.some((x) => x.final !== false)) return 'The claim is already confirmed.';
    let route = (target.route as number[] | undefined) ?? null;
    if (definition.norms.some((n) => n.on === target.type_key && n.blocks_confirm === true)) {
      const recheck = (r.evidence as { recheck?: { seq?: unknown; broken?: unknown; route?: { steps?: number[] } } } | undefined)?.recheck;
      const last = records.reduce((m, x) => Math.max(m, x.seq as number), 0);
      if (!recheck || typeof recheck.seq !== 'number' || recheck.seq < last) {
        return 'The claim was not checked against the rules that hold its confirmation as the ledger stands now.';
      }
      if (!Array.isArray(recheck.broken) || recheck.broken.length) return 'The claim breaks a rule that holds its confirmation.';
      route = recheck.route?.steps ?? null;
    }
    const approval = definition.approvals.find((a) => a.type === target.type_key);
    const lastStep = done.reduce((m, x) => Math.max(m, x.step as number), 0);
    if (!approval) return { step: lastStep + 1, final: true };
    const on = steps(approval, route);
    const next = on.find((n) => n > lastStep) ?? on[on.length - 1];
    const step = approval.steps[next - 1];
    if (r.source === 'ai' && step.ai !== true) return `Step ${next} of approval "${approval.key}" is confirmed by a person, not an AI.`;
    if (step.role !== as.role) return `You are not one of the people who confirm step ${next} of approval "${approval.key}".`;
    return { step: next, final: !on.some((n) => n > next) };
  };
  const rpc = async (_name: string, args: { p_function_id: string; p_records: Row[]; p_agent: string | null; p_after_seq?: number }) => {
    if (args.p_after_seq !== undefined && records.some((x) => (x.seq as number) > args.p_after_seq!)) {
      return { data: null, error: { message: 'The ledger moved after the claims were checked.', code: '40001' } };
    }
    let skipped = 0;
    const added: Row[] = [];
    for (const r of args.p_records) {
      if (r.intake_key && records.some((x) => x.intake_key === r.intake_key && x.row_key === r.row_key)) { skipped++; continue; }
      const checked = check(r);
      if (typeof checked === 'string') return fail(checked);
      added.push({
        id: `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`, seq, function_id: args.p_function_id,
        function_published_at: '2026-11-01T00:00:00Z', kind: null, type_key: null, fields: null, target_id: null,
        intake_key: null, row_key: null, occurred_on: null, note: null, evidence: null, step: null, final: null,
        ...r, ...checked, recorded_at: `2026-11-20T00:00:${String(seq % 60).padStart(2, '0')}Z`, recorded_by: ME, agent: args.p_agent,
      });
    }
    records.push(...added);
    return { data: { ids: added.map((a) => a.id), inserted: added.length, skipped }, error: null };
  };
  const from = (table: string) => {
    const filters: [string, unknown][] = [];
    let range: [number, number] | null = null;
    const rows = () => {
      const src = table === 'sustainment_functions' ? [{ id: FN, status: 'published', definition, activity_space_id: 'space' }] : records;
      const hit = src.filter((r) => filters.every(([k, v]) => (r as Row)[k] === v));
      return range ? hit.slice(range[0], range[1] + 1) : hit;
    };
    const q = {
      select: () => q,
      eq: (k: string, v: unknown) => { filters.push([k, v]); return q; },
      order: () => q,
      range: (a: number, b: number) => { range = [a, b]; return q; },
      maybeSingle: async () => ({ data: structuredClone(rows()[0] ?? null), error: null }),
      then: (resolve: (v: unknown) => void) => resolve({ data: structuredClone(rows()), error: null }),
    };
    return q;
  };
  /** A person's confirmation from the screen, straight into the kernel. */
  const confirmAsPerson = async (id: string, evidence?: Row) => {
    const res = await rpc('append_sustainment_records', {
      p_function_id: FN, p_records: [{ action: 'confirm', target_id: id, source: 'person', ...(evidence ? { evidence } : {}) }], p_agent: 'Clayware',
    });
    return res.error?.message ?? null;
  };
  return { db: { from, rpc } as never, records, as, confirmAsPerson };
}

const run = (db: unknown, name: string, input: Row) => tools.runSustainmentTool(db, name, input, actor);
async function ok(db: unknown, name: string, input: Row) {
  const r = await run(db, name, input);
  if (!r.ok) throw new Error(r.error);
  return r.data;
}

const eur = (n: string) => ({ amount: n, currency: 'EUR' });
const SUPPLIERS = [
  { name: '【架空】Stahlhandel Wiesgrund GmbH', country: 'DE', tax_treatment: '国内', skonto_rate: '0.02', skonto_days: '10', net_days: '30', metal_surcharge: false },
  { name: '【架空】Messingwerk Ebersfeld GmbH', country: 'DE', tax_treatment: '国内', skonto_rate: '0', skonto_days: '0', net_days: '30', metal_surcharge: true },
  { name: '【架空】Galvanik Rautenfeld KG', country: 'DE', tax_treatment: '国内', skonto_rate: '0.03', skonto_days: '14', net_days: '30', metal_surcharge: false },
  { name: '【架空】Werkzeughandel Pfannberg GmbH', country: 'AT', tax_treatment: 'リバースチャージ', skonto_rate: '0', skonto_days: '0', net_days: '30', metal_surcharge: false },
];
const ORDERS = [
  ['B1-1', 'B1', '2026-11-02', 0, '2000', 'kg', '1.42'],
  ['B1-2', 'B1', '2026-11-02', 0, '1500', 'kg', '1.38'],
  ['B2-1', 'B2', '2026-11-03', 1, '800', 'kg', '2.10'],
  ['B3-1', 'B3', '2026-11-05', 2, '5000', 'Stk', '0.18'],
  ['B4-1', 'B4', '2026-11-06', 3, '200', 'Stk', '6.40'],
] as const;

/** C1–C4 as run.mjs did them, with the hold in the definition. */
async function s003(definition: typeof raw = raw) {
  const k = fakeKernel(definition);
  const sup: string[] = [];
  for (const fields of SUPPLIERS) sup.push((await ok(k.db, 'assertSustainmentRecord', { functionId: FN, typeKey: 'supplier', fields })).ids[0]);
  for (const [ref, order, day, s, qty, unit, price] of ORDERS) {
    const fields = { line_ref: ref, po: order, ordered_on: day, supplier: sup[s], item: ref, qty, unit, price: eur(price) };
    await ok(k.db, 'assertSustainmentRecord', { functionId: FN, typeKey: 'po_line', fields, occurredOn: day });
  }
  for (const [intake, name] of [['receipts_csv', 'receipts-2026-11.csv'], ['invoice_lines_csv', 'invoice-lines-2026-11.csv'], ['invoice_headers_csv', 'invoice-headers-2026-11.csv']]) {
    await ok(k.db, 'ingestSustainmentRecords', { functionId: FN, intake, csv: file(name), note: name });
  }
  const header = (number: string) => k.records.find((r) => r.type_key === 'supplier_invoice' && (r.fields as Row).number === number) as Row & { id: string };
  const credit = async () => {
    for (const [intake, name] of [['credit_lines_csv', 'credit-lines-gs1.csv'], ['invoice_headers_csv', 'credit-header-gs1.csv']]) {
      await ok(k.db, 'ingestSustainmentRecords', { functionId: FN, intake, csv: file(name) });
    }
  };
  return { ...k, re4: header('R-26-0933'), header, credit };
}

describe('a rule that holds confirmation, in the definition', () => {
  const gaps = (norms: unknown[]) => def.definitionErrors(def.readDefinition({ ...base, norms: [...base.norms, ...norms] })).map(def.gapText);

  it('reads only a plain true, and lists the rules holding a type', () => {
    const d = def.readDefinition(raw);
    expect(d.norms.find((n: { key: string }) => n.key === 'no_qty_overrun').blocks_confirm).toBe(true);
    expect(def.readDefinition({ norms: [{ ...HOLD, blocks_confirm: 'yes' }] }).norms[0].blocks_confirm).toBeUndefined();
    expect(def.holdingRules(d, 'supplier_invoice')).toEqual(['no_qty_overrun']);
    expect(def.holdingRules(d, 'invoice_line')).toEqual([]);
    expect(gaps([])).toEqual([]);
    expect(gaps([HOLD])).toEqual([]);
  });

  it('needs the type and an expression, and is not also a refusal, in words the page translates', () => {
    const noOn = 'Rule “{rule}” holds confirmations, so it needs the type it is checked on (on) and an expression.';
    const both = 'Rule “{rule}” both refuses claims and holds their confirmation; a refused claim is never there to confirm, so keep one.';
    const msgs = (n: Row) => def.definitionErrors(def.readDefinition({ ...base, norms: [...base.norms, n] })).map((g: { message: string }) => g.message);
    expect(msgs({ key: 'h', value: { amount: '1' }, blocks_confirm: true, version: 1 })).toContain(noOn);
    expect(msgs({ key: 'h', expr: 'true', blocks_confirm: true, version: 1 })).toContain(noOn);
    expect(msgs({ ...HOLD, refuse: true })).toContain(both);
    for (const m of [noOn, both]) expect(SUSTAINMENT_TRANSLATIONS.ja[m], m).toBeTruthy();
  });
});

describe('S003: a quantity overrun waits for a credit note', () => {
  it('C5: refuses to confirm RE4 to an AI, with the rule and its version, writing nothing', async () => {
    const k = await s003();
    const before = k.records.length;
    const got = await run(k.db, 'confirmSustainmentRecord', { id: k.re4.id });
    expect(got.ok).toBe(false);
    expect(got.error).toContain('確定を止める規範を満たすまで');
    expect(got.error).toContain('no_qty_overrun');
    expect(got.error).toContain('版 1');
    expect(k.records).toHaveLength(before);
  });

  it('C5: refuses an owner and a member from the screen, with or without what the check said', async () => {
    const k = await s003();
    for (const role of ['owner', 'member'] as const) {
      k.as.role = role;
      // Straight into the kernel, as the screen first tries.
      expect(await k.confirmAsPerson(k.re4.id), role).toMatch(/not checked against the rules that hold/);
    }
    const check = await ok(k.db, 'checkSustainmentConfirmation', { id: k.re4.id });
    expect(check).toMatchObject({ type: 'supplier_invoice', rules: ['no_qty_overrun'], confirmable: false });
    expect(check.evidence).toBeUndefined();
    expect(check.broken.map((b: { rule: string; version: number }) => [b.rule, b.version])).toEqual([['no_qty_overrun', 1]]);
    expect(check.why).toContain('no_qty_overrun');
    // A confirmation that says it broke a rule, or read an older ledger, is refused.
    const last = k.records.length;
    expect(await k.confirmAsPerson(k.re4.id, { recheck: { seq: last, broken: [{ rule: 'no_qty_overrun' }] } })).toMatch(/breaks a rule that holds/);
    expect(await k.confirmAsPerson(k.re4.id, { recheck: { seq: last - 1, broken: [] } })).toMatch(/not checked against/);
    expect(k.records.filter((r) => r.action === 'confirm')).toEqual([]);
    // The screen says so in the reader's language.
    for (const m of ['The claim breaks a rule that holds its confirmation.', 'The claim was not checked against the rules that hold its confirmation as the ledger stands now.']) {
      expect(SUSTAINMENT_TRANSLATIONS.ja[refusalKey(new Error(m))], m).toBeTruthy();
    }
  });

  it('C7: once GS1 is in, Clay confirms RE4 without a correction, by the step its fields now send it to', async () => {
    const k = await s003();
    // As claimed, RE4 went to the quantity overrun's step.
    expect(k.re4.route).toEqual([4]);
    await k.credit();
    const check = await ok(k.db, 'checkSustainmentConfirmation', { id: k.re4.id });
    expect(check).toMatchObject({ confirmable: true, broken: [], unevaluated: [] });
    expect(check.route.steps).toEqual([1]);
    expect(check.evidence.recheck).toMatchObject({ seq: k.records.length, rules: ['no_qty_overrun'], broken: [] });

    const done = await run(k.db, 'confirmSustainmentRecord', { id: k.re4.id, note: '貸方票 GS1 で数量の超過が解けた' });
    expect(done).toMatchObject({ ok: true });
    const confirmation = k.records.find((r) => r.action === 'confirm' && r.target_id === k.re4.id) as Row;
    expect(confirmation).toMatchObject({ source: 'ai', step: 1, final: true });
    expect((confirmation.evidence as { recheck: { route: { steps: number[] } } }).recheck.route.steps).toEqual([1]);
    // Nothing was corrected: RE4's own evidence still says what it said.
    expect(k.records.filter((r) => r.action === 'reverse')).toEqual([]);
    expect((k.re4.evidence as { norms: { broken: { rule: string }[] } }).norms.broken.map((b) => b.rule)).toEqual(['no_qty_overrun']);
  });

  it('C7: a person confirms from the screen with what the check said, and not with a check the ledger moved past', async () => {
    const k = await s003();
    await k.credit();
    const stale = (await ok(k.db, 'checkSustainmentConfirmation', { id: k.re4.id })).evidence;
    // Something comes in after the check: the kernel wants it checked again.
    await ok(k.db, 'assertSustainmentRecord', { functionId: FN, typeKey: 'supplier', fields: { ...SUPPLIERS[0], name: '【架空】Neu GmbH' } });
    expect(await k.confirmAsPerson(k.re4.id, stale)).toMatch(/not checked against/);
    const fresh = (await ok(k.db, 'checkSustainmentConfirmation', { id: k.re4.id })).evidence;
    // Step 1 is the AI's and the owner's; the owner confirms it.
    expect(await k.confirmAsPerson(k.re4.id, fresh)).toBeNull();
    expect(k.records.at(-1)).toMatchObject({ action: 'confirm', source: 'person', step: 1, final: true });
  });

  it('holds only the types the rule is on: RE1 is confirmed as before, without reading the ledger again', async () => {
    const k = await s003();
    const line = k.records.find((r) => r.type_key === 'invoice_line') as Row;
    k.as.role = 'owner';
    expect(await run(k.db, 'confirmSustainmentRecord', { id: line.id })).toMatchObject({ ok: true });
    expect(k.records.at(-1)?.evidence).toBeNull();
    expect(await ok(k.db, 'checkSustainmentConfirmation', { id: line.id })).toEqual({ id: line.id, type: 'invoice_line', rules: [], confirmable: true });
  });

  it('C5: still refuses RE3 to Clay at the purchasing lead’s step, saying the route its fields now give', async () => {
    const k = await s003();
    const got = await run(k.db, 'confirmSustainmentRecord', { id: k.header('2026-1187').id });
    // RE1 shares RE3's number with another supplier; RE3 is the one with the surcharge exception.
    const re3 = k.records.find((r) => r.type_key === 'supplier_invoice' && (r.fields as Row).number === '2026-1187' && (r.fields as Row).clean === false) as Row;
    const refused = await run(k.db, 'confirmSustainmentRecord', { id: re3.id });
    expect(got.ok || refused.ok).toBe(true);
    expect(refused).toMatchObject({ ok: false, error: expect.stringContaining('AI は確定できません') });
    expect(refused.error).toContain('この主張が通る段階は 2');
  });

  it('refuses a claim that a correction left behind, telling which one stands', async () => {
    const k = await s003();
    await ok(k.db, 'correctSustainmentRecord', { id: k.re4.id, fields: { qty_overrun: null, clean: null } });
    const got = await run(k.db, 'confirmSustainmentRecord', { id: k.re4.id });
    expect(got).toMatchObject({ ok: false, error: expect.stringContaining('今生きている記録を確定') });
  });
});

describe('the check, pure', () => {
  it('is null for a type nothing holds, and for what is not a claim', async () => {
    const k = await s003();
    const d = def.readDefinition(raw);
    const supplier = k.records.find((r) => r.type_key === 'supplier') as Row;
    expect(ledger.confirmationCheck(d, k.records, supplier.id)).toBeNull();
    expect(ledger.confirmationCheck(d, k.records, 'nope')).toBeNull();
    expect(ledger.confirmationCheck(def.readDefinition(base), k.records, k.re4.id)).toBeNull();
  });
});
