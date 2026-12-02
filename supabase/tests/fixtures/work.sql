-- Rows for the suites that ask who sees and manages what: two Spaces with
-- their people, Domains (one private), Objects, Elements, Portfolios, Notes,
-- files, runs and code changes. Every name is made up. Loaded with no one
-- signed in, so nothing is stamped or enrolled by itself.
set client_min_messages = error;
create schema t;
-- The id of a row, by its name here.
create function t.id(p_name text) returns uuid language sql immutable as $$ select md5('clayware-test ' || p_name)::uuid $$;
grant usage on schema t to anon, authenticated;

create table t.people (name text primary key, id uuid generated always as (md5('clayware-test ' || name)::uuid) stored, note text);
insert into t.people (name, note) values
  ('space_owner',     'owner of Space s1'),
  ('space_member',    'member of s1, in no Domain'),
  ('domain_owner',    'member of s1, owner of d_open and d_private'),
  ('domain_admin',    'member of s1, admin of d_open'),
  ('domain_member',   'member of s1, member of d_open'),
  ('domain_viewer',   'member of s1, viewer of d_open'),
  ('guest_viewer',    'not in s1, viewer of d_open'),
  ('guest_private',   'not in s1, member of d_private'),
  ('guest_object',    'not in s1, member of o_open'),
  ('object_owner',    'member of s1, owner of o_open and o_nolead'),
  ('vision_member',   'member of s1, owner of the private Vision'),
  ('lead',            'member of s1, whose Worker leads o_open'),
  ('other_owner',     'owner of Space s2 and of its Domain'),
  ('other_member',    'member of s2'),
  ('both_spaces',     'member of s1 and s2'),
  ('outsider',        'signed in, in nothing');
grant select on t.people to anon, authenticated;

insert into auth.users (id, email) select id, name || '@example.invalid' from t.people;

insert into public.activity_spaces (id, name, created_by, plan) values
  (t.id('s1'), 'Space one', t.id('space_owner'), 'team'),
  (t.id('s2'), 'Space two', t.id('other_owner'), 'team');
insert into public.activity_space_members (activity_space_id, user_id, role)
select t.id('s1'), id, case name when 'space_owner' then 'owner' else 'member' end from t.people
 where name in ('space_owner', 'space_member', 'domain_owner', 'domain_admin', 'domain_member', 'domain_viewer',
                'object_owner', 'vision_member', 'lead', 'both_spaces')
union all
select t.id('s2'), id, case name when 'other_owner' then 'owner' else 'member' end from t.people
 where name in ('other_owner', 'other_member', 'both_spaces');

insert into public.domains (id, name, activity_space_id, user_id, privacy) values
  (t.id('d_open'), 'Open', t.id('s1'), t.id('domain_owner'), 'workspace'),
  (t.id('d_private'), 'Private', t.id('s1'), t.id('domain_owner'), 'private'),
  (t.id('d_other'), 'Other Space', t.id('s2'), t.id('other_owner'), 'workspace');
insert into public.domain_members (domain_id, user_id, role) values
  (t.id('d_open'), t.id('domain_owner'), 'owner'), (t.id('d_open'), t.id('domain_admin'), 'admin'),
  (t.id('d_open'), t.id('domain_member'), 'member'), (t.id('d_open'), t.id('domain_viewer'), 'viewer'),
  (t.id('d_open'), t.id('guest_viewer'), 'viewer'),
  (t.id('d_private'), t.id('domain_owner'), 'owner'), (t.id('d_private'), t.id('guest_private'), 'member'),
  (t.id('d_other'), t.id('other_owner'), 'owner');

insert into public.objects (id, name, domain_id, user_id) values
  (t.id('o_open'), 'Open work', t.id('d_open'), t.id('object_owner')),
  (t.id('o_private'), 'Private work', t.id('d_private'), t.id('domain_owner')),
  (t.id('o_shared'), 'Shared work', t.id('d_private'), t.id('domain_owner')),
  (t.id('o_archived'), 'Old work', t.id('d_open'), t.id('domain_owner')),
  (t.id('o_nolead'), 'Unled work', t.id('d_open'), t.id('object_owner')),
  (t.id('o_other'), 'Other work', t.id('d_other'), t.id('other_owner'));
