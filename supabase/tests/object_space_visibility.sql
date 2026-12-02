-- from: 20270219131907
-- to: 20270219145749
-- An Object in no Domain is its Space's: seen by its members, managed by its
-- own owners and the Space's, and its Space is known wherever one is asked
-- for. An Element under another one is not listed. Run by run.sh.
set client_min_messages = warning;

create function pg_temp.who(p_sql text) returns text language sql as $$
  select string_agg(name, ' ' order by name) from (select name from t.people union all select 'anon') p where t.ask(name, p_sql) = 'true'
$$;
create function pg_temp.who_can(p_sql text) returns text language sql as $$
  select string_agg(name, ' ' order by name) from (select name from t.people union all select 'anon') p where t.try(name, p_sql) = '1'
$$;
create function pg_temp.s1() returns text language sql as $$ select 'both_spaces domain_admin domain_member domain_owner domain_viewer lead object_owner space_member space_owner vision_member' $$;

-- Made by a member of the Space, with a Space and no Domain, and read back.
select t.equal(pg_temp.who_can(format('insert into public.objects (name, activity_space_id) values (''New'', %L) returning id', t.id('s1'))), pg_temp.s1(), 'who makes an Object in s1');
select t.equal(t.try('space_member', format('insert into public.objects (name, activity_space_id) values (''New'', %L)', t.id('s1')),
                     'select t.n(user_id) || '' '' || (select string_agg(t.n(m.user_id) || '' '' || m.role, '','') from public.object_members m where m.object_id = o.id) from public.objects o where name = ''New'''),
               'space_member space_member owner', 'who made it owns it');
select t.equal(t.try('space_member', 'insert into public.objects (name) values (''New'')'), 'error 23502', 'neither a Domain nor a Space');
select t.equal(t.try('other_owner', format('insert into public.objects (name, domain_id, activity_space_id) values (''New'', %L, %L)', t.id('d_private'), t.id('s2'))), 'error 42501', 'in a Domain that is not theirs, with their own Space');
-- A prefix is counted in the Space, in a Domain or not.
select t.equal(t.try('space_member', format('insert into public.objects (name, activity_space_id) values (''Unled work'', %L)', t.id('s1')),
                     'select prefix from public.objects where name = ''Unled work'' and domain_id is null'),
               (select prefix || '2' from public.objects where id = t.id('o_nolead')), 'the prefix is taken in s1');
select t.equal(t.try('other_member', format('insert into public.objects (name, activity_space_id) values (''Unled work'', %L)', t.id('s2')),
                     'select prefix from public.objects where name = ''Unled work'' and domain_id is null'),
               (select prefix from public.objects where id = t.id('o_nolead')), 'and free in s2');

-- The rows: one Object of s1 in no Domain, with someone outside as a member,
-- one nobody is a member of, one of s2, one in no Space.
insert into public.objects (id, name, activity_space_id, user_id) values
  (t.id('f_open'), 'Free work', t.id('s1'), t.id('object_owner')),
  (t.id('f_bare'), 'Bare work', t.id('s1'), null),
  (t.id('f_other'), 'Free other', t.id('s2'), t.id('other_owner')),
  (t.id('f_none'), 'In no Space', null, t.id('outsider'));
insert into public.object_members (object_id, user_id, role) values
  (t.id('f_open'), t.id('object_owner'), 'owner'), (t.id('f_open'), t.id('guest_object'), 'member'), (t.id('f_open'), t.id('space_member'), 'member');
insert into public.domains (id, name, activity_space_id, user_id) values (t.id('d_nospace'), 'No Space', null, t.id('object_owner'));
insert into public.domain_members (domain_id, user_id, role) values (t.id('d_nospace'), t.id('object_owner'), 'owner') on conflict do nothing;
insert into t.names values (t.id('d_nospace'), 'd_nospace');
update public.objects set lead_id = (select id from public.workers where user_id = t.id('lead') and object_id is null limit 1) where id = t.id('f_open');
insert into public.elements (id, title, object_id, status, due_date, is_approval) values
  (t.id('fe_open'), 'Free one', t.id('f_open'), 'todo', current_date + 2, false),
  (t.id('fe_approval'), 'Free approval', t.id('f_open'), 'todo', null, true),
  (t.id('fe_bare'), 'Bare one', t.id('f_bare'), 'todo', null, false),
  (t.id('fe_other'), 'Free other one', t.id('f_other'), 'todo', null, false);
