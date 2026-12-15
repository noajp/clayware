-- The database names the Portfolio as the Portfolio.
--
--   tables     strategies → portfolios, strategy_objects → portfolio_objects,
--              strategy_children → portfolio_children, strategy_members →
--              portfolio_members, strategy_comments → portfolio_comments
--   columns    strategy_id → portfolio_id wherever it is (intents, comments,
--              runs, files, memories, invitations, …), parent_/child_/
--              target_strategy_id, strategy_comment_id
--   the rest   functions, constraints, indexes, policies, triggers and types
--              whose name says strategy or initiative
--
-- Policies, constraints, defaults, indexes and triggers hold their tables
-- and functions by identity and follow the renames. What holds names as
-- text is rewritten here: the bodies of functions, the arguments of
-- triggers (alcon_internal.guard_last_scope_owner('strategy_id', …)) and the
-- commands of cron jobs. A name is rewritten only as a whole word, so a
-- parameter such as _strategy_id keeps its name, and so does a value: the
-- kinds 'strategy' and 'initiative' are not names of anything here. The
-- quoted word 'strategies' is also a Space noun key (space_nouns_valid), so
-- inside quotes it is rewritten only in the functions of v_quoted_tables.
-- p_strategy, which clients pass by name, becomes p_portfolio.
--
-- The app, the Edge Functions and the database are deployed apart. Until
-- they all use the new names, each renamed table keeps a view under its
-- former name, with its former column names, that reads and writes the
-- table under the caller's own rights (security_invoker), and each renamed
-- function a client may call keeps its former name as a function that calls
-- it. A later migration drops both.
--
-- After the rewrite, a function body or a trigger that still names a former
-- table, column or function stops the migration, and nothing of it is kept.
--
-- Guarded with to_regclass: preview branches replay supabase/migrations/ on
-- an EMPTY database, so the block no-ops when the base tables are missing.
create or replace function pg_temp.portfolio_name(p text) returns text
language sql immutable as $$
  select replace(replace(replace(replace(p, 'strategies', 'portfolios'), 'strategy', 'portfolio'),
                 'initiatives', 'portfolios'), 'initiative', 'portfolio')
$$;

-- Rewrites each whole word of p_words (former names) in p_text to its new
-- name. Inside single quotes too, except 'strategies' unless p_quoted_tables.
create or replace function pg_temp.portfolio_rewrite(p_text text, p_words text[], p_quoted_tables boolean)
returns text language plpgsql immutable as $$
declare
  w text;
  v text := p_text;
begin
  foreach w in array p_words loop
    if w = 'strategies' and not p_quoted_tables then
      v := regexp_replace(v, '(?<!'')\m' || w || '\M(?!'')', pg_temp.portfolio_name(w), 'g');
    else
      v := regexp_replace(v, '\m' || w || '\M', pg_temp.portfolio_name(w), 'g');
    end if;
  end loop;
  return v;
end
$$;

create or replace function pg_temp.portfolio_role(p oid) returns text language sql stable as $$
  select case when p = 0 then 'public' else quote_ident((select rolname from pg_roles where oid = p)) end
$$;

-- Replaces a function whose parameter names change: drops it (an object
-- that depends on it stops the migration) and creates p_def, with the same
-- rights to run it as before. Returns the new function.
create or replace function pg_temp.portfolio_redefine(p_oid oid, p_def text) returns oid
language plpgsql as $$
declare
  v_ns oid;
  v_name name;
  v_acl aclitem[];
  v_new regprocedure;
  g record;
begin
  select pronamespace, proname, coalesce(proacl, acldefault('f', proowner)) into v_ns, v_name, v_acl from pg_proc where oid = p_oid;
  execute format('drop function %s', p_oid::regprocedure);
  execute p_def;
  select oid::regprocedure into v_new from pg_proc where pronamespace = v_ns and proname = v_name order by oid desc limit 1;
  execute format('revoke all on function %s from public', v_new);
  for g in select grantee from aclexplode(v_acl) where privilege_type = 'EXECUTE' loop
    execute format('grant execute on function %s to %s', v_new, pg_temp.portfolio_role(g.grantee));
  end loop;
  return v_new::oid;
