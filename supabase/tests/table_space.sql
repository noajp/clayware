-- from: 20270219162647
-- to: 20270219162647
-- A Table says its Space and stays its maker's alone; dev_control names the
-- Space its Domain was in. Run by run.sh.
set client_min_messages = warning;

select t.equal((select string_agg(name || '=' || coalesce(t.n(activity_space_id), '-'), ', ' order by name) from public.tables),
               'In a Domain=s1, In a Portfolio=s1, In a folder=s2, Own=-', 'the Tables there were');
select t.equal((select t.n(activity_space_id) from public.dev_control where id = 1), 's2', 'the dev loop''s Space');

-- Made in a Space: its maker reads it, the Space's other people do not.
select t.equal(t.try('both_spaces',
                     format('insert into public.tables (name, created_by, activity_space_id) values (''Made'', %L, %L)', t.id('both_spaces'), t.id('s1')),
                     'select t.n(activity_space_id) from public.tables where name = ''Made'''),
               's1', 'made in a Space');
insert into public.tables (name, created_by, activity_space_id) values ('Kept', t.id('both_spaces'), t.id('s1'));
select t.equal(t.ask('space_owner', 'select count(*)::text from public.tables'), '0', 'the Space''s owner reads no one else''s Table');
select t.equal(t.ask('both_spaces', 'select count(*)::text from public.tables'), '5', 'its maker reads their own');
