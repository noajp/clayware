-- P-29 growth loop, Stage 0 (ELE_ATHP-039): the two ledgers the loop
-- reads and writes. Design: athenya-parity/p29-growth-loop-design-20261203.md.
--
-- failure_modes — per-Space aggregation rows over the failure records
-- the system already seals (run_events failures, agent_runs
-- failure_detail, integration_drafts failure_class, credential_uses
-- test_failed, definition_tests fail verdicts). The automations tick's
-- aggregation pass is the only writer; a mode's state moves
-- open → addressed (a person, Stage 2) and addressed → regressed when
-- the same failure occurs again — "never the same failure twice" as a
-- mechanical fact, not a hope.
--
-- growth_events — the append-only growth ledger: what was learned,
-- when, from what. Stage 0 appends failure_mode_opened /
-- failure_mode_regressed from the aggregation pass; later stages add
-- corrections, candidates, memory promotions and autonomy changes.
--
-- failure_mode_cursors — one row per aggregation surface: the
-- (at, id) watermark the pass has counted up to, so re-running a tick
-- never double-counts (the outcomeCollector pattern, made explicit
-- because these source rows are other mechanisms' records and cannot
-- carry the marker themselves).
--
-- Both ledgers follow the run_outcomes house shape: Space members
-- read their own Space's rows; there are no write policies — the
-- service role (the tick, later the growth surfaces) is the only
-- writer. Guarded so a re-run, or an environment where the base
-- tables are absent, is a no-op with a notice.

do $$
begin
  if to_regclass('public.activity_spaces') is null then
    raise notice 'growth ledgers: activity_spaces missing, skipping';
    return;
  end if;

  create table if not exists public.failure_modes (
    id uuid primary key default gen_random_uuid(),
    activity_space_id uuid not null references public.activity_spaces(id) on delete cascade,
    surface text not null check (surface in (
      'run_event', 'failure_detail', 'draft', 'credential_test', 'definition_test', 'integration_test')),
    class text not null,
    subject_key text not null,
    occurrence_count integer not null default 0,
    first_seen_at timestamptz not null,
    last_seen_at timestamptz not null,
    sample_refs jsonb not null default '[]'::jsonb,
    state text not null default 'open' check (state in ('open', 'addressed', 'regressed')),
    addressed_by text,
    regression_test_id uuid,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (activity_space_id, surface, class, subject_key)
  );
  create index if not exists failure_modes_space_idx
    on public.failure_modes (activity_space_id, state, last_seen_at desc);

  create table if not exists public.growth_events (
    id uuid primary key default gen_random_uuid(),
    activity_space_id uuid not null references public.activity_spaces(id) on delete cascade,
    kind text not null check (kind in (
      'correction', 'failure_mode_opened', 'failure_mode_addressed', 'failure_mode_regressed',
      'candidate_opened', 'candidate_resolved', 'memory_promoted',
      'autonomy_promoted', 'autonomy_demoted', 'delegation_proposed')),
    subject_type text,
    subject_id text,
    source_ref text,
    detail jsonb not null default '{}'::jsonb,
    created_at timestamptz not null default now()
  );
  create index if not exists growth_events_space_idx
    on public.growth_events (activity_space_id, created_at desc);
  create index if not exists growth_events_subject_idx
    on public.growth_events (activity_space_id, subject_type, subject_id, created_at desc);

  create table if not exists public.failure_mode_cursors (
    surface text primary key,
    last_at timestamptz not null default 'epoch'::timestamptz,
    last_id text not null default ''
  );

  -- The regression-test link exists only where definition_tests does
  -- (it always does in production; the guard mirrors outcome_records'
  -- optional-FK pattern for partial environments).
  if to_regclass('public.definition_tests') is not null
     and not exists (
       select 1 from pg_constraint where conname = 'failure_modes_regression_test_fk'
     ) then
    alter table public.failure_modes
      add constraint failure_modes_regression_test_fk
      foreign key (regression_test_id) references public.definition_tests(id) on delete set null;
  end if;

  alter table public.failure_modes enable row level security;
  alter table public.growth_events enable row level security;
  alter table public.failure_mode_cursors enable row level security;

  drop policy if exists failure_modes_select on public.failure_modes;
  execute $p$
    create policy failure_modes_select on public.failure_modes
      for select to authenticated
      using (public.is_activity_space_member(activity_space_id))
  $p$;
  drop policy if exists growth_events_select on public.growth_events;
  execute $p$
    create policy growth_events_select on public.growth_events
      for select to authenticated
      using (public.is_activity_space_member(activity_space_id))
  $p$;
  -- failure_mode_cursors: no policy at all — a tick-internal watermark,
  -- read and written by the service role only.

  revoke all on table public.failure_modes from public, anon, authenticated;
  grant select on table public.failure_modes to authenticated;
  grant select, insert, update, delete on table public.failure_modes to service_role;

  revoke all on table public.growth_events from public, anon, authenticated;
  grant select on table public.growth_events to authenticated;
  grant select, insert, update, delete on table public.growth_events to service_role;

  revoke all on table public.failure_mode_cursors from public, anon, authenticated;
  grant select, insert, update, delete on table public.failure_mode_cursors to service_role;
end $$;
