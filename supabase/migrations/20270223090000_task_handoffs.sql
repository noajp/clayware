-- P-35 (ELE_ATHP-064): task_handoffs — the ledger of the no-completion-
-- without-a-successor mechanism. Every closing call records its handoff
-- here BEFORE the successor starts and BEFORE the caller's own close
-- lands; the row's state (recorded -> started -> closed, or failed)
-- shows exactly where a chain stands. A terminal close (the whole
-- program truly ends) records terminal_reason instead of a successor.
-- Design: _shared/handoff.ts (ATHP-022 dispatch layer).

do $$
begin
  if to_regclass('public.elements') is null then
    raise notice 'task_handoffs skipped: elements not present'; return;
  end if;

  create table if not exists public.task_handoffs (
    id uuid primary key default gen_random_uuid(),
    from_element_id uuid not null references public.elements(id) on delete cascade,
    to_element_id uuid references public.elements(id) on delete set null,
    next_spec jsonb,
    start_order text,
    context text,
    terminal_reason text,
    state text not null default 'recorded' check (state in ('recorded', 'started', 'closed', 'failed')),
    detail text,
    created_by text,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
  );
  create index if not exists task_handoffs_from_idx
    on public.task_handoffs (from_element_id, created_at desc);
  create index if not exists task_handoffs_state_idx
    on public.task_handoffs (state, created_at desc);

  alter table public.task_handoffs enable row level security;

  drop policy if exists task_handoffs_select on public.task_handoffs;
  execute $p$
    create policy task_handoffs_select on public.task_handoffs
      for select to authenticated
      using (exists (
        select 1 from public.elements e
        join public.objects o on o.id = e.object_id
        where e.id = from_element_id
          and o.activity_space_id is not null
          and public.is_activity_space_member(o.activity_space_id)
      ))
  $p$;

  revoke all on table public.task_handoffs from public, anon, authenticated;
  grant select on table public.task_handoffs to authenticated;
  grant select, insert, update, delete on table public.task_handoffs to service_role;
end $$;
