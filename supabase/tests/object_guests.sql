-- from: 20270219171253
-- to: 20270219171253
-- until: 20270219183026
-- An invitation to an Object is enough: to work in it, or to look on. Who
-- manages it changes that; the person leaves. Run by run.sh.
set client_min_messages = warning;

create function pg_temp.who(p_sql text) returns text language sql as $$
  select string_agg(name, ' ' order by name) from (select name from t.people union all select 'anon') p where t.ask(name, p_sql) = 'true'
$$;
create function pg_temp.who_can(p_sql text) returns text language sql as $$
  select string_agg(name, ' ' order by name) from (select name from t.people union all select 'anon') p where t.try(name, p_sql) = '1'
$$;
create function pg_temp.role_of(p_object text, p_user text) returns text language sql as $$
  select format('select role from public.object_members where object_id = %L and user_id = %L', t.id(p_object), t.id(p_user))
$$;
create function pg_temp.set_role(p_object text, p_user text, p_role text) returns text language sql as $$
  select format('select public.set_object_member_role(%L, %L, %L)', t.id(p_object), t.id(p_user), p_role)
$$;

insert into public.objects (id, name, activity_space_id, user_id) values
  (t.id('f_open'), 'Free work', t.id('s1'), t.id('object_owner')), (t.id('f_made'), 'Made by', t.id('s1'), t.id('space_member'));
insert into public.object_members (object_id, user_id, role) values
  (t.id('f_open'), t.id('object_owner'), 'owner'), (t.id('f_open'), t.id('guest_object'), 'member'), (t.id('f_open'), t.id('outsider'), 'viewer'),
  (t.id('f_open'), t.id('space_member'), 'member'), (t.id('o_open'), t.id('outsider'), 'viewer');
update public.objects set lead_id = (select id from public.workers where user_id = t.id('lead') and object_id is null limit 1) where id = t.id('f_open');
insert into public.elements (id, title, object_id, status) values (t.id('fe_open'), 'Free one', t.id('f_open'), 'todo');
insert into public.element_comments (element_id, author_id, author_name, content) values (t.id('fe_open'), t.id('object_owner'), 'X', 'Hi');
insert into t.names select t.id(n), n from unnest(array['f_open', 'f_made', 'fe_open']) n;

-- A viewer reads all of it and changes none of it, in a Domain or not.
do $$
declare
  o text; e text;
