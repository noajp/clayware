-- from: 20270219171253
-- to: 20270219171253
-- until: 20270219183026
-- Every write there is, tried by someone who only looks on: an Object's viewer
-- (outsider, of f_open, in no Domain) and a Domain's (guest_viewer, of d_open).
--
-- A row about the Object, its Element and its Portfolio is put in every table
-- that names one, as the server and without triggers or keys; then each table
-- is updated and deleted from as them, and each such row is written again as
-- theirs. What is not refused is named, and has to be in the list below. The
-- same rows are tried by a member of the Space, so a refusal says something.
-- Run by run.sh.
set client_min_messages = warning;

insert into public.objects (id, name, activity_space_id, user_id) values (t.id('f_open'), 'Free work', t.id('s1'), t.id('object_owner'));
insert into public.object_members (object_id, user_id, role) values (t.id('f_open'), t.id('object_owner'), 'owner'), (t.id('f_open'), t.id('outsider'), 'viewer');
insert into public.elements (id, title, object_id, status) values (t.id('fe_open'), 'Free one', t.id('f_open'), 'todo'), (t.id('fe_two'), 'Free two', t.id('f_open'), 'todo');
insert into public.strategies (id, name, created_by, vision_id, activity_space_id) values (t.id('p_free'), 'Free Portfolio', t.id('space_owner'), t.id('v_open'), t.id('s1'));
insert into public.strategy_objects (strategy_id, object_id) values (t.id('p_free'), t.id('f_open'));
insert into public.intents (id, strategy_id, kind, title, created_by) values (t.id('i_free'), t.id('p_free'), 'measure', 'Free', t.id('space_owner')), (t.id('i_open'), t.id('p_open'), 'measure', 'Open', t.id('space_owner'));

-- Any value goes in: what a row may hold is not what is asked here.
do $$
declare r record;
begin
  for r in select c.conrelid::regclass as tbl, c.conname from pg_constraint c
            where c.contype = 'c' and c.connamespace = 'public'::regnamespace loop
    execute format('alter table %s drop constraint %I', r.tbl, r.conname);
  end loop;
end $$;

create table t.placed (who text, tbl text, row jsonb);
create table t.unplaced (who text, tbl text, why text);
create table t.reached (who text, what text, tbl text, answer text);

-- One row of the table: what p_set says, its own defaults, and something that
-- fits where one is needed.
create procedure pg_temp.place(p_who text, p_table text, p_set jsonb) language plpgsql as $$
declare
  c record;
  v jsonb := '{}';
  v_row jsonb;
begin
  for c in select a.attname as name, format_type(a.atttypid, null) as type, a.attnotnull and a.attidentity = '' and not a.atthasdef as needed,
             coalesce(pg_get_expr(d.adbin, d.adrelid) like '%auth.uid%', false) as theirs
             from pg_attribute a left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum where a.attrelid = ('public.' || quote_ident(p_table))::regclass and a.attnum > 0 and not a.attisdropped and a.attgenerated = '' loop
    if p_set ? c.name then
      v := v || jsonb_build_object(c.name, p_set->c.name);
    elsif c.theirs then
      v := v || jsonb_build_object(c.name, t.id('object_owner'));
    elsif c.needed then
      v := v || jsonb_build_object(c.name, case
        when c.type = 'uuid' then to_jsonb(gen_random_uuid())
        when c.type like 'json%' then '{}'::jsonb
        when c.type like '%[]' then '[]'::jsonb
        when c.type in ('integer', 'bigint', 'numeric', 'real', 'double precision', 'smallint') then to_jsonb(1)
        when c.type = 'boolean' then to_jsonb(false)
        when c.type = 'date' then to_jsonb(current_date::text)
        when c.type like 'time%' then to_jsonb(now())
        else to_jsonb('x'::text) end);
    end if;
  end loop;
  set local session_replication_role = replica;
  execute format('insert into public.%1$I (%2$s) select %2$s from jsonb_populate_record(null::public.%1$I, $1) returning to_jsonb(%1$I.*)',
                 p_table, (select string_agg(quote_ident(k), ', ') from jsonb_object_keys(v) k)) into v_row using v;
  set local session_replication_role = origin;
  insert into t.placed values (p_who, p_table, v_row);
exception when others then
  insert into t.unplaced values (p_who, p_table, sqlerrm);
end $$;