insert into public.element_assignees (element_id, worker_id, role)
select t.id('fe_open'), id, 'assignee' from public.workers where user_id = t.id('domain_member') and object_id is null;
insert into public.notes (id, type, name, created_by, linked_object_id) values (t.id('fn'), 'folder', 'Free note', t.id('object_owner'), t.id('f_open'));
insert into public.attachments (id, path, name, uploaded_by, element_id, object_id) values
  (t.id('fa_element'), 'f/1', 'On it', t.id('object_owner'), t.id('fe_open'), null), (t.id('fa_object'), 'f/2', 'On it', t.id('object_owner'), null, t.id('f_open'));
insert into public.agent_runs (id, element_id, status, triggered_by) values (t.id('fr'), t.id('fe_open'), 'done', t.id('object_owner'));
insert into public.code_changes (id, element_id, repo, number, url, linked_by) values (t.id('fc'), t.id('fe_open'), 'x/y', 9, 'https://github.com/x/y/pull/9', t.id('object_owner'));
insert into public.workers (id, type, name, object_id) values (t.id('fw'), 'ai_agent', 'Free AI', t.id('f_open'));
insert into t.names select t.id(n), n from unnest(array['f_open','f_bare','f_other','f_none','fe_open','fe_approval','fe_bare','fe_other','fn','fa_element','fa_object','fr','fc','fw']) n;

-- Seen and read by the Space and its members; by nobody of another Space and
-- by no Domain's guest.
create function pg_temp.seen() returns text language sql as $$
  select string_agg(x, ' ' order by x) from (select unnest(string_to_array(pg_temp.s1(), ' ')) union all select 'guest_object') q(x)
$$;
do $$
declare
  f text;
begin
  foreach f in array array['public.user_can_see_object(%L)', 'public.user_can_read_object(%L)'] loop
    perform t.equal(pg_temp.who('select (' || format(f, t.id('f_open')) || ')::text'), pg_temp.seen(), f);
    perform t.equal(pg_temp.who('select (' || format(f, t.id('f_bare')) || ')::text'), pg_temp.s1(), f || ' of f_bare');
    perform t.equal(pg_temp.who('select (' || format(f, t.id('f_other')) || ')::text'), 'both_spaces other_member other_owner', f || ' of f_other');
    perform t.equal(pg_temp.who('select (' || format(f, t.id('f_none')) || ')::text'), null, f || ' of f_none');
  end loop;
  foreach f in array array['objects f_open', 'elements fe_open', 'element_objects fe_open', 'element_assignees fe_open', 'attachments fa_element',
                           'attachments fa_object', 'agent_runs fr', 'workers fw', 'code_changes fc', 'notes fn'] loop
    perform t.equal(pg_temp.who(format('select (count(*) > 0)::text from public.%I where %I = %L', split_part(f, ' ', 1),
                      case split_part(f, ' ', 1) when 'element_objects' then 'element_id' when 'element_assignees' then 'element_id' else 'id' end,
                      t.id(split_part(f, ' ', 2)))),
                    pg_temp.seen(), 'who is shown ' || f);
  end loop;
  -- As a set, one by one, and asked by the server for someone, the same.
  perform t.ok(not exists (select 1 from t.people p, public.objects o
     where t.ask(p.name, format('select (%L = any (array(select alcon_internal.my_readable_object_ids())))::text', o.id))
           is distinct from t.ask(p.name, format('select public.user_can_read_object(%L)::text', o.id))
        or t.ask(p.name, format('select (%L = any (array(select alcon_internal.visible_object_ids())))::text', o.id))
           is distinct from t.ask(p.name, format('select public.user_can_read_object(%L)::text', o.id))
        or alcon_internal.user_can_see_object_as(o.id, p.id)::text is distinct from t.ask(p.name, format('select public.user_can_see_object(%L)::text', o.id))
        or alcon_internal.user_can_read_object_as(o.id, p.id)::text is distinct from t.ask(p.name, format('select public.user_can_read_object(%L)::text', o.id))), 'the helpers agree');
