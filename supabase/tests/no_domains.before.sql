\ir fixtures/work.sql
\ir fixtures/oracle.sql
-- As production is: no Domain is private, and a Domain's owner owns its Space.
update public.domains set privacy = 'workspace';
insert into public.domain_members (domain_id, user_id, role)
select d.id, s.created_by, 'owner' from public.domains d join public.activity_spaces s on s.id = d.activity_space_id
on conflict (domain_id, user_id) do update set role = 'owner';
delete from public.domain_members m using public.domains d, public.activity_spaces s
 where d.id = m.domain_id and s.id = d.activity_space_id and m.user_id <> s.created_by;
-- And so does who manages an Object: from here on an Object's own owners do,
-- where its Domain's did.
insert into public.object_members (object_id, user_id, role)
select o.id, s.created_by, 'owner' from public.objects o join public.activity_spaces s on s.id = o.activity_space_id
on conflict (object_id, user_id) do update set role = 'owner';
update public.object_members m set role = 'member' from public.objects o, public.activity_spaces s
 where o.id = m.object_id and s.id = o.activity_space_id and m.user_id <> s.created_by;
update public.domains d set user_id = s.created_by from public.activity_spaces s where s.id = d.activity_space_id;
update public.objects o set user_id = s.created_by from public.activity_spaces s where s.id = o.activity_space_id;
-- The Lead is told of an Object's own approvals, not of its Domain's.
update public.objects set lead_id = null;

-- Files: s1 has its root, s2 has none. A folder in a Domain's root, one in
-- that, one with no parent, and a Domain's root with nothing in it.
insert into public.folders (id, activity_space_id, name, app, scope, domain_id, is_root, created_by) values
  (t.id('f_space'), t.id('s1'), 'root', 'files', 'space', null, true, null),
  (t.id('f_open'), t.id('s1'), 'root', 'files', 'domain', t.id('d_open'), true, null),
  (t.id('f_empty'), t.id('s1'), 'root', 'files', 'domain', t.id('d_private'), true, null),
  (t.id('f_other'), t.id('s2'), 'root', 'files', 'domain', t.id('d_other'), true, null),
  (t.id('f_loose'), t.id('s1'), 'Loose', 'files', 'domain', t.id('d_open'), false, t.id('space_owner')),
  (t.id('f_own'), t.id('s1'), 'Own', 'files', 'space', null, false, t.id('space_owner'));
insert into public.folders (id, activity_space_id, name, parent_id, created_by) values
  (t.id('f_child'), t.id('s1'), 'Child', t.id('f_open'), t.id('space_owner'));
insert into public.folders (id, activity_space_id, name, parent_id, created_by) values
  (t.id('f_grandchild'), t.id('s1'), 'Grandchild', t.id('f_child'), t.id('space_owner'));
insert into public.notes (id, type, name, created_by, folder_id) values
  (t.id('n_files'), 'folder', 'In the Domain''s files', t.id('space_owner'), t.id('f_open')),
  (t.id('n_deep'), 'folder', 'In a folder of them', t.id('space_owner'), t.id('f_grandchild')),
  (t.id('n_other'), 'folder', 'In the other Space''s', t.id('other_owner'), t.id('f_other'));
insert into public.attachments (id, path, name, uploaded_by, folder_id) values
  (t.id('a_files'), 'a/6', 'In the Domain''s files', t.id('space_owner'), t.id('f_open'));
insert into public.tables (id, name, created_by, domain_id) values
  (t.id('t_domain'), 'In a Domain', t.id('space_owner'), t.id('d_open'));
insert into public.strategy_domains (strategy_id, domain_id) values (t.id('p_open'), t.id('d_open'));
update public.agent_runs set domain_id = t.id('d_open') where id = t.id('r_open');
insert into public.boards (surface, subject_kind, subject_id) values ('domain-overview', 'domain', t.id('d_open'));
insert into public.membership_invitations (domain_id, invitee_id, invited_by, role, scope_name)
values (t.id('d_open'), t.id('outsider'), t.id('space_owner'), 'member', 'Open');
insert into public.dev_control (id, domain_id, activity_space_id) values (1, t.id('d_open'), t.id('s1'))
  on conflict (id) do update set domain_id = excluded.domain_id, activity_space_id = excluded.activity_space_id;
insert into t.names select t.id(n), n from unnest(array['f_space','f_open','f_empty','f_other','f_loose','f_own','f_child','f_grandchild',
  'n_files','n_deep','n_other','a_files','t_domain']) n;
create table t.counted as
  select (select count(*) from public.objects) objects, (select count(*) from public.elements) elements, (select count(*) from public.notes) notes,
         (select count(*) from public.tables) tables, (select count(*) from public.agent_runs) runs, (select count(*) from public.strategies) portfolios,
         (select count(*) from public.attachments) files;
select t.capture('before');
