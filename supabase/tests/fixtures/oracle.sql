-- What the database answers to each person of fixtures/work.sql, to anon and
-- to the server: the rows every table shows, what the helper functions say
-- of every Object, Element, Portfolio and Note, which writes go through and
-- who is notified. t.capture('before') and t.capture('after') around a
-- migration, and t.differences() between the two.
set client_min_messages = error;

create function t.n(p_id uuid) returns text language sql stable security definer set search_path = '' as $$
  select coalesce((select name from t.names where id = p_id), p_id::text)
$$;

create function t.ns(p_ids jsonb) returns text language sql stable security definer set search_path = '' as $$
  select string_agg(t.n(x::uuid), '+' order by t.n(x::uuid)) from jsonb_array_elements_text(p_ids) x
$$;

-- Runs a query of one text value as that person; an error is an answer.
create function t.ask(p_who text, p_sql text) returns text language plpgsql as $$
declare
  v text;
begin
  if p_who = 'server' then
    perform set_config('request.jwt.claims', '', true);
  elsif p_who = 'anon' then
    perform set_config('request.jwt.claims', '{"role":"anon"}', true);
    set local role anon;
  else
    perform set_config('request.jwt.claims', json_build_object('sub', t.id(p_who), 'role', 'authenticated')::text, true);
    set local role authenticated;
  end if;
  begin
    execute p_sql into v;
  exception when others then
    v := 'error ' || sqlstate;
  end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return v;
end $$;