-- A row in every table that names one of them, one per way of naming it.
create procedure pg_temp.surround(p_who text, p_object uuid, p_element uuid, p_other uuid, p_strategy uuid, p_intent uuid) language plpgsql as $$
declare
  v_by uuid := t.id('object_owner');
  v_refs jsonb := jsonb_build_object(
    'object_id', p_object, 'linked_object_id', p_object, 'blocker_object_id', p_object, 'blocked_object_id', t.id('o_nolead'),
    'element_id', p_element, 'from_element', p_element, 'to_element', p_other, 'strategy_id', p_strategy,
    'target_strategy_id', p_strategy, 'parent_strategy_id', p_strategy, 'child_strategy_id', p_strategy, 'intent_id', p_intent,
    'uploaded_by', v_by, 'created_by', v_by, 'author_id', v_by, 'triggered_by', v_by, 'added_by', v_by, 'linked_by', v_by, 'user_id', v_by, 'activity_space_id', t.id('s1'));
  v_parts jsonb;
  v_extra jsonb := jsonb_build_object(
    'agent_runs', '{"status": "done"}'::jsonb, 'folders', '{"app": "files", "scope": "object"}', 'notes', '{"type": "folder"}',
    'custom_columns', '{"column_type": "text"}', 'element_reactions', '{"emoji": "x"}', 'code_change_reviews', '{"verdict": "matches"}',
    'element_edges', '{"edge_type": "references"}', 'object_tabs', '{"tab_type": "summary"}', 'code_changes', '{"state": "open"}',
    'attachments', jsonb_build_object('deleted_at', now() - interval '40 days'));
  r record;
  v_set jsonb;
begin
  -- What names the Object, the Element or the Portfolio itself.
  for r in select c.relname::text as tbl, a.attname::text as col
             from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
            where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
              and a.attname in ('object_id', 'linked_object_id', 'blocker_object_id', 'element_id', 'from_element', 'strategy_id', 'target_strategy_id', 'parent_strategy_id', 'intent_id')
              and c.relname not in ('objects', 'elements', 'strategies', 'object_members', 'strategy_objects') loop
    select coalesce(jsonb_object_agg(a.attname, v_refs->a.attname::text), '{}') into v_set
      from pg_attribute a where a.attrelid = ('public.' || quote_ident(r.tbl))::regclass and a.attnum > 0 and not a.attisdropped
       and v_refs ? a.attname::text
       and (a.attname = r.col or a.attnotnull or a.attname in ('uploaded_by', 'created_by', 'author_id', 'triggered_by', 'added_by', 'linked_by', 'user_id', 'activity_space_id', 'to_element', 'blocked_object_id', 'child_strategy_id'));
    if r.tbl in ('workers', 'custom_columns') then v_set := v_set - 'activity_space_id' - 'user_id'; end if;
    if r.tbl = 'attachments' then v_set := v_set || jsonb_build_object('path', gen_random_uuid()); end if;
    call pg_temp.place(p_who, r.tbl, v_set || coalesce(v_extra->r.tbl, '{}'));
  end loop;
  foreach v_set in array array[jsonb_build_object('subject_kind', 'object', 'subject_id', p_object), jsonb_build_object('subject_kind', 'element', 'subject_id', p_element),
                               jsonb_build_object('subject_kind', 'initiative', 'subject_id', p_strategy)] loop
    call pg_temp.place(p_who, 'boards', v_set);
    call pg_temp.place(p_who, 'widgets', jsonb_build_object('origin_kind', v_set->'subject_kind', 'origin_id', v_set->'subject_id'));
  end loop;
  -- What names one of those rows.
  for r in select p.tbl as parent, p.row->>'id' as id, x.tbl, x.col
             from t.placed p
             join (values ('attachments', 'attachment_texts', 'attachment_id'), ('notes', 'note_contents', 'note_id'), ('agent_runs', 'agent_run_steps', 'run_id'),
                          ('code_changes', 'code_change_comments', 'code_change_id'), ('code_changes', 'code_change_reviews', 'code_change_id'),
                          ('custom_columns', 'custom_column_values', 'column_id'), ('custom_columns', 'custom_column_placements', 'column_id'),
                          ('widgets', 'widget_documents', 'widget_id')) x(parent, tbl, col) on x.parent = p.tbl
            where p.who = p_who loop
    v_parts := jsonb_build_object(r.col, r.id, 'author_id', v_by, 'user_id', v_by, 'created_by', v_by);
    if r.tbl in ('custom_column_values', 'custom_column_placements') then v_parts := v_parts || jsonb_build_object('object_id', p_object); end if;
    call pg_temp.place(p_who, r.tbl, v_parts || coalesce(v_extra->r.tbl, '{}'));
  end loop;
  for r in select b.row->>'id' as board, w.row->>'id' as widget from t.placed b join t.placed w on w.who = b.who and w.tbl = 'widgets' and w.row->>'origin_id' = b.row->>'subject_id'
            where b.who = p_who and b.tbl = 'boards' loop
    call pg_temp.place(p_who, 'board_placements', jsonb_build_object('board_id', r.board, 'widget_id', r.widget));
  end loop;
