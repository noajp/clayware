-- The Portfolio's Evaluation tab and Clay's Portfolio gap check are gone, and
-- with them the strategy-gap Edge Function that wrote strategy_gap_checks.
--
-- 1. sustainment_ai_budget(space) no longer adds strategy_gap_checks to the
--    month's spend; the rest of it is unchanged.
-- 2. strategy_gap_checks is dropped.
--
-- Guarded: preview branches replay this on an empty database.

do $$
begin
  if to_regclass('public.sustainment_ai_usage') is not null
     and to_regclass('public.note_ai_usage') is not null
     and to_regclass('public.agent_runs') is not null
     and to_regclass('public.activity_space_members') is not null
     and to_regclass('public.activity_spaces') is not null then
    execute $sql$
      create or replace function public.sustainment_ai_budget(p_space_id uuid)
      returns jsonb language plpgsql stable security definer set search_path = public as $f$
      declare
        v_since timestamptz := date_trunc('month', now() at time zone 'utc') at time zone 'utc';
        v_budget numeric;
        v_spent numeric;
      begin
        if (select auth.uid()) is null or not exists (
          select 1 from public.activity_space_members m
          where m.activity_space_id = p_space_id and m.user_id = (select auth.uid()) and m.role <> 'viewer'
        ) then
          raise exception 'Only a member of this Space who may work in it spends its AI budget.' using errcode = '42501';
        end if;
        select coalesce(s.ai_monthly_budget_usd, 20) into v_budget from public.activity_spaces s where s.id = p_space_id;
        select coalesce((select sum(cost_usd) from public.agent_runs where activity_space_id = p_space_id and created_at >= v_since), 0)
             + coalesce((select sum(cost_usd) from public.note_ai_usage where activity_space_id = p_space_id and created_at >= v_since), 0)
             + coalesce((select sum(cost_usd) from public.sustainment_ai_usage where activity_space_id = p_space_id and created_at >= v_since), 0)
          into v_spent;
        return jsonb_build_object('budget_usd', coalesce(v_budget, 20), 'spent_usd', v_spent);
      end
      $f$
    $sql$;
    execute 'revoke all on function public.sustainment_ai_budget(uuid) from public, anon';
    execute 'grant execute on function public.sustainment_ai_budget(uuid) to authenticated';
  else
    raise notice 'sustainment_ai_budget skipped: its tables are not present';
  end if;

  if to_regclass('public.strategy_gap_checks') is null then
    raise notice 'strategy_gap_checks drop skipped: not present';
    return;
  end if;
  execute 'drop table public.strategy_gap_checks';
end $$;
