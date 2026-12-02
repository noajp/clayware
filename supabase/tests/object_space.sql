-- from: 20270219124533
-- to: 20270219124533
-- until: 20270219183026
-- objects.activity_space_id follows the Object's Domain, for every writer,
-- and is the Object's own when it is in no Domain. Run by run.sh.
set client_min_messages = warning;

-- What is written, read while it stands.
create function pg_temp.space_of(p_name text) returns text language sql as $$
  select format('select string_agg(coalesce(t.n(activity_space_id), ''-''), '','') from public.objects where name = %L', p_name)
$$;

-- An old client sends domain_id alone, and reads the row back.
select t.equal(t.try('space_member', format('insert into public.objects (name, domain_id) values (''Old client'', %L) returning id', t.id('d_open')), pg_temp.space_of('Old client')),
               's1', 'made in a Domain');
-- A Space sent along with a Domain is the Domain's, whatever it says.
select t.equal(t.try('both_spaces', format('insert into public.objects (name, domain_id, activity_space_id) values (''Spoofed'', %L, %L)', t.id('d_open'), t.id('s2')), pg_temp.space_of('Spoofed')),
               's1', 'made in a Domain with another Space');
select t.equal(t.try('server', format('insert into public.objects (name, domain_id, activity_space_id) values (''Server'', %L, %L)', t.id('d_other'), t.id('s1')), pg_temp.space_of('Server')),
               's2', 'made by the server with another Space');
select t.equal(t.try('object_owner', format('update public.objects set activity_space_id = %L where id = %L', t.id('s2'), t.id('o_open')), pg_temp.space_of('Open work')),
               's1', 'the Space of an Object in a Domain cannot be written');
select t.equal(t.try('object_owner', format('update public.objects set activity_space_id = null where id = %L', t.id('o_open')), pg_temp.space_of('Open work')),
               's1', 'nor cleared');
select t.equal(t.try('server', format('insert into public.objects (name, domain_id) values (''In no Space'', %L)', t.id('d_nospace')), pg_temp.space_of('In no Space')),
               '-', 'made in a Domain without a Space');

-- In no Domain: someone says the Space, and it stays.
select t.equal(t.try('space_member', 'insert into public.objects (name) values (''Homeless'')'), 'error 23502', 'made with neither a Domain nor a Space');
select t.equal(t.try('anon', format('insert into public.objects (name, activity_space_id) values (''Anon'', %L)', t.id('s1'))), 'error 42501', 'made signed out');
select t.equal(t.try('outsider', format('insert into public.objects (name, activity_space_id) values (''Trespass'', %L)', t.id('s1'))), 'error 42501', 'made in someone else''s Space');
select t.equal(t.try('guest_object', format('insert into public.objects (name, activity_space_id) values (''Trespass'', %L)', t.id('s1'))), 'error 42501', 'made by a guest of one Object');
select t.equal(t.try('server', format('insert into public.objects (name, activity_space_id) values (''By server'', %L)', t.id('s1')), pg_temp.space_of('By server')), 's1', 'made by the server');

