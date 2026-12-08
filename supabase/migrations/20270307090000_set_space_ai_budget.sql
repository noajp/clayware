-- EVO-12: Space monthly AI budget RPC (`set_space_ai_budget`).
--
-- `activity_spaces.ai_monthly_budget_usd` already exists (default 20, NOT NULL),
-- and `set_space_log_settings` already handles log_verbosity / log_retention_days /
-- log_summary_notify (20270208100000_run_events.sql). This migration adds the
-- matching owner-only SECURITY DEFINER RPC for updating `ai_monthly_budget_usd`
-- from Settings › Space.

do $$
begin
  if to_regclass('public.activity_spaces') is null then
    return;
  end if;

  grant select (ai_monthly_budget_usd) on public.activity_spaces to authenticated;

  create or replace function public.set_space_ai_budget(
    p_space_id uuid,
    p_monthly_budget_usd numeric
  )
  returns numeric
  language plpgsql
  security definer
  set search_path = public
  as $f$
  declare
    v_budget numeric(10, 2);
  begin
    if not public.is_activity_space_owner(p_space_id) then
      raise exception 'not allowed' using errcode = '42501';
    end if;
    if p_monthly_budget_usd is null or p_monthly_budget_usd < 0 then
      raise exception 'monthly budget must be >= 0';
    end if;
    v_budget := round(p_monthly_budget_usd::numeric, 2);
    update public.activity_spaces
    set ai_monthly_budget_usd = v_budget,
        updated_at = now()
    where id = p_space_id;
    if not found then
      raise exception 'space not found';
    end if;
    return v_budget;
  end
  $f$;

  revoke all on function public.set_space_ai_budget(uuid, numeric) from public, anon;
  grant execute on function public.set_space_ai_budget(uuid, numeric) to authenticated;
end
$$;