end $$;
select t.equal(pg_temp.who(format('select (count(*) = 3)::text from public.object_members where object_id = %L', t.id('f_open'))), 'guest_object object_owner space_member space_owner', 'who is shown its members');
-- Objects in Domains are not opened by any of it.
select t.equal(pg_temp.who(format('select public.user_can_read_object(%L)::text', t.id('o_private'))), 'domain_owner guest_private', 'who reads a private Domain''s Object');
select t.equal(pg_temp.who(format('select public.user_can_see_object(%L)::text', t.id('o_nolead'))),
               'both_spaces domain_admin domain_member domain_owner lead object_owner space_member space_owner vision_member', 'a Domain''s viewer is still one');

-- Work in it: anyone who sees it; the Object itself, its members.
select t.equal(pg_temp.who_can(format('insert into public.elements (title, object_id) values (''New'', %L) returning id', t.id('f_open'))), pg_temp.seen(), 'who adds an Element');
select t.equal(pg_temp.who_can(format('update public.elements set color = ''x'' where id = %L', t.id('fe_open'))), pg_temp.seen(), 'who edits an Element');
select t.equal(pg_temp.who_can(format('update public.objects set color = ''x'' where id = %L', t.id('f_open'))), 'guest_object object_owner space_member', 'who edits the Object');
select t.equal(pg_temp.who_can(format('update public.objects set domain_id = %L where id = %L', t.id('d_open'), t.id('f_open'))), null, 'who puts it in a Domain without managing both');
-- Nor does a Domain carry it out of its Space: that is moving it between
-- Spaces, for who owns both. Into one of its own Space, who manages both.
do $$
declare
  into_domain text := 'update public.objects set domain_id = %L where id = ' || quote_literal(t.id('f_open'));
  where_it_is text := format('select coalesce(t.n(domain_id), ''-'') || '' '' || t.n(activity_space_id) from public.objects where id = %L', t.id('f_open'));
begin
  insert into public.domain_members (domain_id, user_id, role) values
    (t.id('d_other'), t.id('object_owner'), 'admin'), (t.id('d_other'), t.id('space_owner'), 'admin'), (t.id('d_open'), t.id('object_owner'), 'admin');
  insert into public.object_members (object_id, user_id, role) values (t.id('f_open'), t.id('space_owner'), 'admin');
  perform t.equal(t.try('object_owner', format('update public.objects set activity_space_id = %L where id = %L', t.id('s2'), t.id('f_open'))), 'error 42501', 'written into another Space by a member');
  perform t.equal(t.try('object_owner', format(into_domain, t.id('d_other'))), 'error 42501', 'put in a Domain of another Space by a member who manages it');
  perform t.equal(t.try('object_owner', format('update public.objects set domain_id = %L, activity_space_id = %L where id = %L', t.id('d_other'), t.id('s1'), t.id('f_open'))), 'error 42501', 'saying the Space it was in');
  perform t.equal(t.try('object_owner', format(into_domain, t.id('d_nospace'))), 'error 42501', 'put in a Domain without a Space');
  perform t.equal(t.try('space_owner', format(into_domain, t.id('d_other'))), 'error 42501', 'put there by the owner of one Space');
  perform t.equal(t.try('object_owner', format(into_domain, t.id('d_open')), where_it_is), 'd_open s1', 'put in a Domain of its Space');
  insert into public.activity_space_members (activity_space_id, user_id, role) values (t.id('s2'), t.id('space_owner'), 'owner');
  perform t.equal(t.try('space_owner', format(into_domain, t.id('d_other')), where_it_is), 'd_other s2', 'put there by the owner of both');
  perform t.equal(t.try('server', format(into_domain, t.id('d_other')), where_it_is), 'd_other s2', 'put there by the server');
  delete from public.activity_space_members where activity_space_id = t.id('s2') and user_id = t.id('space_owner');
  delete from public.object_members where object_id = t.id('f_open') and user_id = t.id('space_owner');
  delete from public.domain_members where (domain_id, user_id) in ((t.id('d_other'), t.id('object_owner')), (t.id('d_other'), t.id('space_owner')), (t.id('d_open'), t.id('object_owner')));