insert into public.objects (id, name, activity_space_id, user_id) values (t.id('o_free'), 'Free', t.id('s1'), t.id('object_owner'));
insert into public.object_members (object_id, user_id, role) values (t.id('o_free'), t.id('object_owner'), 'owner'), (t.id('o_free'), t.id('both_spaces'), 'member'), (t.id('o_free'), t.id('space_owner'), 'member');
insert into t.names values (t.id('o_free'), 'o_free');
select t.equal(t.try('both_spaces', format('update public.objects set activity_space_id = %L where id = %L', t.id('s2'), t.id('o_free'))), 'error 42501', 'moved by a member of both Spaces');
select t.equal(t.try('space_owner', format('update public.objects set activity_space_id = %L where id = %L', t.id('s2'), t.id('o_free'))), 'error 42501', 'moved by the owner of one');
select t.equal(t.try('space_owner', format('update public.objects set activity_space_id = null where id = %L', t.id('o_free'))), 'error 42501', 'cleared');
select t.equal(t.try('both_spaces', format('update public.objects set color = ''x'' where id = %L', t.id('o_free'))), '1', 'edited otherwise');
select t.equal(t.try('object_owner', format('update public.objects set domain_id = %L where id = %L', t.id('d_other'), t.id('o_free'))), 'error 42501', 'put in a Domain by someone who does not manage it');
do $$
begin
  insert into public.activity_space_members (activity_space_id, user_id, role) values (t.id('s2'), t.id('space_owner'), 'owner');
  perform t.equal(t.try('space_owner', format('update public.objects set activity_space_id = %L where id = %L', t.id('s2'), t.id('o_free')), pg_temp.space_of('Free')), 's2', 'moved by the owner of both');
  -- Moved between Domains, it takes the new one's Space.
  insert into public.domain_members (domain_id, user_id, role) values (t.id('d_other'), t.id('domain_owner'), 'admin');
  insert into public.object_members (object_id, user_id, role) values (t.id('o_open'), t.id('domain_owner'), 'member');
  perform t.equal(t.try('domain_owner', format('update public.objects set domain_id = %L, activity_space_id = %L where id = %L', t.id('d_other'), t.id('s1'), t.id('o_open')), pg_temp.space_of('Open work')), 's2', 'moved to another Domain');
  -- A Domain moved by who owns both Spaces carries its Objects, archived ones too.
  insert into public.domain_members (domain_id, user_id, role) values (t.id('d_open'), t.id('space_owner'), 'admin');
  perform t.equal(t.try('space_owner', format('update public.domains set activity_space_id = %L where id = %L', t.id('s2'), t.id('d_open')),
                        'select string_agg(t.n(id) || ''='' || t.n(activity_space_id), '' '' order by t.n(id)) from public.objects where id in (t.id(''o_open''), t.id(''o_archived''), t.id(''o_private''))'),
                  'o_archived=s2 o_open=s2 o_private=s1', 'a Domain moved to another Space');
  delete from public.activity_space_members where activity_space_id = t.id('s2') and user_id = t.id('space_owner');
end $$;
select t.equal(t.try('server', format('update public.domains set activity_space_id = null where id = %L', t.id('d_open')),
                     'select string_agg(coalesce(t.n(activity_space_id), ''-''), '','') from public.objects where id in (t.id(''o_open''), t.id(''o_archived''))'),
               '-,-', 'a Domain taken out of its Space');

-- The Space deleted, by its owner: the Objects stay and name no Space that is
-- gone.
select t.equal(t.try('space_owner', format('delete from public.activity_spaces where id = %L', t.id('s1')),
                     'select count(*) || '' left, '' || count(activity_space_id) filter (where activity_space_id = t.id(''s1'')) || '' dangling'' from public.objects where id in (t.id(''o_open''), t.id(''o_archived''), t.id(''o_free''), t.id(''o_private''))'),
               '4 left, 0 dangling', 'the Space deleted');

-- The prefix is counted after the Space is known, and nothing else of the
-- Object's triggers moved.
select t.equal((select string_agg(tgname, ' ' order by tgname) from pg_trigger
                 where tgrelid = 'public.objects'::regclass and not tgisinternal and tgtype & 2 = 2 and tgtype & 4 = 4),
               'objects_set_space objects_stamp_creator objects_work_status_in_step trg_object_display_id', 'the triggers before an Object is made');
select t.ok(not exists (select 1 from public.objects o join public.domains d on d.id = o.domain_id
                         where o.activity_space_id is distinct from d.activity_space_id), 'every Object in a Domain is in its Space');
select t.ok(not has_function_privilege('authenticated', 'alcon_internal.objects_set_space()', 'execute'), 'the trigger functions are nobody''s to call');
