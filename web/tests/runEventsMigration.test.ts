import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// P-22: the mechanical action log's migration. Source-level guards in
// the repo's migration-test style — the shape the production catch-up
// will apply, pinned here. The grants matter most (the G4 lesson):
// every privilege the log relies on is stated in the file that
// creates the table, and the rollout reads the matrix back.

const sql = readFileSync(new URL('../../supabase/migrations/20270208090000_run_events.sql', import.meta.url), 'utf8');

describe('20270208090000 run events migration', () => {
  it('is guarded for a safe re-apply', () => {
    expect(sql).toContain("to_regclass('public.activity_spaces')");
    expect(sql).toContain("to_regclass('public.agent_runs')");
    expect(sql).toContain("to_regprocedure('public.is_activity_space_member(uuid)')");
    expect(sql).toContain("to_regprocedure('public.is_activity_space_owner(uuid)')");
    expect(sql).toContain('create table if not exists public.run_events');
  });

  it('the log’s shape: run, Space, per-run seq, the fixed kind vocabulary', () => {
    const block = sql.slice(sql.indexOf('create table if not exists public.run_events'), sql.indexOf('create index if not exists run_events_run_idx'));
    expect(block).toContain('run_id uuid not null references public.agent_runs(id) on delete cascade');
    expect(block).toContain('activity_space_id uuid not null references public.activity_spaces(id) on delete cascade');
    expect(block).toContain('seq integer not null');
    expect(block).toContain('unique (run_id, seq)');
    for (const kind of ['run_started', 'run_finished', 'tool_call', 'tool_result', 'step_transition', 'usage', 'verdict_sealed', 'failure', 'approval_stop', 'measurement_opened', 'measurement_closed']) {
      expect(block).toContain(`'${kind}'`);
    }
    for (const cls of ['balance', 'key', 'rate_limit', 'overloaded', 'provider', 'schema_violation', 'denied_by_policy', 'tool_error', 'timeout', 'unknown']) {
      expect(block).toContain(`'${cls}'`);
    }
    // No column invites a raw value or a model’s words into the log.
    expect(block).not.toMatch(/\braw\b/);
    expect(block).toContain('args_summary jsonb');
  });

  it('members read, nobody writes directly — the grants are explicit', () => {
    expect(sql).toContain('revoke all on table public.run_events from public, anon, authenticated');
    expect(sql).toContain('grant select on table public.run_events to authenticated');
    expect(sql).toContain('grant select, insert, update, delete on table public.run_events to service_role');
    expect(sql).toContain('using (public.is_activity_space_member(activity_space_id))');
    expect(sql).not.toContain('grant insert on table public.run_events to authenticated');
    expect(sql).not.toContain('grant update on table public.run_events to authenticated');
    expect(sql).not.toContain('grant delete on table public.run_events to authenticated');
  });

  it('measurement tokens: hash only, service role only, no policy for anyone else', () => {
    expect(sql).toContain('create table if not exists public.run_measurement_tokens');
    expect(sql).toContain('token_hash text not null');
    expect(sql).toContain('revoke all on table public.run_measurement_tokens from public, anon, authenticated');
    expect(sql).toContain('grant select, insert, update, delete on table public.run_measurement_tokens to service_role');
    expect(sql).not.toContain('grant select on table public.run_measurement_tokens to authenticated');
  });

  it('the Space’s log settings: three columns, checked values, column grants', () => {
    expect(sql).toContain("add column if not exists log_verbosity text not null default 'standard'");
    expect(sql).toContain('add column if not exists log_retention_days integer not null default 90');
    expect(sql).toContain('add column if not exists log_summary_notify boolean not null default true');
    expect(sql).toContain("check (log_verbosity in ('standard', 'detailed'))");
    expect(sql).toContain('check (log_retention_days in (30, 90, 180, 365))');
    expect(sql).toContain('grant select (log_verbosity, log_retention_days, log_summary_notify)');
  });

  it('settings change only through the owner-checked RPC', () => {
    expect(sql).toContain('create or replace function public.set_space_log_settings(');
    expect(sql).toContain('security definer');
    expect(sql).toContain('public.is_activity_space_owner(p_space_id)');
    expect(sql).toContain("errcode = '42501'");
    expect(sql).toContain('revoke all on function public.set_space_log_settings(uuid, text, integer, boolean) from public');
    expect(sql).toContain('grant execute on function public.set_space_log_settings(uuid, text, integer, boolean) to authenticated');
  });
});
