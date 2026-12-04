-- Private chat question tickets RLS + default empty `tried` (CUX-05):
-- 1. A copilot chat is private to its starter (`ai_sessions` is personal), so
--    question tickets filed from a `mode = 'copilot'` run must be readable ONLY
--    by that run's starter (`agent_runs.triggered_by = auth.uid()`), never by
--    other Space members. Non-copilot runs keep Space-member visibility.
-- 2. Chat ask_question does not require `tried`, so give `tried` default ''.
--
-- Guarded for preview replay (the base schema lives outside this folder).
do $$
begin
  if to_regclass('public.question_tickets') is null
     or to_regclass('public.agent_runs') is null
     or to_regprocedure('public.is_activity_space_member(uuid)') is null then
    raise notice 'question_tickets copilot RLS skipped: required tables or helper not present';
    return;
  end if;

  execute 'alter table public.question_tickets alter column tried set default ''''';

  execute 'drop policy if exists question_tickets_select on public.question_tickets';
  execute $ddl$
    create policy question_tickets_select on public.question_tickets
      for select to authenticated
      using (
        activity_space_id is not null
        and (
          exists (
            select 1 from public.agent_runs r
            where r.id = question_tickets.run_id
              and r.mode = 'copilot'
              and r.triggered_by = auth.uid()
          )
          or (
            public.is_activity_space_member(activity_space_id)
            and exists (
              select 1 from public.agent_runs r
              where r.id = question_tickets.run_id
                and r.mode <> 'copilot'
            )
          )
        )
      )
  $ddl$;
end
$$;