end $$;

-- Managed by its owners and admins and the Space's owners.
select t.equal(pg_temp.who(format('select alcon_internal.user_manages_object(%L)::text', t.id('f_open'))), 'object_owner space_owner', 'who manages it');
select t.equal(pg_temp.who(format('select alcon_internal.user_manages_object(%L)::text', t.id('f_bare'))), 'space_owner', 'who manages one without members');
select t.equal(pg_temp.who(format('select alcon_internal.user_manages_object(%L)::text', t.id('f_none'))), null, 'who manages one in no Space');
select t.equal(pg_temp.who_can(format('select public.archive_object(%L)', t.id('f_open'))), 'object_owner space_owner', 'who archives it');
select t.equal(pg_temp.who_can(format('delete from public.objects where id = %L', t.id('f_open'))), 'object_owner space_owner', 'who deletes it');
select t.equal(pg_temp.who_can(format('select public.invite_member(''object'', %L, %L)', t.id('f_open'), t.id('other_member'))), 'object_owner space_owner', 'who invites to it');
select t.equal(pg_temp.who_can(format('delete from public.object_members where object_id = %L and user_id = %L', t.id('f_open'), t.id('guest_object'))), 'guest_object object_owner space_owner', 'who removes a member');
select t.equal(t.try('space_owner', format('delete from public.object_members where object_id = %L and user_id = %L', t.id('f_open'), t.id('object_owner')),
                     format('select t.n(user_id) from public.object_members where object_id = %L and role = ''owner''', t.id('f_open'))), 'space_owner', 'a Space owner who removes the last owner takes over');
select t.equal(pg_temp.who(format('select public.user_can_manage_approval(%L)::text', t.id('fe_approval'))), 'object_owner space_owner', 'who manages its approvals');
select t.equal(pg_temp.who_can(format('update public.elements set approval_state = ''approved'' where id = %L', t.id('fe_approval'))), 'object_owner space_owner', 'who approves');
select t.equal(t.try('space_member', format('update public.elements set approval_state = ''approved'' where id = %L', t.id('fe_approval'))), 'error 42501', 'a member does not approve');
select t.equal(t.try('anon', format('delete from public.object_members where object_id = %L', t.id('f_open'))), 'error 42501', 'signed out, no one is removed');