update public.objects set archived_at = now() where id = t.id('o_archived');
insert into public.object_members (object_id, user_id, role) values
  (t.id('o_open'), t.id('object_owner'), 'owner'), (t.id('o_open'), t.id('guest_object'), 'member'),
  (t.id('o_private'), t.id('domain_owner'), 'owner'), (t.id('o_shared'), t.id('domain_owner'), 'owner'),
  (t.id('o_nolead'), t.id('object_owner'), 'owner'),
  (t.id('o_archived'), t.id('domain_owner'), 'owner'), (t.id('o_other'), t.id('other_owner'), 'owner');
insert into public.object_domains (object_id, domain_id, is_primary) values
  (t.id('o_open'), t.id('d_open'), true),
  (t.id('o_shared'), t.id('d_private'), true), (t.id('o_shared'), t.id('d_open'), false);

-- One Worker a person, and the lead.
insert into public.workers (type, name, user_id)
select 'human', name, id from t.people p where not exists (select 1 from public.workers w where w.user_id = p.id);
update public.objects set lead_id = (select id from public.workers where user_id = t.id('lead') and object_id is null limit 1)
 where id = t.id('o_open');
insert into public.workers (id, type, name, object_id) values (t.id('w_object_ai'), 'ai_agent', 'Object AI', t.id('o_private'));

insert into public.elements (id, title, object_id, owner_id, status, due_date) values
  (t.id('e_open'), 'Open one', t.id('o_open'), null, 'todo', current_date + 2),
  (t.id('e_private'), 'Private one', t.id('o_private'), null, 'todo', current_date + 2),
  (t.id('e_shared'), 'Shared one', t.id('o_shared'), null, 'todo', current_date + 2),
  (t.id('e_archived'), 'Archived one', t.id('o_archived'), null, 'todo', current_date + 2),
  (t.id('e_nolead'), 'Unled one', t.id('o_nolead'), null, 'todo', null),
  (t.id('e_other'), 'Other one', t.id('o_other'), null, 'todo', current_date + 2),
  (t.id('e_multi'), 'Two homes', t.id('o_private'), null, 'todo', null),
  (t.id('e_linked'), 'Held by a link', t.id('o_open'), null, 'todo', null),
  (t.id('e_personal'), 'Personal one', null, t.id('space_member'), 'todo', null),
  (t.id('e_owned'), 'Owned in an Object', t.id('o_open'), t.id('both_spaces'), 'todo', null),
  (t.id('e_approval'), 'Needs approval', t.id('o_open'), null, 'todo', null),
  (t.id('e_approval_private'), 'Needs approval, private', t.id('o_private'), null, 'todo', null);
insert into public.element_objects (element_id, object_id, is_primary) values (t.id('e_multi'), t.id('o_open'), false);
-- Held only by a link: no object_id, no owner.
insert into public.element_objects (element_id, object_id, is_primary) values (t.id('e_linked'), t.id('o_nolead'), false);
update public.elements set object_id = null where id = t.id('e_linked');
update public.elements set is_approval = true, approval_state = 'pending' where id in (t.id('e_approval'), t.id('e_approval_private'));
insert into public.element_assignees (element_id, worker_id, role)
select t.id(v.e), w.id, v.role
  from (values ('e_open', 'domain_member', 'assignee'), ('e_private', 'guest_private', 'assignee'),
               ('e_shared', 'space_member', 'assignee'), ('e_other', 'other_member', 'assignee'),
               ('e_archived', 'domain_member', 'assignee')) v(e, who, role)
  join public.workers w on w.user_id = t.id(v.who) and w.object_id is null;

insert into public.visions (id, activity_space_id, name, privacy, created_by) values
  (t.id('v_open'), t.id('s1'), 'Vision', 'workspace', t.id('space_owner')),
  (t.id('v_private'), t.id('s1'), 'Private Vision', 'private', t.id('vision_member')),
  (t.id('v_other'), t.id('s2'), 'Other Vision', 'workspace', t.id('other_owner'));
