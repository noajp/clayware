-- D3a / D4 preparation: treat awaiting_input (and awaiting_runs for D4) as open
-- run statuses in client cancel guard and unique open-run indexes.
-- Guarded for preview replay.
do $$
declare
  dup_count integer := 0;
begin
  if to_regclass('public.agent_runs') is null then
    raise notice '20270226090000_open_runs_awaiting_input skipped: agent_runs not present';
    return;
  end if;

  -- 1) Update agent_runs_guard_client() so signed-in users can cancel runs
  -- resting in awaiting_input (chat between messages / question rest) or
  -- awaiting_runs (D4 child-run wait), as well as the existing 4 open statuses.
  execute $sql$
    create or replace function public.agent_runs_guard_client()
     RETURNS trigger
     LANGUAGE plpgsql
     SECURITY DEFINER
     SET search_path TO 'public', 'pg_temp'
    AS $fn$
      begin
        if coalesce(auth.role(), '') <> 'authenticated' then
          return new;
        end if;
        if tg_op = 'INSERT' and new.status <> 'queued' then
          raise exception 'a run starts queued' using errcode = '42501';
        end if;
        if tg_op = 'UPDATE' then
          -- Its conversation was deleted: only the link to it goes.
          if new.ai_session_id is null and old.ai_session_id is not null
             and (to_jsonb(new) - 'ai_session_id') = (to_jsonb(old) - 'ai_session_id') then
            return new;
          end if;
          -- Its Worker was deleted: only that goes.
          if new.worker_id is null and old.worker_id is not null
             and (to_jsonb(new) - 'worker_id') = (to_jsonb(old) - 'worker_id') then
            return new;
          end if;
          if old.status not in ('queued', 'running', 'awaiting_approval', 'paused', 'awaiting_input', 'awaiting_runs') or new.status <> 'cancelled' then
            raise exception 'a run can only be cancelled from the app, while it is open' using errcode = '42501';
          end if;
          if (to_jsonb(new) - 'status' - 'finished_at') is distinct from (to_jsonb(old) - 'status' - 'finished_at') then
            raise exception 'cancelling a run changes nothing but its status' using errcode = '42501';
          end if;
          if old.triggered_by is distinct from auth.uid() and not public.user_can_manage_approval(old.element_id) then
            raise exception 'only who started a run, or who manages its Element, can cancel it' using errcode = '42501';
          end if;
        end if;
        return new;
      end
      $fn$
  $sql$;
  execute 'revoke execute on function public.agent_runs_guard_client() from public, anon, authenticated';

  -- 2) Rebuild agent_runs_one_open_per_element with awaiting_input included,
  -- only if no existing Element has >1 open run across the 5 statuses.
  select count(*) into dup_count
    from (
      select element_id
        from public.agent_runs
       where element_id is not null
         and status in ('queued', 'running', 'awaiting_approval', 'paused', 'awaiting_input')
       group by element_id
      having count(*) > 1
    ) dups;

  if dup_count > 0 then
    raise notice 'agent_runs_one_open_per_element rebuild skipped: % element(s) have >1 open run', dup_count;
  else
    execute 'drop index if exists public.agent_runs_one_open_per_element';
    execute $idx$
      create unique index agent_runs_one_open_per_element
        on public.agent_runs (element_id)
        where element_id is not null
          and status in ('queued', 'running', 'awaiting_approval', 'paused', 'awaiting_input')
    $idx$;
  end if;

  -- 3) Include awaiting_runs in agent_runs_one_open_per_session (D4 prep).
  if exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'agent_runs' and column_name = 'ai_session_id'
  ) then
    select count(*) into dup_count
      from (
        select ai_session_id
          from public.agent_runs
         where ai_session_id is not null
           and status in ('queued', 'running', 'awaiting_approval', 'paused', 'awaiting_input', 'awaiting_runs')
         group by ai_session_id
        having count(*) > 1
      ) sdups;

    if dup_count > 0 then
      raise notice 'agent_runs_one_open_per_session rebuild skipped: % session(s) have >1 open run', dup_count;
    else
      execute 'drop index if exists public.agent_runs_one_open_per_session';
      execute $sidx$
        create unique index agent_runs_one_open_per_session
          on public.agent_runs (ai_session_id)
          where ai_session_id is not null
            and status in ('queued', 'running', 'awaiting_approval', 'paused', 'awaiting_input', 'awaiting_runs')
      $sidx$;
    end if;
  end if;
end
$$;