end $$;

create procedure pg_temp.sweep(p_who text, p_rows_of text) language plpgsql as $$
declare
  r record;
  v_col text;
  v text;
  v_row jsonb;
begin
  for r in select c.relname::text as tbl, c.oid from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' order by 1 loop
    select a.attname into v_col from pg_attribute a where a.attrelid = r.oid and a.attnum > 0 and not a.attisdropped and a.attgenerated = ''
       and has_column_privilege('authenticated', r.oid, a.attnum, 'update') order by a.attnum desc limit 1;
    if v_col is not null then
      v := t.try(p_who, format('update public.%I set %2$I = %2$I', r.tbl, v_col));
      if v not in ('0', 'error 42501') then insert into t.reached values (p_who, 'update', r.tbl, v); end if;
    end if;
    v := t.try(p_who, format('delete from public.%I', r.tbl));
    if v not in ('0', 'error 42501') then insert into t.reached values (p_who, 'delete', r.tbl, v); end if;
  end loop;
  for r in select tbl, row from t.placed where who = p_rows_of loop
    v_row := r.row;
    if v_row ? 'id' then v_row := v_row || jsonb_build_object('id', gen_random_uuid()); end if;
    select v_row || coalesce(jsonb_object_agg(k, t.id(p_who)), '{}') into v_row from jsonb_object_keys(v_row) k
     where k in ('uploaded_by', 'created_by', 'author_id', 'triggered_by', 'added_by', 'linked_by', 'user_id') and v_row->>k is not null;
    select string_agg(quote_ident(k), ', ') into v_col from jsonb_object_keys(v_row) k
      join pg_attribute a on a.attrelid = ('public.' || quote_ident(r.tbl))::regclass and a.attname = k and a.attidentity = '' and a.attgenerated = ''
     where has_column_privilege('authenticated', a.attrelid, a.attnum, 'insert');
    continue when v_col is null;
    v := t.try(p_who, format('insert into public.%1$I (%2$s) select %2$s from jsonb_populate_record(null::public.%1$I, %3$L)', r.tbl, v_col, v_row));
    if v <> 'error 42501' then insert into t.reached values (p_who, 'insert', r.tbl, v); end if;
  end loop;
end $$;

call pg_temp.surround('outsider', t.id('f_open'), t.id('fe_open'), t.id('fe_two'), t.id('p_free'), t.id('i_free'));
call pg_temp.surround('guest_viewer', t.id('o_open'), t.id('e_open'), t.id('e_approval'), t.id('p_open'), t.id('i_open'));
call pg_temp.sweep('outsider', 'outsider');
call pg_temp.sweep('guest_viewer', 'guest_viewer');
call pg_temp.sweep('object_owner', 'outsider');

create function pg_temp.reached(p_who text, p_what text) returns text language sql as $$
  select string_agg(distinct tbl, ' ' order by tbl) from t.reached where who = p_who and what = p_what
$$;
-- Only rows there already stand in the way of one.
select t.equal((select string_agg(distinct tbl, ' ' order by tbl) from t.unplaced), 'element_objects intents', 'what could not be placed');
select t.ok((select count(distinct tbl) > 60 from t.placed where who = 'outsider'), 'a row in every table that names one of them');
-- Theirs: their profile, their Worker, their own membership (leaving), a Note
-- and a Table of their own. element_edges is open to everyone signed in,
-- whoever they are; strategy_children and approach_contributions are refused
-- by a trigger before the policy is asked.
do $$
declare
  v_who text;
begin
  foreach v_who in array array['outsider', 'guest_viewer'] loop
    perform t.equal(pg_temp.reached(v_who, 'update'), 'element_edges profiles workers', 'updated by ' || v_who);
    perform t.equal(pg_temp.reached(v_who, 'delete'), case v_who when 'outsider' then 'element_edges object_members' else 'domain_members element_edges' end, 'deleted by ' || v_who);
    perform t.equal(pg_temp.reached(v_who, 'insert'), 'approach_contributions element_edges notes strategy_children tables', 'written by ' || v_who);
    perform t.equal((select string_agg(answer, ' ' order by answer) from t.reached where who = v_who and what = 'insert' and tbl in ('approach_contributions', 'strategy_children')), 'error 23514 error P0001', 'refused by a trigger');
  end loop;
  -- Who works in it does all of that.
  perform t.ok(string_to_array(pg_temp.reached('object_owner', 'insert'), ' ') @> array['attachments', 'attachment_texts', 'agent_artifacts', 'artifact_links', 'object_comments', 'object_milestones', 'widgets', 'boards', 'strategy_comments'], 'written by who works in it');
  perform t.ok(string_to_array(pg_temp.reached('object_owner', 'update'), ' ') @> array['attachments', 'attachment_texts', 'objects', 'widgets'], 'updated by who works in it');
  perform t.ok(string_to_array(pg_temp.reached('object_owner', 'delete'), ' ') @> array['attachments', 'attachment_texts', 'elements'], 'deleted by who works in it');