-- Its Space, wherever one is asked for.
select t.equal(t.n(alcon_internal.object_home_space(t.id('f_open'))), 's1', 'object_home_space');
select t.equal(t.n(public.element_space(t.id('fe_open'))), 's1', 'element_space');
select t.ok(alcon_internal.object_in_space(t.id('f_open'), t.id('s1')) and not alcon_internal.object_in_space(t.id('f_open'), t.id('s2')), 'object_in_space');
select t.ok(alcon_internal.worker_in_space(t.id('fw'), t.id('s1')) and not alcon_internal.worker_in_space(t.id('fw'), t.id('s2')), 'worker_in_space');
select t.equal((select t.n(activity_space_id) from public.agent_runs where id = t.id('fr')), 's1', 'a run is stamped with the Space');
select t.equal((select t.n(activity_space_id) from public.code_changes where id = t.id('fc')), 's1', 'a code change is stamped with the Space');
select t.equal(pg_temp.who(format('select public.coordination_element_in_space(%L, %L)::text', t.id('fe_open'), t.id('s1'))), pg_temp.seen(), 'coordination_element_in_space');
select t.equal(pg_temp.who(format('select alcon_internal.work_import_object_in_space(%L, %L)::text', t.id('f_open'), t.id('s1'))), pg_temp.s1(), 'work_import_object_in_space');
select t.equal(t.ask('space_member', format('select string_agg(t.n(id), '' '' order by t.n(id)) from public.space_attachments(%L) where object_id = %L or element_object_id = %L', t.id('s1'), t.id('f_open'), t.id('f_open'))), 'fa_element fa_object', 'space_attachments');
select t.equal(t.ask('other_member', format('select string_agg(t.n(id), '' '' order by t.n(id)) from public.space_attachments(%L) where object_id = %L', t.id('s1'), t.id('f_open'))), null, 'space_attachments of another Space');
select t.equal(t.ask('space_member', format('select string_agg(t.n((x->>''id'')::uuid), '' '' order by t.n((x->>''id'')::uuid)) from jsonb_array_elements(public.get_now_work(%L)->''elements'') x where x->>''object_id'' = %L', t.id('s1'), t.id('f_open'))), 'fe_approval fe_open', 'get_now_work');
select t.equal(t.ask('space_member', format('select (worker_assignable is true)::text from public.worker_assignable(%L, %L)', (select id from public.workers where user_id = t.id('domain_member') and object_id is null limit 1), t.id('fe_open'))), 'true', 'a member of the Space is assignable');
select t.equal(t.ask('space_member', format('select (worker_assignable is true)::text from public.worker_assignable(%L, %L)', (select id from public.workers where user_id = t.id('other_member') and object_id is null limit 1), t.id('fe_open'))), 'false', 'someone of another Space is not');
select t.equal(t.try('object_owner', format('select public.rename_object_prefix(%L, %L)', t.id('f_open'), (select prefix from public.objects where id = t.id('o_open')))), 'error 23505', 'a prefix of the Space is taken');
select t.equal(t.try('object_owner', format('select public.rename_object_prefix(%L, ''OTH'')', t.id('f_open'))), '1', 'another is not');
do $$
begin
  insert into public.workflow_templates (id, key, version, name, purpose, steps) values (t.id('wt'), 'k', 1, 'T', 'P', '[]');
  perform t.equal(t.try('server', format('insert into public.workflow_deployments (activity_space_id, template_id, name, object_id, created_by) values (%L, %L, ''D'', %L, %L)', t.id('s1'), t.id('wt'), t.id('f_open'), t.id('space_owner'))), '1', 'a deployment on an Object of the Space');
  perform t.ok(t.try('server', format('insert into public.workflow_deployments (activity_space_id, template_id, name, object_id, created_by) values (%L, %L, ''D'', %L, %L)', t.id('s2'), t.id('wt'), t.id('f_open'), t.id('other_owner'))) like 'error%', 'not of another');
end $$;

-- Told: the Object's owners and admins and its lead; without any, the Space's
-- owners. Never who cannot see it.
insert into t.told_before select id from public.notifications on conflict do nothing;
create function pg_temp.told() returns text language sql as $$
  select 'select string_agg(t.n(recipient_id) || '' '' || kind, '', '' order by t.n(recipient_id)) from public.notifications where id not in (select id from t.told_before)'
$$;
select t.equal(t.try('space_member', format('update public.elements set status = ''done'' where id = %L', t.id('fe_open')), pg_temp.told()),
               'domain_member status_change, lead status_change, object_owner status_change', 'told that it is done');
select t.equal(t.try('object_owner', format('update public.elements set status = ''blocked'' where id = %L', t.id('fe_open')), pg_temp.told()),
               'domain_member status_change, lead status_change', 'told that it is blocked, but not who did it');
