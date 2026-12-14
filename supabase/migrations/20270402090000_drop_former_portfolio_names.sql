-- The former names of the Portfolio tables and functions go: the app, the
-- Edge Functions, the SDK and the ops scripts all use portfolios /
-- portfolio_* now.
--
--   views      each renamed table's view under its former name
--              (strategies, strategy_objects, …), which reads the table
--              under its new name
--   functions  each function under its former name that only calls the
--              function under its new name (my_strategy_roles,
--              set_strategy_member_role, user_can_see_strategy, …)
--
-- Only those are dropped: a view counts if it reads just the table its name
-- turns into, a function if its body is just the call of the function its
-- name turns into. Both go without cascade, so anything else built on a
-- former name stops the migration.
--
-- Guarded with to_regclass: preview branches replay supabase/migrations/ on
-- an EMPTY database, so the block no-ops when the tables are missing.
do $$
declare
  r record;
  v_views int := 0;
  v_functions int := 0;
begin
  if to_regclass('public.portfolios') is null then
    raise notice 'portfolios missing - skipping the former Portfolio names (preview replay)';
    return;
  end if;

  for r in
    select c.oid, c.relname,
           replace(replace(replace(replace(c.relname, 'strategies', 'portfolios'), 'strategy', 'portfolio'),
                   'initiatives', 'portfolios'), 'initiative', 'portfolio') as new_name
      from pg_class c
     where c.relnamespace = 'public'::regnamespace and c.relkind = 'v' and c.relname ~ 'strateg|initiative'
  loop
    if (select array_agg(distinct d.refobjid) from pg_rewrite w join pg_depend d on d.objid = w.oid
         where w.ev_class = r.oid and d.classid = 'pg_rewrite'::regclass and d.refclassid = 'pg_class'::regclass
           and d.refobjid <> r.oid)
       = array[to_regclass('public.' || r.new_name)::oid] then
      execute format('drop view public.%I', r.relname);
      v_views := v_views + 1;
    end if;
  end loop;

  for r in
    select p.oid, p.prosrc,
           replace(replace(replace(replace(p.proname, 'strategies', 'portfolios'), 'strategy', 'portfolio'),
                   'initiatives', 'portfolios'), 'initiative', 'portfolio') as new_name
      from pg_proc p
     where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and p.proname ~ 'strateg|initiative'
       and p.prolang = (select oid from pg_language where lanname = 'sql')
  loop
    if r.prosrc ~ ('^select (\* from )?public\.' || r.new_name || '\((\$[0-9]+(, )?)*\)$') then
      execute format('drop function %s', r.oid::regprocedure);
      v_functions := v_functions + 1;
    end if;
  end loop;

  raise notice 'former Portfolio names dropped: % views, % functions', v_views, v_functions;
end
$$;

notify pgrst, 'reload schema';