end
$$;

do $mig$
declare
  r record;
  rc record;
  v_new text;
  v_old text;
  v_words text[] := '{}';
  v_tables jsonb := '{}';    -- new table → former name
  v_columns jsonb := '{}';   -- new table → { new column → former name }
  v_def text;
  v_src text;
  v_cols text;
  v_left text;
  v_n int;
  -- Functions where the quoted word 'strategies' is the table's name.
  v_quoted_tables text[] := array['list_table_policies', 'guard_last_scope_owner'];
  -- Functions whose quoted 'strategies' is the Space noun key: never rewritten.
  v_noun_keys text[] := array['space_nouns_valid'];
  v_callable jsonb := '[]';
  v_rewritten oid[] := '{}';  -- functions to check once every name is final
begin
  if to_regclass('public.strategies') is null then
    raise notice 'strategies missing - skipping the Portfolio names (preview replay)';
    return;
  end if;
  if to_regclass('public.portfolios') is not null then
    raise exception 'public.portfolios already exists';
  end if;
  -- A new name already taken (a relation, index or sequence of the schema, a
  -- column beside the one renamed, a type or a function) stops it here, with
  -- the names, before anything is renamed.
  select string_agg(x, ', ') into v_left from (
    select c.relname || ' → ' || pg_temp.portfolio_name(c.relname) x from pg_class c
     where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'i', 'I', 'S', 'v', 'm')
       and c.relname ~ 'strateg|initiative'
       and exists (select 1 from pg_class o where o.relnamespace = c.relnamespace and o.relname = pg_temp.portfolio_name(c.relname))
    union all
    select c.relname || '.' || a.attname from pg_attribute a join pg_class c on c.oid = a.attrelid
     where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and a.attnum > 0 and not a.attisdropped
       and a.attname ~ 'strateg|initiative'
       and exists (select 1 from pg_attribute o where o.attrelid = a.attrelid and o.attname = pg_temp.portfolio_name(a.attname) and not o.attisdropped)
    union all
    select 'type ' || t.typname from pg_type t
     where t.typnamespace = 'public'::regnamespace and t.typname ~ 'strateg|initiative' and t.typtype in ('e', 'd', 'c')
       and exists (select 1 from pg_type o where o.typnamespace = t.typnamespace and o.typname = pg_temp.portfolio_name(t.typname))
    union all
    select 'function ' || n.nspname || '.' || p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname in ('public', 'alcon_internal', 'alcon_approach_internal') and p.proname ~ 'strateg|initiative'
       and exists (select 1 from pg_proc o where o.pronamespace = p.pronamespace and o.proname = pg_temp.portfolio_name(p.proname))
  ) taken;
  if v_left is not null then
    raise exception 'the new names are taken: %', v_left;
  end if;

  -- ── What a client may call under its former name, read before any rename ──
  for r in
    select p.oid, p.proname, pg_get_function_arguments(p.oid) as args, pg_get_function_identity_arguments(p.oid) as idargs,
           pg_get_function_result(p.oid) as result, p.proretset, p.prorettype, p.provolatile,
           coalesce(p.proargmodes::text[], '{}') as modes, p.pronargs, p.proacl::text[] as acl
      from pg_proc p
     where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and p.proname ~ 'strateg|initiative'
       and p.prorettype <> 'trigger'::regtype and p.provariadic = 0
       and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
  loop
    v_callable := v_callable || jsonb_build_object(
      'old', r.proname, 'args', r.args, 'idargs', r.idargs, 'result', r.result, 'set', r.proretset,
      'void', r.prorettype = 'void'::regtype, 'vol', r.provolatile, 'nargs', r.pronargs, 'acl', to_jsonb(r.acl));
  end loop;

  -- ── Tables ──
  for r in
    select c.relname from pg_class c
     where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and c.relname ~ 'strateg|initiative'
  loop
    v_new := pg_temp.portfolio_name(r.relname);
    execute format('alter table public.%I rename to %I', r.relname, v_new);
    v_tables := v_tables || jsonb_build_object(v_new, r.relname);
    v_words := v_words || r.relname::text;
  end loop;

  -- ── Columns ──
  for r in
    select c.relname, a.attname from pg_attribute a join pg_class c on c.oid = a.attrelid
     where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
       and a.attnum > 0 and not a.attisdropped and a.attname ~ 'strateg|initiative'
  loop
    v_new := pg_temp.portfolio_name(r.attname);
    execute format('alter table public.%I rename column %I to %I', r.relname, r.attname, v_new);
    v_columns := jsonb_set(v_columns, array[r.relname::text],
                           coalesce(v_columns->r.relname::text, '{}') || jsonb_build_object(v_new, r.attname));
    if not r.attname = any(v_words) then v_words := v_words || r.attname::text; end if;
  end loop;

  -- ── Constraints, then the indexes and sequences still named so ──
  for r in
    select con.conname, c.relname from pg_constraint con join pg_class c on c.oid = con.conrelid
     where c.relnamespace = 'public'::regnamespace and con.conname ~ 'strateg|initiative'
  loop
    execute format('alter table public.%I rename constraint %I to %I', r.relname, r.conname, pg_temp.portfolio_name(r.conname));
    v_words := v_words || r.conname::text;
  end loop;
  for r in
    select c.relname, c.relkind from pg_class c
     where c.relnamespace = 'public'::regnamespace and c.relkind in ('i', 'I', 'S') and c.relname ~ 'strateg|initiative'
  loop
    execute format(case when r.relkind = 'S' then 'alter sequence public.%I rename to %I' else 'alter index public.%I rename to %I' end,
                   r.relname, pg_temp.portfolio_name(r.relname));
    if not r.relname = any(v_words) then v_words := v_words || r.relname::text; end if;
  end loop;

  -- ── Policies and triggers ──
  for r in
    select pol.polname, c.relname from pg_policy pol join pg_class c on c.oid = pol.polrelid
     where c.relnamespace = 'public'::regnamespace and pol.polname ~ 'strateg|initiative'
  loop
    execute format('alter policy %I on public.%I rename to %I', r.polname, r.relname, pg_temp.portfolio_name(r.polname));
  end loop;
  for r in
    select t.tgname, c.relname from pg_trigger t join pg_class c on c.oid = t.tgrelid
     where c.relnamespace = 'public'::regnamespace and not t.tgisinternal and t.tgname ~ 'strateg|initiative'
  loop
    execute format('alter trigger %I on public.%I rename to %I', r.tgname, r.relname, pg_temp.portfolio_name(r.tgname));
    v_words := v_words || r.tgname::text;
  end loop;

  -- ── Types of their own (not a table's row type) ──
  for r in
    select t.typname from pg_type t
     where t.typnamespace = 'public'::regnamespace and t.typname ~ 'strateg|initiative'
       and t.typtype in ('e', 'd', 'c') and (t.typrelid = 0 or (select relkind from pg_class where oid = t.typrelid) = 'c')
  loop
    execute format('alter type public.%I rename to %I', r.typname, pg_temp.portfolio_name(r.typname));
    v_words := v_words || r.typname::text;
  end loop;

  -- ── Functions ──
  for r in
    select p.oid, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname in ('public', 'alcon_internal', 'alcon_approach_internal') and p.prokind in ('f', 'p')
       and p.proname ~ 'strateg|initiative'
       and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
  loop
    if exists (select 1 from pg_proc q where q.pronamespace = (select pronamespace from pg_proc where oid = r.oid)
                 and q.proname = pg_temp.portfolio_name(r.proname)) then
      raise exception 'a function named % already exists', pg_temp.portfolio_name(r.proname);
    end if;
    execute format('alter routine %s rename to %I', r.oid::regprocedure, pg_temp.portfolio_name(r.proname));
    if not r.proname = any(v_words) then v_words := v_words || r.proname::text; end if;
  end loop;

  -- A bare kind is a value, never a name to rewrite.
  if v_words && array['strategy', 'initiative', 'initiatives'] then
    raise exception 'an object is named strategy or initiative itself; rename it by hand';
  end if;
  -- Longest first, so strategy_comment_id is rewritten before strategy_comments.
  select array_agg(w order by length(w) desc, w) into v_words from (select distinct unnest(v_words) w) x;

  -- ── Function bodies ──
  -- A body may call a function whose returned columns are renamed only
  -- later in this loop, so bodies are checked once all of them are
  -- rewritten (below), not as each is created.
  set local check_function_bodies = off;
  for r in
    select p.oid, p.proname, p.prosrc, coalesce(p.proargnames, '{}') as argnames
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname in ('public', 'alcon_internal', 'alcon_approach_internal') and p.prokind in ('f', 'p')
       and p.prosqlbody is null and not (p.proname = any(v_noun_keys))
       and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
  loop
    v_src := pg_temp.portfolio_rewrite(r.prosrc, v_words, r.proname = any(v_quoted_tables));
    if v_src is distinct from r.prosrc then
      v_def := pg_get_functiondef(r.oid);
      if r.argnames && v_words then
        -- A parameter or a column it returns is named after a former name
        -- (returns table (strategy_id …)): the whole definition is rewritten.
        v_rewritten := v_rewritten || pg_temp.portfolio_redefine(r.oid, pg_temp.portfolio_rewrite(v_def, v_words, r.proname = any(v_quoted_tables)));
      else
        if position(r.prosrc in v_def) = 0 then
          raise exception 'function % cannot be rewritten: its body is not in its definition', r.oid::regprocedure;
        end if;
        execute replace(v_def, r.prosrc, v_src);
        v_rewritten := v_rewritten || r.oid;
      end if;
    end if;
  end loop;

  -- p_strategy, the parameter clients pass by name, becomes p_portfolio.
  for r in
    select p.oid from pg_proc p
     where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and 'p_strategy' = any(coalesce(p.proargnames, '{}'))
  loop
    v_rewritten := v_rewritten || pg_temp.portfolio_redefine(r.oid, regexp_replace(pg_get_functiondef(r.oid), '\mp_strategy\M', 'p_portfolio', 'g'));
  end loop;

  -- ── Trigger arguments ──
  for r in
    select t.tgname, c.relname, pg_get_triggerdef(t.oid) as def
      from pg_trigger t join pg_class c on c.oid = t.tgrelid
     where c.relnamespace = 'public'::regnamespace and not t.tgisinternal and t.tgnargs > 0
  loop
    v_def := pg_temp.portfolio_rewrite(r.def, v_words, true);
    if v_def is distinct from r.def then
      execute format('drop trigger %I on public.%I', r.tgname, r.relname);
      execute v_def;
    end if;
  end loop;

  -- Every name is final: each rewritten SQL function is created once more
  -- with its body checked, so one that reads a name that is not there
  -- stops the migration.
  set local check_function_bodies = on;
  for r in
    select p.oid from pg_proc p
     where p.oid = any(v_rewritten) and p.prolang = (select oid from pg_language where lanname = 'sql')
  loop
    execute pg_get_functiondef(r.oid);
  end loop;

  -- ── Cron jobs ──
  if to_regclass('cron.job') is not null then
    for r in select jobid, command from cron.job loop
      v_def := pg_temp.portfolio_rewrite(r.command, v_words, false);
      if v_def is distinct from r.command then
        perform cron.alter_job(r.jobid, command := v_def);
      end if;
    end loop;
  end if;

  -- ── The former names, while the deploys catch up: views ──
  for r in select key as tbl, value #>> '{}' as old from jsonb_each(v_tables) loop
    select string_agg(case when v_columns->r.tbl ? a.attname
                           then format('%I as %I', a.attname, v_columns->r.tbl->>a.attname::text)
                           else format('%I', a.attname) end, ', ' order by a.attnum)
      into v_cols
      from pg_attribute a where a.attrelid = format('public.%I', r.tbl)::regclass and a.attnum > 0 and not a.attisdropped;
    execute format('create view public.%I with (security_invoker = true) as select %s from public.%I', r.old, v_cols, r.tbl);
    for rc in
      select a.attname, pg_get_expr(d.adbin, d.adrelid) as expr
        from pg_attribute a join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
       where a.attrelid = format('public.%I', r.tbl)::regclass and a.attnum > 0 and not a.attisdropped and a.attgenerated = ''
    loop
      execute format('alter view public.%I alter column %I set default %s', r.old,
                     coalesce(v_columns->r.tbl->>rc.attname::text, rc.attname), rc.expr);
    end loop;
    for rc in
      select x.grantee, x.privilege_type
        from pg_class t, aclexplode(t.relacl) x
       where t.oid = format('public.%I', r.tbl)::regclass and x.grantee <> t.relowner
         and x.privilege_type in ('SELECT', 'INSERT', 'UPDATE', 'DELETE')
    loop
      execute format('grant %s on public.%I to %s', rc.privilege_type, r.old, pg_temp.portfolio_role(rc.grantee));
    end loop;
  end loop;

  -- ── … and functions under their former names ──
  for rc in select value as f from jsonb_array_elements(v_callable) loop
    select string_agg('$' || i, ', ' order by i) into v_cols from generate_series(1, (rc.f->>'nargs')::int) i;
    v_def := format('public.%I(%s)', pg_temp.portfolio_name(rc.f->>'old'), coalesce(v_cols, ''));
    execute format('create function public.%I(%s) returns %s language sql %s set search_path = '''' as %L',
      rc.f->>'old', rc.f->>'args', rc.f->>'result',
      case rc.f->>'vol' when 'i' then 'immutable' when 's' then 'stable' else 'volatile' end,
      case when (rc.f->>'set')::boolean or (rc.f->>'result') ~* '^table' then 'select * from ' || v_def
           else 'select ' || v_def end);
    execute format('revoke all on function public.%I(%s) from public', rc.f->>'old', rc.f->>'idargs');
    for r in
      select x.grantee from aclexplode(coalesce(
               (select array_agg(e)::aclitem[] from jsonb_array_elements_text(nullif(rc.f->'acl', 'null')) e),
               acldefault('f', (select relowner from pg_class where oid = 'public.portfolios'::regclass)))) x
    loop
      execute format('grant execute on function public.%I(%s) to %s', rc.f->>'old', rc.f->>'idargs', pg_temp.portfolio_role(r.grantee));
    end loop;
  end loop;

  -- ── Nothing names a former table, column or function any more ──
  select string_agg(p.oid::regprocedure::text, ', '), count(*) into v_left, v_n
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname in ('public', 'alcon_internal', 'alcon_approach_internal') and p.prokind in ('f', 'p')
     and p.prosqlbody is null and not (p.proname = any(v_noun_keys))
     and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
     and pg_temp.portfolio_rewrite(p.prosrc, v_words, p.proname = any(v_quoted_tables)) is distinct from p.prosrc;
  if v_n > 0 then
    raise exception 'still naming a former table, column or function: %', v_left;
  end if;
  select string_agg(t.tgname || ' on ' || c.relname, ', '), count(*) into v_left, v_n
    from pg_trigger t join pg_class c on c.oid = t.tgrelid
   where c.relnamespace = 'public'::regnamespace and not t.tgisinternal
     and pg_temp.portfolio_rewrite(pg_get_triggerdef(t.oid), v_words, true) is distinct from pg_get_triggerdef(t.oid);
  if v_n > 0 then
    raise exception 'a trigger still names a former table or column: %', v_left;
  end if;
  raise notice 'Portfolio names: % tables, % former names rewritten', (select count(*) from jsonb_object_keys(v_tables)), array_length(v_words, 1);
end
$mig$;

notify pgrst, 'reload schema';