select t.equal(t.try('space_member', format('insert into public.element_comments (element_id, author_id, author_name, content) values (%L, %L, ''X'', ''Hi'')', t.id('fe_open'), t.id('space_member')), pg_temp.told()),
               'domain_member comment, lead comment, object_owner comment', 'told of a comment');
select t.equal(t.try('space_member', format('update public.elements set status = ''done'' where id = %L', t.id('fe_bare')), pg_temp.told()),
               'space_owner status_change', 'one nobody is a member of: the Space''s owners');
select t.equal(t.try('space_member', format('update public.elements set status = ''done'' where id = %L', t.id('e_open')), pg_temp.told()),
               'domain_member status_change, domain_owner status_change', 'in a Domain: its owner, and not the lead');
select t.equal(t.try('server', 'select public.generate_due_soon_notifications()', pg_temp.told() || format(' and element_id = %L', t.id('fe_open'))), 'domain_member due_soon', 'told that it is due');

-- A Portfolio and an Object of different Spaces are not linked.
select t.equal(t.try('space_member', format('insert into public.strategy_objects (strategy_id, object_id) values (%L, %L)', t.id('p_open'), t.id('f_other'))), 'error 42501', 'who may not link is told that first');
do $$
begin
  insert into public.activity_space_members (activity_space_id, user_id, role) values (t.id('s2'), t.id('space_owner'), 'member');
  perform t.equal(t.try('space_owner', format('insert into public.strategy_objects (strategy_id, object_id) values (%L, %L)', t.id('p_open'), t.id('f_other'))), 'error 23514', 'a link across Spaces');
  delete from public.activity_space_members where activity_space_id = t.id('s2') and user_id = t.id('space_owner');
end $$;
select t.equal(t.try('server', format('insert into public.strategy_objects (strategy_id, object_id) values (%L, %L)', t.id('p_other'), t.id('o_open'))), 'error 23514', 'nor by the server');
select t.equal(t.try('space_owner', format('insert into public.strategy_objects (strategy_id, object_id) values (%L, %L)', t.id('p_open'), t.id('f_open'))), '1', 'a link within the Space');
select t.equal(t.try('server', format('insert into public.strategy_objects (strategy_id, object_id) values (%L, %L)', t.id('p_open'), t.id('f_none'))), '1', 'a link of an Object whose Space is not known');

