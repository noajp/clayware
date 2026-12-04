-- One-shot schedules (D11): allow scheduleWork with `runAt` (run_once=true),
-- targeting an existing Element (target_element_id), and linking back to the
-- chat run that created the automation (created_from_run_id) for D6 notices.
-- Guarded for preview replay: automations / elements may be absent.
do $$
begin
  if to_regclass('public.automations') is null then
    raise notice 'automations_run_once skipped: automations not present';
    return;
  end if;

  execute 'alter table public.automations add column if not exists run_once boolean not null default false';
  execute 'alter table public.automations add column if not exists created_from_run_id uuid';
  if to_regclass('public.elements') is not null then
    execute 'alter table public.automations add column if not exists target_element_id uuid references public.elements(id) on delete set null';
  else
    execute 'alter table public.automations add column if not exists target_element_id uuid';
  end if;
  execute 'create index if not exists automations_created_from_run_idx on public.automations (created_from_run_id) where created_from_run_id is not null';
end $$;