begin
  foreach o in array array['f_open', 'o_open'] loop
    e := case o when 'f_open' then 'fe_open' else 'e_open' end;
    perform t.equal(t.ask('outsider', format('select public.user_can_read_object(%L)::text || public.user_can_see_object(%L)::text', t.id(o), t.id(o))), 'truefalse', 'reads, does not work: ' || o);
    perform t.equal((select alcon_internal.user_can_read_object_as(t.id(o), t.id('outsider'))::text || alcon_internal.user_can_see_object_as(t.id(o), t.id('outsider'))::text), 'truefalse', 'asked for someone: ' || o);
    perform t.equal(t.ask('outsider', format('select count(*)::text from public.objects where id = %L', t.id(o))), '1', 'is shown ' || o);
    perform t.equal(t.ask('outsider', format('select count(*)::text from public.elements where id = %L', t.id(e))), '1', 'is shown its Element: ' || o);
    perform t.equal(t.ask('outsider', format('select (count(*) > 1)::text from public.object_members where object_id = %L', t.id(o))), 'true', 'is shown who is on it: ' || o);
    perform t.equal(t.ask('outsider', format('select string_agg(t.n((x->>''id'')::uuid), '''') from jsonb_array_elements(public.get_explorer_data(null, %L)::jsonb->''objects'') x', t.id(o))), o, 'opens it: ' || o);
    perform t.equal(t.try('outsider', format('update public.objects set color = ''x'' where id = %L', t.id(o))), '0', 'does not edit ' || o);
    perform t.equal(t.try('outsider', format('update public.elements set color = ''x'' where id = %L', t.id(e))), '0', 'does not edit its Element: ' || o);
    perform t.equal(t.try('outsider', format('insert into public.elements (title, object_id) values (''New'', %L)', t.id(o))), 'error 42501', 'adds none: ' || o);
    perform t.equal(t.try('outsider', format('delete from public.elements where id = %L', t.id(e))), '0', 'deletes none: ' || o);
    perform t.equal(t.try('outsider', format('select public.rename_object_prefix(%L, ''ZZZ'')', t.id(o))), 'error 42501', 'renames no prefix: ' || o);
    perform t.equal(t.try('outsider', format('delete from public.objects where id = %L', t.id(o))), '0', 'does not delete ' || o);
    perform t.equal(t.try('outsider', format('select public.archive_object(%L)', t.id(o))), 'error P0002', 'does not archive ' || o);
    perform t.equal(t.try('outsider', format('update public.object_members set role = ''member'' where object_id = %L', t.id(o))), '0', 'does not make itself a member: ' || o);
    perform t.equal(t.try('outsider', format('insert into public.element_comments (element_id, author_id, author_name, content) values (%L, %L, ''X'', ''Hi'')', t.id(e), t.id('outsider'))), 'error 42501', 'does not comment: ' || o);
  end loop;
end $$;
select t.equal(t.ask('outsider', format('select count(*)::text from public.element_comments where element_id = %L', t.id('fe_open'))), '1', 'is shown its comments');
select t.equal(t.ask('outsider', format('select count(*)::text from public.objects where id in (%L, %L)', t.id('f_made'), t.id('o_nolead'))), '0', 'and nothing else of the Space');
select t.equal(t.ask('object_owner', format('select (public.worker_assignable(%L, %L) is true)::text', (select id from public.workers where user_id = t.id('outsider') and object_id is null limit 1), t.id('fe_open'))), 'false', 'is not assignable');
-- The guest who works in it does.
select t.equal(t.try('guest_object', format('insert into public.elements (title, object_id) values (''New'', %L)', t.id('f_open'))), '1', 'a guest who works in it');

-- Invited as a viewer, and enrolled as one; a Space is not looked on.
do $$
declare
  v_invite uuid;
begin
  perform t.equal(pg_temp.who_can(format('select public.invite_member(''object'', %L, %L, ''viewer'')', t.id('f_open'), t.id('other_member'))), 'object_owner space_owner', 'who invites a viewer');
  perform t.equal(t.try('object_owner', format('select public.invite_member(''object'', %L, %L, ''viewer'')', t.id('f_open'), t.id('domain_member'))), 'error 22023', 'not a member of the Space');
  perform t.equal(t.try('space_owner', format('select public.invite_member(''space'', %L, %L, ''viewer'')', t.id('s1'), t.id('other_member'))), 'error 22023', 'nor to the Space');
  perform t.equal(t.try('object_owner', format('select public.invite_member(''object'', %L, %L, ''admin'')', t.id('f_open'), t.id('other_member'))), 'error 22023', 'nor as anything else');
  perform t.equal(t.try('object_owner', format('select public.invite_member(''object'', %L, %L)', t.id('f_open'), t.id('domain_member')),
                        'select role from public.membership_invitations order by created_at desc limit 1'), 'member', 'a member of the Space, to work in it');
  perform set_config('request.jwt.claims', json_build_object('sub', t.id('object_owner'), 'role', 'authenticated')::text, true);
  v_invite := public.invite_member('object', t.id('f_open'), t.id('other_member'), 'viewer');
  perform set_config('request.jwt.claims', '', true);
  perform t.equal(t.try('other_owner', format('select public.respond_to_invite(%L, true)', v_invite)), 'error P0002', 'someone else answers');
  perform t.equal(t.try('other_member', format('select public.respond_to_invite(%L, true)', v_invite), pg_temp.role_of('f_open', 'other_member')), 'viewer', 'joins as one');
  insert into public.activity_space_members (activity_space_id, user_id, role) values (t.id('s1'), t.id('other_member'), 'member');
  perform t.equal(t.try('other_member', format('select public.respond_to_invite(%L, true)', v_invite), pg_temp.role_of('f_open', 'other_member')), 'member', 'who joined the Space meanwhile');
  delete from public.activity_space_members where activity_space_id = t.id('s1') and user_id = t.id('other_member');
end $$;

-- The role is changed by who manages it; ownership by an owner.
select t.equal(pg_temp.who_can(pg_temp.set_role('f_open', 'guest_object', 'viewer')), 'object_owner space_owner', 'who makes a guest a viewer');
select t.equal(t.try('object_owner', pg_temp.set_role('f_open', 'outsider', 'member'), pg_temp.role_of('f_open', 'outsider')), 'member', 'who lets a viewer work in it');
select t.equal(pg_temp.who_can(pg_temp.set_role('f_open', 'space_member', 'owner')), 'object_owner space_owner', 'who makes an owner');
select t.equal(t.try('object_owner', pg_temp.set_role('f_open', 'space_member', 'viewer')), 'error 22023', 'no one of the Space is made a viewer');
select t.equal(t.try('object_owner', pg_temp.set_role('f_open', 'object_owner', 'member')), 'error 23514', 'the last owner stays one');
select t.equal(t.try('object_owner', pg_temp.set_role('f_open', 'both_spaces', 'member')), 'error P0002', 'someone not on it');
select t.equal(t.try('object_owner', pg_temp.set_role('f_open', 'guest_object', 'boss')), 'error 22023', 'no such role');
select t.equal(t.try('guest_object', pg_temp.set_role('f_open', 'guest_object', 'owner')), 'error 42501', 'not by a guest');
select t.equal(pg_temp.who_can(pg_temp.set_role('o_open', 'guest_object', 'viewer')), 'domain_admin domain_owner', 'in a Domain: its owners and admins');
select t.equal(pg_temp.who_can(pg_temp.set_role('o_open', 'guest_object', 'owner')), 'domain_owner', 'ownership there: its owners');

-- Removed by the same people, and each leaves on their own.
select t.equal(pg_temp.who_can(format('delete from public.object_members where object_id = %L and user_id = %L', t.id('f_open'), t.id('outsider'))), 'object_owner outsider space_owner', 'who takes a viewer off it');
select t.equal(t.try('outsider', format('delete from public.object_members where object_id = %L and user_id = %L', t.id('f_open'), t.id('outsider')),
                     format('select alcon_internal.user_can_read_object_as(%L, %L)::text', t.id('f_open'), t.id('outsider'))), 'false', 'and then it is closed to them');
select t.equal(t.try('object_owner', format('delete from public.object_members where object_id = %L and user_id = %L', t.id('f_open'), t.id('object_owner'))), 'error 23514', 'the last owner does not leave');

-- The Space's guests, to its members.
select t.equal(t.ask('space_member', format('select string_agg(t.n(user_id) || '' '' || t.n(object_id) || '' '' || object_role, '', '' order by t.n(user_id), t.n(object_id)) from public.get_space_guest_object_members(%L)', t.id('s1'))),
               'guest_object f_open member, guest_object o_open member, outsider f_open viewer, outsider o_open viewer', 'the guests of Objects');
select t.equal(t.ask('guest_object', format('select count(*)::text from public.get_space_guest_object_members(%L)', t.id('s1'))), '0', 'not to a guest');
select t.equal(t.ask('anon', format('select count(*)::text from public.get_space_guest_object_members(%L)', t.id('s1'))), 'error 42501', 'nor signed out');

-- Managed by its owners and admins and the Space's owners: not by its lead,
-- nor by who made it once they are not its owner.
select t.equal(pg_temp.who(format('select alcon_internal.user_manages_object(%L)::text', t.id('f_open'))), 'object_owner space_owner', 'who manages it');
select t.equal(pg_temp.who(format('select alcon_internal.user_manages_object(%L)::text', t.id('f_made'))), 'space_owner', 'who made it does not');
select t.equal(pg_temp.who_can(format('select public.archive_object(%L)', t.id('f_open'))), 'object_owner space_owner', 'who archives it');
select t.equal(t.try('lead', format('delete from public.objects where id = %L', t.id('f_open'))), '0', 'its lead does not delete it');
-- Its lead is told, as a member of the Space, and decides nothing: whoever works in it could make themselves one.
insert into public.elements (id, title, object_id, status, is_approval) values (t.id('fe_approval'), 'Free approval', t.id('f_open'), 'todo', true);
do $$
declare
  v_told text := format('select string_agg(t.n(u), '' '' order by t.n(u)) from alcon_internal.object_owners_to_notify(%L) u', t.id('f_open'));
begin
  perform t.equal(pg_temp.who(format('select public.user_can_manage_approval(%L)::text', t.id('fe_approval'))), 'object_owner space_owner', 'who manages its approvals');
  perform t.equal(t.ask('server', v_told), 'lead object_owner', 'who is told');
  delete from public.activity_space_members where activity_space_id = t.id('s1') and user_id = t.id('lead');
  insert into public.object_members (object_id, user_id, role) values (t.id('f_open'), t.id('lead'), 'member');
  perform t.equal(pg_temp.who(format('select public.user_can_manage_approval(%L)::text', t.id('fe_approval'))), 'object_owner space_owner', 'nor a lead who is a guest');
  perform t.equal(t.ask('server', v_told), 'object_owner', 'nor is one told');
  delete from public.object_members where object_id = t.id('f_open') and user_id = t.id('lead');
  insert into public.activity_space_members (activity_space_id, user_id, role) values (t.id('s1'), t.id('lead'), 'member');
end $$;
select t.equal(pg_temp.who(format('select public.user_can_manage_approval(%L)::text', t.id('e_approval'))), 'domain_admin domain_owner', 'in a Domain, as before: not its lead');
-- A Domain's Object is managed as before.
select t.equal(pg_temp.who(format('select alcon_internal.user_manages_object(%L)::text', t.id('o_open'))), 'domain_admin domain_owner', 'in a Domain');

-- Work in an Object goes to who works in it: not to a guest of another Object
-- or of a Domain (as list_assignable_workers of the Space names them), nor to
-- a viewer.
select t.ok(t.ask('object_owner', format('select string_agg(name, '' '') from public.list_assignable_workers(%L)', t.id('s1'))) ~ 'guest_viewer', 'the Space names a Domain''s guest');
select t.equal(t.ask('object_owner', format('select string_agg(split_part(name, ''@'', 1), '' '' order by name) from public.list_object_workers(%L) where user_id is not null and object_id is null', t.id('f_made'))),
               'both_spaces domain_admin domain_member domain_owner domain_viewer lead object_owner space_member space_owner vision_member', 'the Workers of an Object of the Space');
select t.equal(t.ask('object_owner', format('select string_agg(split_part(name, ''@'', 1), '' '' order by name) from public.list_object_workers(%L) where user_id is not null and object_id is null', t.id('f_open'))),
               'both_spaces domain_admin domain_member domain_owner domain_viewer guest_object lead object_owner space_member space_owner vision_member', 'with its guest');
select t.ok(t.ask('guest_object', format('select string_agg(name, '' '') from public.list_object_workers(%L)', t.id('f_open'))) ~ 'guest_object', 'to the guest');
select t.equal(t.ask('other_owner', format('select count(*)::text from public.list_object_workers(%L)', t.id('f_open'))), '0', 'not to another Space');
select t.equal(t.ask('anon', format('select count(*)::text from public.list_object_workers(%L)', t.id('f_open'))), 'error 42501', 'nor signed out');
