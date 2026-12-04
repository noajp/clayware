-- P-36 correction (owner, 2026-12-04 00:49): the drive is not a
-- default-on property of every Space — it is a mode engaged for a
-- long task. drive_engagements is that mode's ledger: one row per
-- engaged long task (its root Element), active for the task's
-- lifetime only, ended by ledger exhaustion, by the root reaching a
-- terminal status, or by a person stopping it (reason recorded).

do $$
begin
  if to_regclass('public.drive_states') is null then
    raise notice 'drive_engagements skipped: drive_states not present'; return;
  end if;

  create table if not exists public.drive_engagements (
    id uuid primary key default gen_random_uuid(),
    activity_space_id uuid not null references public.activity_spaces(id) on delete cascade,
    root_element_id uuid not null references public.elements(id) on delete cascade,
    state text not null default 'active' check (state in ('active', 'ended', 'stopped')),
    end_reason text,
    started_by uuid,
    created_at timestamptz not null default now(),
    ended_at timestamptz
  );
  create index if not exists drive_engagements_space_idx
    on public.drive_engagements (activity_space_id, state);
  create index if not exists drive_engagements_root_idx
    on public.drive_engagements (root_element_id, state);

  alter table public.drive_engagements enable row level security;

  drop policy if exists drive_engagements_select on public.drive_engagements;
  execute $p$
    create policy drive_engagements_select on public.drive_engagements
      for select to authenticated
      using (public.is_activity_space_member(activity_space_id))
  $p$;
  drop policy if exists drive_engagements_insert on public.drive_engagements;
  execute $p$
    create policy drive_engagements_insert on public.drive_engagements
      for insert to authenticated
      with check (public.is_activity_space_member(activity_space_id))
  $p$;
  drop policy if exists drive_engagements_update on public.drive_engagements;
  execute $p$
    create policy drive_engagements_update on public.drive_engagements
      for update to authenticated
      using (public.is_activity_space_member(activity_space_id))
      with check (public.is_activity_space_member(activity_space_id))
  $p$;

  revoke all on table public.drive_engagements from public, anon, authenticated;
  grant select, insert, update on table public.drive_engagements to authenticated;
  grant select, insert, update, delete on table public.drive_engagements to service_role;
end $$;
