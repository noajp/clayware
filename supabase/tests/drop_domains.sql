-- from: 20270219193512
-- to: 20270219193512
-- until: 20270401090000
-- Nothing of the database names a Domain any more. Run by run.sh.
set client_min_messages = warning;

select t.equal((select string_agg(p.oid::regprocedure::text, ', ') from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                 where n.nspname in ('public', 'alcon_internal')
                   and (p.prosrc ~* 'domain' or p.proname ~ 'domain' or pg_get_function_arguments(p.oid) ~ 'domain' or pg_get_function_result(p.oid) ~ 'domain')),
               null, 'functions');
select t.equal((select string_agg(table_name || '.' || column_name, ', ') from information_schema.columns
                 where table_schema = 'public' and (column_name ~ 'domain' or table_name ~ 'domain')), null, 'columns');
select t.equal((select string_agg(tablename || '.' || policyname, ', ') from pg_policies
                 where schemaname = 'public' and coalesce(qual, '') || coalesce(with_check, '') ~ 'domain'), null, 'policies');
select t.equal((select string_agg(conrelid::regclass || '.' || conname, ', ') from pg_constraint
                 where connamespace = 'public'::regnamespace and pg_get_constraintdef(oid) ~ 'domain'), null, 'constraints');
select t.equal((select string_agg(indexname, ', ') from pg_indexes where schemaname = 'public' and indexdef ~ 'domain'), null, 'indexes');
select t.equal((select string_agg(tgrelid::regclass || '.' || tgname, ', ') from pg_trigger
                 where not tgisinternal and pg_get_triggerdef(oid) ~ 'domain'), null, 'triggers');

-- The reads whose arguments or columns changed.
create function pg_temp.objects_of(p_who text, p_object text) returns text language sql as $$
  select t.ask(p_who, format('select string_agg(t.n((o->>''id'')::uuid), '', '' order by t.n((o->>''id'')::uuid))
                                from jsonb_array_elements(public.get_explorer_data(p_object_id => %L)::jsonb->''objects'') o', t.id(p_object)))
$$;
select t.equal(pg_temp.objects_of('space_member', 'o_open'), 'o_open', 'an Object of my Space');
select t.equal(pg_temp.objects_of('guest_object', 'o_open'), 'o_open', 'an Object I am a guest of');
select t.equal(pg_temp.objects_of('guest_object', 'o_nolead'), null, 'another of its Space');
select t.equal(pg_temp.objects_of('other_member', 'o_open'), null, 'an Object of another Space');
select t.equal(t.ask(w, format('select string_agg(t.n(id), '', '' order by t.n(id)) from public.space_attachments(%L)', t.id('s1'))), v, 'files shown to ' || w)
  from (values ('space_member', 'a_element, a_object, a_portfolio, a_private'), ('guest_object', 'a_element, a_portfolio'), ('other_member', null)) x(w, v);
select t.equal(t.ask(w, 'select count(*)::text from public.search_attachments(' || quote_literal(t.id('s1')) || ', ''Object'')'), v, 'files found by ' || w)
  from (values ('space_member', '1'), ('other_member', '0')) x(w, v);
select t.equal(t.ask('space_member', 'select count(*)::text from public.search_memories('''')'), '0', 'memories');
select t.equal(t.ask('space_member', format('select (count(*) > 0)::text from public.list_assignable_workers(p_space_id => %L)', t.id('s1'))), 'true', 'Workers of the Space');
select t.equal(t.ask('other_member', format('select string_agg(t.n(id), '','') from public.list_assignable_workers(p_space_id => %L) w where t.n(id) = ''worker lead''', t.id('s1'))), null, 'Workers of another Space');

-- Importing makes an Object in the Space.
select t.equal(t.try('space_member', format('select public.import_existing_work(%L, gen_random_uuid(), null, ''Imported'', ''[{"rowKey":"1","title":"One","status":"todo"}]'')', t.id('s1')),
                     'select t.n(activity_space_id) from public.objects where name = ''Imported'''), 's1', 'an import by a member');
select t.equal(t.try('other_member', format('select public.import_existing_work(%L, gen_random_uuid(), null, ''Imported'', ''[{"rowKey":"1","title":"One","status":"todo"}]'')', t.id('s1'))),
               'error 42501', 'and by someone else');

-- An Object made in a Space, moved, and one made in none.
select t.equal(t.try(w, format('insert into public.objects (name, activity_space_id) values (''Made'', %L)', t.id('s1'))), v, 'an Object made by ' || w)
  from (values ('space_member', '1'), ('guest_object', 'error 42501'), ('other_member', 'error 42501')) x(w, v);
select t.equal(t.try('space_member', 'insert into public.objects (name) values (''Made'')'), 'error 23502', 'an Object of no Space');
select t.equal(t.try(w, format('update public.objects set activity_space_id = %L where id = %L', t.id('s2'), t.id('o_open'))), v, 'moved by ' || w)
  from (values ('space_owner', '0'), ('object_owner', 'error 42501'), ('server', '1')) x(w, v);

-- Invitations, files, templates, Properties, boards and links of each kind.
select t.equal(t.try('object_owner', format('select public.invite_member(''object'', %L, %L, ''viewer'')', t.id('o_open'), t.id('outsider')),
                     'select role || '' '' || scope_name from public.membership_invitations'), 'viewer Open work', 'an invitation to an Object');
select t.equal(t.try('space_owner', format('select public.invite_member(''domain'', %L, %L)', t.id('o_open'), t.id('outsider'))), 'error 22023', 'and to a Domain');
select t.equal(t.try(w, format('insert into public.folders (activity_space_id, name, app, scope, is_root) values (%L, ''root'', ''files'', ''space'', true)', t.id('s1'))), v, 'the Space''s files, made by ' || w)
  from (values ('space_member', '1'), ('other_member', 'error 42501')) x(w, v);
select t.equal(t.try('space_member', format('insert into public.folders (activity_space_id, name, app, scope) values (%L, ''X'', ''files'', ''domain'')', t.id('s1'))), 'error 42501', 'files of a Domain');
select t.equal(t.try(w, format('insert into public.element_templates (activity_space_id, name) values (%L, ''T'')', t.id('s1'))), v, 'a template by ' || w)
  from (values ('space_owner', '1'), ('space_member', 'error 42501')) x(w, v);
select t.equal(t.try(w, format('insert into public.custom_columns (object_id, name, column_type) values (%L, ''P'', ''text'')', t.id('o_open'))), v, 'a Property by ' || w)
  from (values ('space_member', '1'), ('other_member', 'error 42501')) x(w, v);
select t.equal(t.try(w, format('insert into public.element_reactions (object_id, user_id, emoji) values (%L, %L, ''x'')', t.id('o_open'), t.id(w))), v, 'a reaction by ' || w)
  from (values ('space_member', '1'), ('other_member', 'error 42501')) x(w, v);
