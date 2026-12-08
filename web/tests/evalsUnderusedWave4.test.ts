import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  computeAiBudgetMeter,
  LOG_RETENTION_OPTIONS,
  LOG_VERBOSITY_OPTIONS,
  parseBudgetInput,
  spaceAiUsageSettingsOf,
  sumMonthSpend,
} from '@/Function/settings/aiUsageModel';

const copilotTurn = await import(new URL('../../supabase/functions/_shared/copilotTurn.ts', import.meta.url).pathname);
const integrationTools = await import(new URL('../../supabase/functions/_shared/integrationTools.ts', import.meta.url).pathname);
const comp = await import(new URL('../../supabase/functions/_shared/compensation.ts', import.meta.url).pathname);
const gmailMod = await import(new URL('../../supabase/functions/_shared/gmailManifest.ts', import.meta.url).pathname);
const calMod = await import(new URL('../../supabase/functions/_shared/googleCalendarManifest.ts', import.meta.url).pathname);

const migrationSql = readFileSync(
  new URL('../../supabase/migrations/20270307090000_set_space_ai_budget.sql', import.meta.url),
  'utf8',
);

describe('Wave 4 EVO-12: Space AI usage & log settings', () => {
  it('computes budget meter labels, percentages, warning, and exceeded states', () => {
    expect(computeAiBudgetMeter(4.25, 20)).toEqual({
      spentUsd: 4.25,
      budgetUsd: 20,
      spentLabel: '$4.25',
      budgetLabel: '$20.00',
      percent: 21,
      barPercent: 21,
      warning: false,
      exceeded: false,
    });

    expect(computeAiBudgetMeter(16, 20)).toMatchObject({
      percent: 80,
      barPercent: 80,
      warning: true,
      exceeded: false,
    });

    expect(computeAiBudgetMeter(25, 20)).toMatchObject({
      percent: 125,
      barPercent: 100,
      warning: false,
      exceeded: true,
    });

    expect(computeAiBudgetMeter(0, 0)).toMatchObject({
      percent: 0,
      barPercent: 0,
      warning: false,
      exceeded: false,
    });

    expect(computeAiBudgetMeter(0.5, 0)).toMatchObject({
      percent: 100,
      barPercent: 100,
      warning: false,
      exceeded: true,
    });
  });

  it('validates and parses budget inputs', () => {
    expect(parseBudgetInput('25')).toBe(25);
    expect(parseBudgetInput('19.995')).toBe(20);
    expect(parseBudgetInput('0')).toBe(0);
    expect(parseBudgetInput('')).toBeNull();
    expect(parseBudgetInput('-5')).toBeNull();
    expect(parseBudgetInput('abc')).toBeNull();
  });

  it('normalizes Space AI usage & log settings with safe defaults', () => {
    expect(spaceAiUsageSettingsOf(null)).toEqual({
      monthlyBudgetUsd: 20,
      heartbeatBudgetUsd: 5,
      logVerbosity: 'standard',
      logRetentionDays: 90,
      logSummaryNotify: true,
    });
    expect(spaceAiUsageSettingsOf({
      ai_monthly_budget_usd: 50,
      heartbeat_monthly_budget_usd: 10,
      log_verbosity: 'detailed',
      log_retention_days: 365,
      log_summary_notify: false,
    })).toEqual({
      monthlyBudgetUsd: 50,
      heartbeatBudgetUsd: 10,
      logVerbosity: 'detailed',
      logRetentionDays: 365,
      logSummaryNotify: false,
    });
    expect(LOG_VERBOSITY_OPTIONS).toEqual(['standard', 'detailed']);
    expect(LOG_RETENTION_OPTIONS).toEqual([30, 90, 180, 365]);
    expect(sumMonthSpend([{ cost_usd: '1.25' }, { cost_usd: 0.75 }, { cost_usd: null }, { cost_usd: -1 }])).toBe(2);
  });

  it('guards set_space_ai_budget migration with to_regclass, owner check, and >= 0 check', () => {
    expect(migrationSql).toContain("to_regclass('public.activity_spaces')");
    expect(migrationSql).toContain('create or replace function public.set_space_ai_budget');
    expect(migrationSql).toContain('security definer');
    expect(migrationSql).toContain('public.is_activity_space_owner(p_space_id)');
    expect(migrationSql).toContain('p_monthly_budget_usd < 0');
    expect(migrationSql).not.toMatch(/^\s*begin\s*;/im);
    expect(migrationSql).not.toMatch(/^\s*commit\s*;/im);
  });
});