-- get_space_explorer_data: the Space's Objects with their Elements, as the
-- caller may read them; the same Objects and Elements get_explorer_data shows
-- of it.
create function pg_temp.explorer(p_space text) returns text language sql as $$
  select format('select string_agg(x, '' '' order by x) from (
    select t.n((ob->>''id'')::uuid) || ''>'' || coalesce(t.n((el->>''id'')::uuid), '''') as x
      from jsonb_array_elements(public.get_space_explorer_data(%L)->''objects'') ob left join lateral jsonb_array_elements(ob->''elements'') el on true) q', t.id(p_space))
$$;
select t.equal(t.ask('space_member', pg_temp.explorer('s1')),
               'f_bare>fe_bare f_open>fe_approval f_open>fe_open o_nolead>e_linked o_nolead>e_nolead o_open>e_approval o_open>e_multi o_open>e_open o_shared>e_shared', 's1 to a member');
select t.equal(t.ask('guest_object', pg_temp.explorer('s1')), 'f_open>fe_approval f_open>fe_open o_open>e_approval o_open>e_multi o_open>e_open', 's1 to a guest of two Objects');
select t.equal(t.ask('guest_private', pg_temp.explorer('s1')), 'o_private>e_approval_private o_private>e_multi o_private>e_private o_shared>e_shared', 's1 to a guest of the private Domain');
select t.equal(t.ask('other_owner', pg_temp.explorer('s1')), null, 's1 to someone of s2');
select t.equal(t.ask('both_spaces', pg_temp.explorer('s2')), 'f_other>fe_other o_other>e_other', 's2 to a member of both');
select t.equal(t.ask('outsider', pg_temp.explorer('s1')), null, 's1 to an outsider');
select t.equal(t.ask('anon', pg_temp.explorer('s1')), 'error 42501', 's1 signed out');
select t.ok(not exists (
  select 1 from t.people p
   where t.ask(p.name, pg_temp.explorer('s1')) is distinct from t.ask(p.name, format(
     'select string_agg(x, '' '' order by x) from (
        select t.n((ob->>''id'')::uuid) || ''>'' || coalesce(t.n((el->>''id'')::uuid), '''') as x
          from jsonb_array_elements(public.get_explorer_data()->''objects'') ob left join lateral jsonb_array_elements(ob->''elements'') el on true
         where ob->>''activity_space_id'' = %L) q', t.id('s1')))), 'it shows what get_explorer_data shows of the Space');
-- The other overload is not a second get_explorer_data.
select t.equal((select count(*)::text from pg_proc where proname = 'get_explorer_data'), '1', 'one get_explorer_data');

-- An Element under another one is not listed, and is still there to its parent.
insert into public.elements (id, title, object_id, parent_id, status, due_date) values (t.id('fe_step'), 'A step', t.id('f_open'), t.id('fe_open'), 'todo', current_date + 1);
insert into public.element_assignees (element_id, worker_id, role)
select t.id('fe_step'), id, 'assignee' from public.workers where user_id = t.id('domain_member') and object_id is null;
insert into t.names values (t.id('fe_step'), 'fe_step');
delete from t.told_before;
insert into t.told_before select id from public.notifications;
select t.ok(coalesce(t.ask('domain_member', pg_temp.explorer('s1')), '') !~ 'fe_step', 'not in get_space_explorer_data');
select t.equal(t.ask('domain_member', format('select count(*)::text from jsonb_array_elements(public.get_now_work(%L)->''elements'') x where x->>''parent_id'' is not null', t.id('s1'))), '0', 'not in get_now_work');
select t.equal(t.ask('domain_member', 'select string_agg(t.n((x->>''id'')::uuid), '' '' order by t.n((x->>''id'')::uuid)) from jsonb_array_elements(public.get_my_elements()->''elements'') x'), 'e_open fe_open', 'not in get_my_elements');
select t.equal(t.try('server', 'select public.generate_due_soon_notifications()', pg_temp.told() || format(' and element_id = %L', t.id('fe_step'))), '(nothing)', 'not reported due');
select t.equal(t.ask('domain_member', format('select count(*)::text from public.elements where parent_id = %L', t.id('fe_open'))), '1', 'shown to its parent');
-- What it waits for and unblocks: told, without its row, to the Elements that
-- are listed, and taken away from either end.
insert into public.element_edges (from_element, to_element, edge_type) values
  (t.id('fe_step'), t.id('fe_approval'), 'depends_on'), (t.id('fe_bare'), t.id('fe_step'), 'depends_on');
select t.equal(t.ask('domain_member', format('select string_agg(t.n((x->>''from_element'')::uuid) || ''>'' || t.n((x->>''to_element'')::uuid) || coalesce(x->>''created_at'', ''''), '' '' order by t.n((x->>''from_element'')::uuid)) from jsonb_array_elements(public.get_now_work(%L)->''edges'') x', t.id('s1'))),
               'fe_bare>fe_step fe_step>fe_approval', 'the dependencies of a step');
select t.equal(t.try('domain_member', format('select public.set_element_dependency(%L, %L, %L, true)', t.id('s1'), t.id('fe_step'), t.id('fe_approval')),
                     'select string_agg(t.n(from_element), '' '') from public.element_edges'), 'fe_bare', 'one taken away');

-- The Space deleted: its Objects in no Domain stay, and only their members
-- see them.
do $$
begin
  perform t.equal(t.try('space_owner', format('delete from public.activity_spaces where id = %L', t.id('s1')),
                        format('select count(*) || '' '' || count(activity_space_id) from public.objects where id in (%L, %L)', t.id('f_open'), t.id('f_bare'))),
                  '2 0', 'the Space deleted');
end $$;