end $$;

-- One by one, with who may beside them: a file on each holder, someone else's
-- file put in the trash, its words, its bytes, and a run.
do $$
declare
  r record;
  v_object uuid; v_element uuid; v_strategy uuid; v_file uuid;
begin
  for r in select * from (values ('outsider', 'f_open', 'fe_open', 'p_free', 'object_owner'), ('guest_viewer', 'o_open', 'e_open', 'p_open', 'domain_member'),
                                 ('domain_viewer', 'o_open', 'e_open', null, 'domain_member')) x(viewer, o, e, p, works) loop
    v_object := t.id(r.o); v_element := t.id(r.e);
    select (row->>'id')::uuid into v_file from t.placed where who = case r.viewer when 'outsider' then 'outsider' else 'guest_viewer' end and tbl = 'attachments' and row->>'object_id' = v_object::text limit 1;
    perform t.equal(t.try(x.who, x.sql), case x.who when r.viewer then x.refused else x.allowed end, x.what || ' by ' || x.who)
      from (select w.who, q.* from (values (r.viewer), (r.works)) w(who) cross join lateral (values
        ('a file on the Object', format('insert into public.attachments (path, name, object_id) values (''q'', ''q'', %L)', v_object), 'error 42501', '1'),
        ('a file on the Element', format('insert into public.attachments (path, name, element_id) values (''q'', ''q'', %L)', v_element), 'error 42501', '1'),
        ('another''s file to the trash', format('update public.attachments set deleted_at = now() where id = %L', v_file), '0', '1'),
        ('its words', format('update public.attachment_texts set body = ''q'' where attachment_id = %L', v_file), '0', '1'),
        ('its words again', format('insert into public.attachment_texts (attachment_id, body) values (%L, ''q'') on conflict (attachment_id) do update set body = ''q''', v_file), 'error 42501', '1'),
        ('its bytes', format('insert into storage.objects (bucket_id, name, owner) values (''element-files'', ''object/%s/q'', %L)', v_object, t.id(w.who)), 'error 42501', '1'),
        ('a run', format('insert into public.agent_runs (element_id, triggered_by) values (%L, %L)', v_element, t.id(w.who)), 'error 42501', '1')
      ) q(what, sql, refused, allowed)) x;
    if r.p is not null then
      v_strategy := t.id(r.p);
      perform t.equal(t.try(x.who, x.sql), case x.who when r.viewer then 'error 42501' else '1' end, x.what || ' by ' || x.who)
        from (select w.who, q.* from (values (r.viewer), (r.works)) w(who) cross join lateral (values
          ('a file on the Portfolio', format('insert into public.attachments (path, name, strategy_id) values (''q'', ''q'', %L)', v_strategy)),
          ('its Portfolio''s bytes', format('insert into storage.objects (bucket_id, name, owner) values (''element-files'', ''strategy/%s/q'', %L)', v_strategy, t.id(w.who))),
          ('a Portfolio''s run', format('insert into public.agent_runs (strategy_id, triggered_by) values (%L, %L)', v_strategy, t.id(w.who)))
        ) q(what, sql)) x;
    end if;
  end loop;
end $$;
-- Read as before: the files, their words and the Portfolio.
select t.equal(t.ask('outsider', format('select (count(*) > 0)::text from public.attachments where object_id = %L', t.id('f_open'))), 'true', 'the files are shown');
select t.equal(t.ask('outsider', format('select (count(*) > 0)::text from public.attachment_texts x join public.attachments a on a.id = x.attachment_id where a.object_id = %L', t.id('f_open'))), 'true', 'and their words');
select t.equal(t.ask('outsider', format('select public.user_can_read_strategy(%1$L)::text || public.user_can_see_strategy(%1$L)::text', t.id('p_free'))), 'truefalse', 'the Portfolio is read, not worked on');
select t.equal(t.ask('space_member', format('select public.user_can_see_strategy(%L)::text', t.id('p_free'))), 'true', 'a member of its Space works on it');
