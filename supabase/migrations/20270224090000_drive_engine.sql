-- P-36 (ELE_ATHP-066): the continuous drive engine's ledger.
-- drive_states: one row per Space. A missing row means "running, never
-- scanned" — the engine is default ON, so absence is never OFF. The only
-- stop states are exhausted (the ledger ran dry; recorded, and the
-- engine returns to running when work appears) and stopped (a person
-- stopped it; stop_reason and stopped_by are the record).
-- agent_runs gains the drive's own bookkeeping: how many times the
-- drive has (re)dispatched a run, and when it last did.

do $$
begin
  if to_regclass('public.activity_spaces') is null then
    raise notice 'drive engine skipped: activity_spaces not present'; return;
  end if;

  create table if not exists public.drive_states (
    activity_space_id uuid primary key references public.activity_spaces(id) on delete cascade,
    enabled boolean not null default true,
    state text not null default 'running' check (state in ('running', 'exhausted', 'stopped')),
    stop_reason text,
    stopped_by uuid,
    last_scan_at timestamptz,
    last_pick_element_id uuid,
    updated_at timestamptz not null default now()
  );

  alter table public.agent_runs add column if not exists drive_attempts integer not null default 0;
  alter table public.agent_runs add column if not exists last_drive_at timestamptz;

  alter table public.drive_states enable row level security;

  drop policy if exists drive_states_select on public.drive_states;
  execute $p$
    create policy drive_states_select on public.drive_states
      for select to authenticated
      using (public.is_activity_space_member(activity_space_id))
  $p$;

  revoke all on table public.drive_states from public, anon, authenticated;
  grant select on table public.drive_states to authenticated;
  grant select, insert, update, delete on table public.drive_states to service_role;
end $$;