-- Runs a write as that person and takes it back: how many rows it touched
-- (or p_then's answer, read as the server while the write stands), or the
-- error that refused it.
create function t.try(p_who text, p_sql text, p_then text default null) returns text language plpgsql as $$
declare
  v_rows bigint;
  v text;
begin
  if p_who = 'server' then
    perform set_config('request.jwt.claims', '', true);
  elsif p_who = 'anon' then
    perform set_config('request.jwt.claims', '{"role":"anon"}', true);
    set local role anon;
  else
    perform set_config('request.jwt.claims', json_build_object('sub', t.id(p_who), 'role', 'authenticated')::text, true);
    set local role authenticated;
  end if;
  begin
    execute p_sql;
    get diagnostics v_rows = row_count;
    v := v_rows::text;
    if p_then is not null then
      reset role;
      execute p_then into v;
    end if;
    raise exception using errcode = 'TT000', message = coalesce(v, '(nothing)');
  exception
    when sqlstate 'TT000' then v := sqlerrm;
    when others then v := 'error ' || sqlstate;
  end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return v;
end $$;

create table t.answers (label text, who text, question text, answer text);
create table t.told_before (id uuid primary key);

create function t.capture(p_label text) returns void language plpgsql as $$
declare
  v_who text;
  v_table record;
  v_objects text[] := array['o_open', 'o_private', 'o_shared', 'o_archived', 'o_nolead', 'o_other'];
  v_elements text[] := array['e_open', 'e_private', 'e_shared', 'e_archived', 'e_nolead', 'e_other', 'e_multi', 'e_linked',
                             'e_personal', 'e_owned', 'e_approval', 'e_approval_private'];
  v_told text;
  o text; e text; s text; d text; p text; f text;
begin
  create temp table got (who text, question text, answer text) on commit drop;
  delete from t.told_before;
  insert into t.told_before select id from public.notifications;
  v_told := 'select string_agg(t.n(recipient_id) || '' '' || kind, '', '' order by t.n(recipient_id), kind) from public.notifications
              where id not in (select id from t.told_before)';

  foreach v_who in array (select array_agg(name order by name) || array['anon', 'server'] from t.people) loop
    -- The rows each table shows.
    for v_table in
      select c.relname, (select string_agg(case when a.atttypid = 'uuid'::regtype then format('t.n(%I)', a.attname) else format('%I::text', a.attname) end,
                                           ' || ''/'' || ' order by k.ord)
                           from pg_index i, unnest(i.indkey) with ordinality k(attnum, ord)
                           join pg_attribute a on a.attnum = k.attnum
                          where i.indrelid = c.oid and i.indisprimary and a.attrelid = c.oid) as key
        from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' order by c.relname
    loop
      if v_table.key is not null then
        insert into got values (v_who, 'rows of ' || v_table.relname,
          t.ask(v_who, format('select string_agg(k, '', '' order by k) from (select %s as k from public.%I) x', v_table.key, v_table.relname)));
      end if;
    end loop;

    foreach o in array v_objects loop
      foreach f in array array['public.user_can_see_object(%L)', 'public.user_can_read_object(%L)', 'alcon_internal.user_manages_object(%L)'] loop
        insert into got values (v_who, format(f, o), t.ask(v_who, 'select (' || format(f, t.id(o)) || ')::text'));
      end loop;
      insert into got values
        (v_who, 'user_manages_scope_as ' || o, t.ask(v_who, format('select alcon_internal.user_manages_scope_as(auth.uid(), ''object'', %L)::text', t.id(o)))),
        (v_who, 'update object ' || o, t.try(v_who, format('update public.objects set color = ''x'' where id = %L', t.id(o)))),
        (v_who, 'archive by update ' || o, t.try(v_who, format('update public.objects set archived_at = case when archived_at is null then now() end where id = %L', t.id(o)))),
        (v_who, 'archive_object ' || o, t.try(v_who, format('select public.archive_object(%L)', t.id(o)))),
        (v_who, 'restore_object ' || o, t.try(v_who, format('select public.restore_object(%L)', t.id(o)))),
        (v_who, 'delete object ' || o, t.try(v_who, format('delete from public.objects where id = %L', t.id(o)))),
        (v_who, 'move to d_open ' || o, t.try(v_who, format('update public.objects set domain_id = %L where id = %L', t.id('d_open'), t.id(o)))),
        (v_who, 'move to d_other ' || o, t.try(v_who, format('update public.objects set domain_id = %L where id = %L', t.id('d_other'), t.id(o)))),
        (v_who, 'take out of Domain ' || o, t.try(v_who, format('update public.objects set domain_id = null where id = %L', t.id(o)))),
        (v_who, 'rename prefix ' || o, t.try(v_who, format('select public.rename_object_prefix(%L, ''OPE'')', t.id(o)))),
        (v_who, 'join ' || o, t.try(v_who, format('insert into public.object_members (object_id, user_id, role) values (%L, %L, ''member'')', t.id(o), t.id(v_who)))),
        (v_who, 'remove members ' || o, t.try(v_who, format('delete from public.object_members where object_id = %L', t.id(o)))),
        (v_who, 'link Domain ' || o, t.try(v_who, format('insert into public.object_domains (object_id, domain_id) values (%L, %L)', t.id(o), t.id('d_open')))),
        (v_who, 'link Portfolio ' || o, t.try(v_who, format('insert into public.strategy_objects (strategy_id, object_id) values (%L, %L)', t.id('p_open'), t.id(o)))),
        (v_who, 'add Element ' || o, t.try(v_who, format('insert into public.elements (title, object_id) values (''New'', %L)', t.id(o)))),
        (v_who, 'add own Element ' || o, t.try(v_who, format('insert into public.elements (title, object_id, owner_id) values (''New'', %L, %L)', t.id(o), t.id(v_who)))),
        (v_who, 'attach to ' || o, t.try(v_who, format('insert into public.attachments (path, name, object_id) values (''z'', ''z'', %L)', t.id(o)))),
        (v_who, 'invite to ' || o, t.try(v_who, format('select public.invite_member(''object'', %L, %L)', t.id(o), t.id('outsider')))),
        (v_who, 'get_explorer_data of ' || o, t.ask(v_who, format(
          'select string_agg(x, '', '' order by x) from (select t.n((ob->>''id'')::uuid) || ''>'' || coalesce(t.n((el->>''id'')::uuid), '''') || '' '' || coalesce(t.ns(el->''objectIds''), '''') as x
             from jsonb_array_elements(public.get_explorer_data(null, %L)::jsonb->''objects'') ob left join lateral jsonb_array_elements(ob->''elements'') el on true) q', t.id(o))));
      foreach s in array array['s1', 's2'] loop
        insert into got values
          (v_who, format('work_import_object_in_space %s %s', o, s), t.ask(v_who, format('select alcon_internal.work_import_object_in_space(%L, %L)::text', t.id(o), t.id(s)))),
          (v_who, format('user_owns_worker_fields %s %s', o, s), case when v_who in ('anon', 'server') then null else
            t.ask('server', format('select set_config(''request.jwt.claims'', %L, true) is not null and alcon_internal.user_owns_worker_fields(null, %L, %L) and true',
              json_build_object('sub', t.id(v_who))::text, t.id(o), t.id(s))) end);
      end loop;
      if v_who = 'server' then
        insert into got values
          (v_who, 'object_home_space ' || o, t.ask(v_who, format('select t.n(alcon_internal.object_home_space(%L))', t.id(o)))),
          (v_who, 'object_in_space s1 ' || o, t.ask(v_who, format('select alcon_internal.object_in_space(%L, %L)::text', t.id(o), t.id('s1')))),
          (v_who, 'object_in_space s2 ' || o, t.ask(v_who, format('select alcon_internal.object_in_space(%L, %L)::text', t.id(o), t.id('s2'))));
      end if;
      if v_who not in ('anon', 'server') then
        insert into got values
          (v_who, 'object as: see ' || o, t.ask('server', format('select alcon_internal.user_can_see_object_as(%L, %L)::text', t.id(o), t.id(v_who)))),
          (v_who, 'object as: read ' || o, t.ask('server', format('select alcon_internal.user_can_read_object_as(%L, %L)::text', t.id(o), t.id(v_who))));
      end if;
    end loop;

    foreach e in array v_elements loop
      foreach f in array array['public.user_can_see_element(%L)', 'public.user_can_read_element(%L)',
                               'public.user_can_manage_approval(%L)', 'public.user_can_decide_approval(%L)'] loop
        insert into got values (v_who, format(f, e), t.ask(v_who, 'select (' || format(f, t.id(e)) || ')::text'));
      end loop;
      insert into got values
        (v_who, 'update element ' || e, t.try(v_who, format('update public.elements set color = ''x'' where id = %L', t.id(e)))),
        (v_who, 'finish element ' || e, t.try(v_who, format('update public.elements set status = ''done'' where id = %L', t.id(e)), v_told)),
        (v_who, 'approve element ' || e, t.try(v_who, format('update public.elements set approval_state = ''approved'' where id = %L', t.id(e)))),
        (v_who, 'move element to o_open ' || e, t.try(v_who, format('update public.elements set object_id = %L where id = %L', t.id('o_open'), t.id(e)))),
        (v_who, 'delete element ' || e, t.try(v_who, format('delete from public.elements where id = %L', t.id(e)))),
        (v_who, 'comment on ' || e, t.try(v_who, format('insert into public.element_comments (element_id, author_id, author_name, content) values (%L, %L, ''X'', ''Hi'')', t.id(e), t.id(v_who)), v_told)),
        (v_who, 'run ' || e, t.try(v_who, format('insert into public.agent_runs (element_id, triggered_by) values (%L, %L)', t.id(e), t.id(v_who)),
                                   'select string_agg(coalesce(t.n(activity_space_id), ''-''), '','') from public.agent_runs where status = ''queued''')),
        (v_who, 'Elements Workers ' || e, t.ask(v_who, format('select string_agg(t.n(w.id), '', '' order by t.n(w.id)) from public.workers w where public.worker_assignable(w.id, %L)', t.id(e))));
      foreach s in array array['s1', 's2'] loop
        insert into got values (v_who, format('coordination_element_in_space %s %s', e, s),
          t.ask(v_who, format('select public.coordination_element_in_space(%L, %L)::text', t.id(e), t.id(s))));
      end loop;
      if v_who = 'server' then
        insert into got values (v_who, 'element_space ' || e, t.ask(v_who, format('select t.n(public.element_space(%L))', t.id(e))));
      end if;
      if v_who not in ('anon', 'server') then
        insert into got values
          (v_who, 'element as: see ' || e, t.ask('server', format('select alcon_internal.user_can_see_element_as(%L, %L)::text', t.id(e), t.id(v_who)))),
          (v_who, 'element as: read ' || e, t.ask('server', format('select alcon_internal.user_can_read_element_as(%L, %L)::text', t.id(e), t.id(v_who))));
      end if;
    end loop;

    foreach p in array array['p_open', 'p_private', 'p_other'] loop
      insert into got values
        (v_who, 'see portfolio ' || p, t.ask(v_who, format('select public.user_can_see_strategy(%L)::text', t.id(p)))),
        (v_who, 'read portfolio ' || p, t.ask(v_who, format('select public.user_can_read_strategy(%L)::text', t.id(p)))),
        (v_who, 'update portfolio ' || p, t.try(v_who, format('update public.strategies set description = ''x'' where id = %L', t.id(p))));
    end loop;
    foreach p in array array['n_open', 'n_private', 'n_element'] loop
      insert into got values
        (v_who, 'see note ' || p, t.ask(v_who, format('select public.user_can_see_note(%L)::text', t.id(p)))),
        (v_who, 'update note ' || p, t.try(v_who, format('update public.notes set name = ''x'' where id = %L', t.id(p))));
    end loop;

    foreach s in array array['s1', 's2'] loop
      insert into got values
        (v_who, 'get_now_work elements ' || s, t.ask(v_who, format('select string_agg(t.n((x->>''id'')::uuid) || '' '' || coalesce(t.ns(x->''objectIds''), ''''), '', '' order by t.n((x->>''id'')::uuid)) from jsonb_array_elements(public.get_now_work(%L)->''elements'') x', t.id(s)))),
        (v_who, 'get_now_work objects ' || s, t.ask(v_who, format('select string_agg(t.n((x->>''id'')::uuid) || '' '' || coalesce(x->>''domain_id'', ''-''), '', '' order by t.n((x->>''id'')::uuid)) from jsonb_array_elements(public.get_now_work(%L)->''objects'') x', t.id(s)))),
        (v_who, 'get_now_work workers ' || s, t.ask(v_who, format('select string_agg(t.n((x->>''id'')::uuid), '', '' order by t.n((x->>''id'')::uuid)) from jsonb_array_elements(public.get_now_work(%L)->''workers'') x', t.id(s)))),
        (v_who, 'space_attachments ' || s, t.ask(v_who, format('select string_agg(t.n(id) || '' '' || coalesce(domain_id::text, ''-''), '', '' order by t.n(id)) from public.space_attachments(%L)', t.id(s)))),
        (v_who, 'list_assignable_workers ' || s, t.ask(v_who, format('select string_agg(t.n(id), '', '' order by t.n(id)) from public.list_assignable_workers(%L)', t.id(s))));
      if v_who not in ('anon', 'server') then
        insert into got values (v_who, 'worker_in_space ' || s, t.ask('server', format(
          'select string_agg(t.n(w.id), '', '' order by t.n(w.id)) from public.workers w where w.user_id = %L and alcon_internal.worker_in_space(w.id, %L)', t.id(v_who), t.id(s))));
      end if;
    end loop;
    foreach d in array array['d_open', 'd_private', 'd_other'] loop
      insert into got values
        (v_who, 'get_explorer_data ' || d, t.ask(v_who, format(
          'select string_agg(x, '', '' order by x) from (select t.n((ob->>''id'')::uuid) || ''>'' || coalesce(t.n((el->>''id'')::uuid), '''') as x
             from jsonb_array_elements(public.get_explorer_data(%L)::jsonb->''objects'') ob left join lateral jsonb_array_elements(ob->''elements'') el on true) q', t.id(d)))),
        -- The prefix a new Object gets says which Space it was counted in.
        (v_who, 'add Object ' || d, t.try(v_who, format('insert into public.objects (name, domain_id) values (''Open work'', %L)', t.id(d)),
          'select string_agg(prefix, '','' order by prefix) from public.objects where name = ''Open work'' and id <> t.id(''o_open'')')),
        (v_who, 'add Object and read it back ' || d, t.try(v_who, format('insert into public.objects (name, domain_id) values (''Read back'', %L) returning id', t.id(d)))),
        (v_who, 'update Domain ' || d, t.try(v_who, format('update public.domains set color = ''x'' where id = %L', t.id(d)))),
        (v_who, 'delete Domain ' || d, t.try(v_who, format('delete from public.domains where id = %L', t.id(d)))),
        (v_who, 'move Domain to s2 ' || d, t.try(v_who, format('update public.domains set activity_space_id = %L where id = %L', t.id('s2'), t.id(d))));
    end loop;
    insert into got values
      (v_who, 'get_explorer_data all', t.ask(v_who,
        'select string_agg(x, '', '' order by x) from (select t.n((ob->>''id'')::uuid) || ''>'' || coalesce(t.n((el->>''id'')::uuid), '''') as x
           from jsonb_array_elements(public.get_explorer_data()::jsonb->''objects'') ob left join lateral jsonb_array_elements(ob->''elements'') el on true) q')),
      (v_who, 'get_explorer_data roots', t.ask(v_who, 'select (public.get_explorer_data()::jsonb->''rootElements'')::text')),
      (v_who, 'get_my_elements', t.ask(v_who,
        'select string_agg(t.n((x->>''id'')::uuid) || '' '' || coalesce(t.ns(x->''objectIds''), ''''), '', '' order by t.n((x->>''id'')::uuid)) from jsonb_array_elements(public.get_my_elements()->''elements'') x'));
  end loop;

  insert into got values ('server', 'due soon', t.try('server', 'select public.generate_due_soon_notifications()', v_told));
  insert into t.answers select p_label, who, question, answer from got;
  drop table got;
end $$;

-- What is answered otherwise after than before.
create function t.differences() returns table (who text, question text, before text, after text) language sql as $$
  select coalesce(b.who, a.who), coalesce(b.question, a.question), b.answer, a.answer
    from (select * from t.answers where label = 'before') b
    full join (select * from t.answers where label = 'after') a on a.who = b.who and a.question = b.question
   where a.answer is distinct from b.answer or a.who is null or b.who is null
   order by 2, 1
$$;

-- Nothing is, but for the questions that match p_except.
create function t.same(p_except text default '^$') returns void language plpgsql as $$
declare
  r record;
  v_count int := 0;
begin
  for r in select * from t.differences() d where d.question !~ p_except loop
    v_count := v_count + 1;
    if v_count <= 20 then
      raise warning '% to %: was %, is %', r.question, r.who, coalesce(r.before, '(nothing)'), coalesce(r.after, '(nothing)');
    end if;
  end loop;
  if v_count > 0 then raise exception '% answers differ from before', v_count; end if;
end $$;

create function t.ok(p_is boolean, p_what text) returns void language plpgsql as $$
begin
  if p_is is not true then raise exception 'not so: %', p_what; end if;
end $$;
create function t.equal(p_got text, p_want text, p_what text) returns void language plpgsql as $$
begin
  if p_got is distinct from p_want then
    raise exception '%: expected %, got %', p_what, coalesce(p_want, '(nothing)'), coalesce(p_got, '(nothing)');
  end if;
end $$;