describe('Wave 4 UND-11: Chat write compensation (undoRecentWrites)', () => {
  it('defines UNDO_RECENT_WRITES_TOOL with descriptive metadata and dedicated approval display', () => {
    const tool = copilotTurn.UNDO_RECENT_WRITES_TOOL;
    expect(tool.name).toBe('undoRecentWrites');
    expect(tool.description.length).toBeGreaterThanOrEqual(30);
    for (const prop of Object.values(tool.input_schema.properties) as { description?: string }[]) {
      expect((prop.description ?? '').length).toBeGreaterThan(0);
    }
    const display = integrationTools.approvalDisplayForCall(new Map(), {
      id: 'call_1',
      name: 'undoRecentWrites',
      input: { reason: '予定の時間を間違えた' },
    });
    expect(display.operation).toBe('undoRecentWrites');
    expect(display.rememberable).toBe(false);
    expect(display.fields).toEqual([{ label: '理由', value: '予定の時間を間違えた' }]);
  });

  it('keeps Gmail manifest free of undo declarations (per design review) while Calendar declares calendar_delete_event', () => {
    const gmailCommands = (gmailMod.GMAIL_MANIFEST?.commands ?? []) as { name: string; undo?: unknown }[];
    expect(gmailCommands.length).toBeGreaterThan(0);
    expect(gmailCommands.every((c) => !c.undo)).toBe(true);

    const calCommands = (calMod.GOOGLE_CALENDAR_MANIFEST?.commands ?? []) as { name: string; undo?: { command: string } }[];
    const createEvent = calCommands.find((c) => c.name === 'calendar_create_event');
    expect(createEvent?.undo?.command).toBe('calendar_delete_event');
  });

  it('orders pending Calendar write_compensations in reverse chronological sequence for rollback', () => {
    const rows = [
      {
        id: 'w1', seq: 1, run_id: 'r1', activity_space_id: 's1', element_id: null,
        integration_id: 'cal1', command_name: 'calendar_create_event', tool_use_id: 't1',
        target_key: null, undo_command_name: 'calendar_delete_event',
        undo_input: { calendarId: 'primary', id: 'evt_1' }, unresolved: [],
        verify_status: 'ok', kind: 'write', compensates_id: null,
        status: 'pending', status_reason: null, created_at: '2026-12-08T00:00:00Z', settled_at: null,
      },
      {
        id: 'w2', seq: 2, run_id: 'r1', activity_space_id: 's1', element_id: null,
        integration_id: 'cal1', command_name: 'calendar_create_event', tool_use_id: 't2',
        target_key: null, undo_command_name: 'calendar_delete_event',
        undo_input: { calendarId: 'primary', id: 'evt_2' }, unresolved: [],
        verify_status: 'ok', kind: 'write', compensates_id: null,
        status: 'pending', status_reason: null, created_at: '2026-12-08T00:01:00Z', settled_at: null,
      },
    ];
    const ordered = comp.compensationSetOf(rows) as { id: string; undo_input: { id: string } }[];
    expect(ordered.map((r) => r.id)).toEqual(['w2', 'w1']);
    expect(ordered.map((r) => r.undo_input.id)).toEqual(['evt_2', 'evt_1']);
  });
});
