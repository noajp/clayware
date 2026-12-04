-- P-35 follow-up: the board/report tools run with the caller's JWT, so
-- task_handoffs also needs member-checked write policies — the first
-- production handoff (2026-12-04) started its successor correctly but
-- its ledger row was refused by RLS (select-only policy). A member of
-- the closing Element's Space may insert a handoff row for it and
-- advance its state; the service role keeps full access.

do $$
begin
  if to_regclass('public.task_handoffs') is null then
    raise notice 'task_handoffs write policies skipped: table not present'; return;
  end if;

  drop policy if exists task_handoffs_insert on public.task_handoffs;
  execute $p$
    create policy task_handoffs_insert on public.task_handoffs
      for insert to authenticated
      with check (exists (
        select 1 from public.elements e
        join public.objects o on o.id = e.object_id
        where e.id = from_element_id
          and o.activity_space_id is not null
          and public.is_activity_space_member(o.activity_space_id)
      ))
  $p$;
  drop policy if exists task_handoffs_update on public.task_handoffs;
  execute $p$
    create policy task_handoffs_update on public.task_handoffs
      for update to authenticated
      using (exists (
        select 1 from public.elements e
        join public.objects o on o.id = e.object_id
        where e.id = from_element_id
          and o.activity_space_id is not null
          and public.is_activity_space_member(o.activity_space_id)
      ))
      with check (exists (
        select 1 from public.elements e
        join public.objects o on o.id = e.object_id
        where e.id = from_element_id
          and o.activity_space_id is not null
          and public.is_activity_space_member(o.activity_space_id)
      ))
  $p$;

  grant insert, update on table public.task_handoffs to authenticated;
end $$;
