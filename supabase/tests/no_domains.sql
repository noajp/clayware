-- from: 20270219183026
-- to: 20270219183026
-- until: 20270219193512
-- The Domains are gone, what was in them is not. Run by run.sh.
set client_min_messages = warning;

select t.ok((select (objects, elements, notes, tables, runs, portfolios, files) from t.counted)
            = ((select count(*) from public.objects), (select count(*) from public.elements), (select count(*) from public.notes),
               (select count(*) from public.tables), (select count(*) from public.agent_runs), (select count(*) from public.strategies),
               (select count(*) from public.attachments)), 'every row that is not a Domain''s own is there');
select t.equal((select string_agg(name || '=' || t.n(activity_space_id), ', ' order by name) from public.objects),
               'Old work=s1, Open work=s1, Other work=s2, Private work=s1, Shared work=s1, Unled work=s1', 'each Object''s Space');
select t.equal((select t.n(activity_space_id) from public.tables where id = t.id('t_domain')), 's1', 'the Table''s Space');
select t.equal((select t.n(activity_space_id) from public.dev_control where id = 1), 's1', 'the dev loop''s Space');

-- The files.
select t.equal((select string_agg(t.n(id) || '>' || coalesce(t.n(parent_id), '-'), ', ' order by t.n(id)) from public.folders
                 where activity_space_id = t.id('s1')),
               'f_child>f_space, f_grandchild>f_child, f_loose>-, f_own>-, f_space>-', 's1''s folders');
select t.equal((select string_agg(name || '/' || scope || '/' || is_root, ', ') from public.folders where activity_space_id = t.id('s2')),
               'root/space/true', 's2 got its root');
select t.equal((select count(*)::text from public.folders where scope = 'domain' or domain_id is not null), '0', 'folders of a Domain');
select t.equal((select t.n(folder_id) from public.notes where id = t.id('n_files')), 'f_space', 'the Note in the Domain''s files');
select t.equal((select t.n(folder_id) from public.notes where id = t.id('n_deep')), 'f_grandchild', 'the Note in a folder of them');
select t.equal((select f.name || '/' || f.scope from public.notes n join public.folders f on f.id = n.folder_id where n.id = t.id('n_other')),
               'root/space', 'the Note in the other Space''s files');
select t.equal((select t.n(folder_id) from public.attachments where id = t.id('a_files')), 'f_space', 'the file in the Domain''s files');
select t.equal(t.ask('space_member', format('select public.user_can_see_note(%L)::text', t.id('n_files'))), 'true', 'the Note is the Space''s to see');
select t.equal(t.ask('other_member', format('select public.user_can_see_note(%L)::text', t.id('n_files'))), 'false', 'and no other Space''s');

-- What was a Domain's own, and a new one.
select t.equal((select (select count(*) from public.domains) || '/' || (select count(*) from public.domain_members) || '/'
                  || (select count(*) from public.object_domains) || '/' || (select count(*) from public.strategy_domains) || '/'
                  || (select count(*) from public.boards where subject_kind = 'domain') || '/'
                  || (select count(*) from public.membership_invitations where domain_id is not null)), '0/0/0/0/0/0', 'what was a Domain''s own');
select t.equal(t.try(w, format('insert into public.domains (name, activity_space_id, user_id) values (''New'', %L, %L)', t.id('s1'), t.id('space_owner'))),
               'error 0A000', 'a new Domain, made by ' || w) from unnest(array['space_owner', 'server']) w;

-- A Phase of the Space.
insert into public.phases (id, name, activity_space_id) values (t.id('phase'), 'Q1', t.id('s1'));
select t.equal(t.ask(w, 'select string_agg(name, '','') from public.phases'), v, 'the Phases shown to ' || w)
  from (values ('space_member', 'Q1'), ('guest_object', 'Q1'), ('other_member', null), ('outsider', null)) x(w, v);
select t.equal(t.try(w, format('insert into public.phases (name, activity_space_id) values (''Q2'', %L)', t.id('s1'))), v, 'a Phase made by ' || w)
  from (values ('space_member', '1'), ('guest_object', 'error 42501'), ('other_member', 'error 42501')) x(w, v);
