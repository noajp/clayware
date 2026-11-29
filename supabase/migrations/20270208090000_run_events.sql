-- Run events: the mechanical action log (P-22).
--
-- What a run did, recorded by code — never by the model. Until now a
-- run's record was its steps (agent_run_steps), whose bodies are the
-- model's own account of its work, plus aggregates sealed onto the
-- run row at its finish. Nothing answered, from the record alone:
-- which tools ran, with what shape of arguments, in what order, at
-- what cost per call — so a test case's verdict could only ever rest
-- on a self-report. This migration lays down the log those questions
-- are answered from:
--
--   run_events      one row per mechanical fact: a run's start and
--                   finish, each tool call and its result (argument
--                   SUMMARY — key names, types, lengths, hashes;
--                   secret-shaped values dropped by the writing code,
--                   never stored), each step transition, each usage
--                   delta as it lands, the sealed verdict, each
--                   failure classed into a fixed vocabulary, each
--                   approval stop, and a measurement run's open and
--                   close. `seq` is monotonic within a run; the
--                   writer (the _shared/runEvents.ts of the Edge
--                   Functions) is the only writer, on the service
--                   role. Members of the run's Space read the log;
--                   nobody else reads it, and nobody writes it
--                   directly — there is no insert path but the code.
--   run_measurement_tokens
--                   a measurement run's capability token, as its
--                   sha-256 hash only (the beginMeasuredRun design:
--                   the token itself exists once, in the return to
--                   the caller who opened the run). Service role
--                   only — no policy, no grant, for anyone else.
--   activity_spaces.log_*
--                   the Space's log settings: verbosity (standard =
--                   argument summaries one level deep, detailed =
--                   two), retention in days (the automations tick
--                   sweeps past it; default 90), and whether the
--                   run-end summary reaches the Inbox. Changed only
--                   through set_space_log_settings, the owner's RPC
--                   (the heartbeat settings' pattern).
--
-- The grants are written out in full in this same migration — the
-- G4 lesson: a table whose privileges are not stated where it is
-- born fails silently in production, and the rollout reads the
-- privilege matrix back (has_table_privilege) before it trusts the
-- table.
--
-- Additive only: a new table, a token table, three columns, one RPC.
-- Nothing existing is altered in shape or behaviour; a database
-- without this migration simply has no log, and the writers degrade
-- to console errors the tick's health check surfaces.
--
-- Guarded for preview replay (the base schema lives outside this folder).
do $$
begin
  if to_regclass('public.activity_spaces') is null
     or to_regclass('public.agent_runs') is null
     or to_regprocedure('public.is_activity_space_member(uuid)') is null
     or to_regprocedure('public.is_activity_space_owner(uuid)') is null then
    raise notice 'run events skipped: activity_spaces, agent_runs, is_activity_space_member or is_activity_space_owner not present';
    return;
  end if;

  -- ── The log ──────────────────────────────────────────────────────
  create table if not exists public.run_events (
    id uuid primary key default gen_random_uuid(),
    run_id uuid not null references public.agent_runs(id) on delete cascade,
    activity_space_id uuid not null references public.activity_spaces(id) on delete cascade,
    seq integer not null,
    at timestamptz not null default now(),
    kind text not null check (kind in (
      'run_started', 'run_finished', 'tool_call', 'tool_result', 'step_transition',
      'usage', 'verdict_sealed', 'failure', 'approval_stop',
      'measurement_opened', 'measurement_closed')),
    tool_name text,
    args_summary jsonb,
    outcome text,
    error_class text check (error_class is null or error_class in (
      'balance', 'key', 'rate_limit', 'overloaded', 'provider',
      'schema_violation', 'denied_by_policy', 'tool_error', 'timeout', 'unknown')),
    duration_ms integer,
    payload jsonb,
    unique (run_id, seq)
  );
  create index if not exists run_events_run_idx
    on public.run_events (run_id, seq);
  create index if not exists run_events_space_idx
    on public.run_events (activity_space_id, at desc);
  create index if not exists run_events_kind_idx
    on public.run_events (kind, at desc);
  alter table public.run_events enable row level security;
  -- Members of the run's Space read its log. Writes are the service
  -- role's alone: no insert/update/delete grant, no write policy —
  -- a log a caller could edit would be worth nothing as evidence.
  revoke all on table public.run_events from public, anon, authenticated;
  grant select on table public.run_events to authenticated;
  grant select, insert, update, delete on table public.run_events to service_role;
  drop policy if exists run_events_select on public.run_events;
  create policy run_events_select on public.run_events
    for select to authenticated
    using (public.is_activity_space_member(activity_space_id));

  -- ── Measurement tokens (hash only, service role only) ────────────
  create table if not exists public.run_measurement_tokens (
    run_id uuid primary key references public.agent_runs(id) on delete cascade,
    token_hash text not null,
    created_at timestamptz not null default now()
  );
  alter table public.run_measurement_tokens enable row level security;
  revoke all on table public.run_measurement_tokens from public, anon, authenticated;
  grant select, insert, update, delete on table public.run_measurement_tokens to service_role;
  -- No policy: with RLS on and no policy written, only the service
  -- role (which bypasses RLS) ever touches this table.

  -- ── The Space's log settings ─────────────────────────────────────
  alter table public.activity_spaces add column if not exists log_verbosity text not null default 'standard';
  alter table public.activity_spaces add column if not exists log_retention_days integer not null default 90;
  alter table public.activity_spaces add column if not exists log_summary_notify boolean not null default true;
  alter table public.activity_spaces drop constraint if exists activity_spaces_log_verbosity_check;
  alter table public.activity_spaces add constraint activity_spaces_log_verbosity_check
    check (log_verbosity in ('standard', 'detailed'));
  alter table public.activity_spaces drop constraint if exists activity_spaces_log_retention_check;
  alter table public.activity_spaces add constraint activity_spaces_log_retention_check
    check (log_retention_days in (30, 90, 180, 365));
  grant select (log_verbosity, log_retention_days, log_summary_notify)
    on public.activity_spaces to authenticated;

  -- ── The one way the settings change ──────────────────────────────
  create or replace function public.set_space_log_settings(
    p_space_id uuid, p_verbosity text, p_retention_days integer, p_summary_notify boolean)
  returns boolean language plpgsql security definer set search_path = public as $f$
  begin
    if not public.is_activity_space_owner(p_space_id) then
      raise exception 'not allowed' using errcode = '42501';
    end if;
    if p_verbosity not in ('standard', 'detailed') then
      raise exception 'unknown log verbosity: %', p_verbosity;
    end if;
    if p_retention_days not in (30, 90, 180, 365) then
      raise exception 'unknown log retention: %', p_retention_days;
    end if;
    update public.activity_spaces set
      log_verbosity = p_verbosity,
      log_retention_days = p_retention_days,
      log_summary_notify = coalesce(p_summary_notify, true),
      updated_at = now()
    where id = p_space_id;
    if not found then raise exception 'space not found'; end if;
    return true;
  end
  $f$;
  revoke all on function public.set_space_log_settings(uuid, text, integer, boolean) from public;
  grant execute on function public.set_space_log_settings(uuid, text, integer, boolean) to authenticated;
end
$$;
