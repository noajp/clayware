import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { tickDuties, type TickDuties } from '../../supabase/functions/_shared/tickDuties';

const { aggregateFailureModes } = await import(new URL('../../supabase/functions/_shared/failureModes.ts', import.meta.url).pathname);

const hour = Array.from({ length: 60 }, (_, m) => tickDuties(new Date(Date.UTC(2026, 11, 19, 9, m, 4))));
const minutesOf = (k: keyof TickDuties) => hour.flatMap((d, m) => (d[k] ? [m] : []));

describe('tickDuties', () => {
  it('gives every ten-minute duty six evenly spaced turns an hour', () => {
    for (const k of ['expiry', 'outcomes', 'failures', 'judgement', 'retests'] as const) {
      const minutes = minutesOf(k);
      expect(minutes, k).toHaveLength(6);
      expect(new Set(minutes.map((m) => m % 10)).size, k).toBe(1);
    }
  });

  it('sweeps retention once an hour', () => {
    expect(minutesOf('retention')).toHaveLength(1);
  });

  it('never puts two duties in one minute', () => {
    for (const d of hour) expect(Object.values(d).filter(Boolean).length).toBeLessThanOrEqual(1);
  });

  it('judges the records after collecting them', () => {
    expect(minutesOf('judgement')[0]).toBeGreaterThan(minutesOf('outcomes')[0]);
  });
});

describe('aggregateFailureModes', () => {
  const tablesRead = async (surfaces?: string[]) => {
    const tables: string[] = [];
    const empty = { data: [], error: null };
    const query: Record<string, unknown> = { then: (ok: (v: unknown) => unknown) => Promise.resolve(empty).then(ok) };
    for (const m of ['select', 'eq', 'neq', 'not', 'or', 'in', 'is', 'gte', 'order', 'limit']) query[m] = () => query;
    query.maybeSingle = () => Promise.resolve({ data: null, error: null });
    const admin = { from: (t: string) => { tables.push(t); return query; } };
    await aggregateFailureModes(admin, new Date(), surfaces);
    return tables.filter((t) => t !== 'failure_mode_cursors');
  };

  it('reads only the surfaces it is given, and every one otherwise', async () => {
    expect(await tablesRead(['definition_test'])).toEqual(['definition_tests']);
    expect(await tablesRead()).toEqual(['run_events', 'agent_runs', 'integration_drafts', 'credential_uses', 'definition_tests']);
  });
});

describe('the automations tick', () => {
  const source = readFileSync(new URL('../../supabase/functions/automations/index.ts', import.meta.url), 'utf8');
  const tick = source.slice(source.indexOf('async function tick('), source.indexOf('function intakeDeps('));
  // A two-space `if (duty.x) {` block runs to the next two-space `}`.
  const gated = [...tick.matchAll(/^ {2}if \(duty\.(\w+)[^\n]*\{\n([\s\S]*?)^ {2}\}$/gm)].map((m) => ({ duty: m[1], body: m[2] }));
  const dutyOf = (call: string) => gated.filter((g) => g.body.includes(call)).map((g) => g.duty);

  it('gates the work nobody is waiting on', () => {
    expect(dutyOf('collectOutcomes(')).toEqual(['outcomes']);
    for (const call of ['evaluateCalibration(', 'deriveConstraintDrafts(', 'evaluateConstraintEffects(', 'evaluateAutonomy(']) {
      expect(dutyOf(call), call).toEqual(['judgement']);
    }
    expect(dutyOf('runConnectionRetests(')).toEqual(['retests']);
    expect(dutyOf('log_retention_days')).toEqual(['retention']);
    for (const call of ['expireCopilotApproval(', 'expireQuestionTickets(', 'deleteStagedRow(', 'from("memories")', 'closeMeasuredRun(', 'deleteAnthropicFiles(']) {
      expect(dutyOf(call), call).toEqual(['expiry']);
    }
  });

  it('reads definition test failures every minute, before a rerun overwrites them', () => {
    expect(dutyOf('aggregateFailureModes(')).toEqual([]);
    expect(tick).toContain('aggregateFailureModes(env.admin, now, duty.failures ? undefined : ["definition_test"])');
  });

  it('keeps every minute what a person or a run waits on', () => {
    for (const call of [
      'deliverNotificationEmails(', 'fire(env, a, "schedule"', '"awaiting_runs"', '.eq("status", "queued")', 'quietFor(',
      'expire_credential_requests', 'settlePromotionRehearsal(', 'settleDefinitionTest(', 'settleEvalRuns(', 'runDriveEngine(',
      'reapWorkspaces(', 'routeCodingEvents(', 'fireHeartbeat(', 'runIntakeTriggers(',
    ]) {
      expect(tick, call).toContain(call);
      expect(dutyOf(call), call).toEqual([]);
    }
  });
});