insert into public.vision_members (vision_id, user_id, role) values
  (t.id('v_open'), t.id('space_owner'), 'owner'), (t.id('v_private'), t.id('vision_member'), 'owner'),
  (t.id('v_other'), t.id('other_owner'), 'owner');
insert into public.strategies (id, name, created_by, vision_id, activity_space_id) values
  (t.id('p_open'), 'Portfolio', t.id('space_owner'), t.id('v_open'), t.id('s1')),
  (t.id('p_private'), 'Private Portfolio', t.id('vision_member'), t.id('v_private'), t.id('s1')),
  (t.id('p_other'), 'Other Portfolio', t.id('other_owner'), t.id('v_other'), t.id('s2'));
insert into public.strategy_objects (strategy_id, object_id) values
  (t.id('p_open'), t.id('o_open')), (t.id('p_private'), t.id('o_private')), (t.id('p_other'), t.id('o_other'));

insert into public.notes (id, type, name, created_by, linked_object_id) values
  (t.id('n_open'), 'folder', 'Open note', t.id('object_owner'), t.id('o_open')),
  (t.id('n_private'), 'folder', 'Private note', t.id('domain_owner'), t.id('o_private')),
  (t.id('n_element'), 'folder', 'Element note', t.id('domain_owner'), null);
update public.elements set note_id = t.id('n_element') where id = t.id('e_private');

insert into public.attachments (id, path, name, uploaded_by, element_id, object_id, strategy_id) values
  (t.id('a_element'), 'a/1', 'On an Element', t.id('domain_owner'), t.id('e_open'), null, null),
  (t.id('a_private'), 'a/2', 'On a private Element', t.id('domain_owner'), t.id('e_private'), null, null),
  (t.id('a_object'), 'a/3', 'On an Object', t.id('domain_owner'), null, t.id('o_private'), null),
  (t.id('a_portfolio'), 'a/4', 'On a Portfolio', t.id('space_owner'), null, null, t.id('p_open')),
  (t.id('a_other'), 'a/5', 'In the other Space', t.id('other_owner'), t.id('e_other'), null, null);
insert into public.agent_runs (id, element_id, status, triggered_by) values
  (t.id('r_open'), t.id('e_open'), 'done', t.id('domain_member')),
  (t.id('r_private'), t.id('e_private'), 'done', t.id('guest_private')),
  (t.id('r_other'), t.id('e_other'), 'done', t.id('other_owner'));
insert into public.code_changes (id, element_id, repo, number, url, linked_by) values
  (t.id('c_open'), t.id('e_open'), 'x/y', 1, 'https://github.com/x/y/pull/1', t.id('domain_member')),
  (t.id('c_private'), t.id('e_private'), 'x/y', 2, 'https://github.com/x/y/pull/2', t.id('guest_private'));
insert into public.element_comments (id, element_id, author_id, author_name, content) values
  (t.id('cm_open'), t.id('e_open'), t.id('domain_member'), 'Member', 'Hello'),
  (t.id('cm_private'), t.id('e_private'), t.id('guest_private'), 'Guest', 'Hello');

-- The name of an id, for what the tests say.
create table t.names (id uuid primary key, name text);
insert into t.names
select t.id(n), n from unnest(array['s1','s2','d_open','d_private','d_other','o_open','o_private','o_shared','o_archived','o_nolead','o_other',
  'e_open','e_private','e_shared','e_archived','e_nolead','e_other','e_multi','e_linked','e_personal','e_owned','e_approval','e_approval_private',
  'v_open','v_private','v_other','p_open','p_private','p_other','n_open','n_private','n_element',
  'a_element','a_private','a_object','a_portfolio','a_other','r_open','r_private','r_other','c_open','c_private','cm_open','cm_private','w_object_ai']) n
union all select id, name from t.people
union all select w.id, 'worker ' || p.name from public.workers w join t.people p on p.id = w.user_id;
