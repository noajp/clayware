-- from: 20270219162647
-- to: 20270219162647
-- until: 20270219183026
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

-- The Space follows the place, in the order Domain, Portfolio, folder.
create function pg_temp.moved(p_set text) returns text language sql as $$
  select t.try('both_spaces', format('update public.tables set %s where name = ''Kept''', p_set),
               'select coalesce(t.n(activity_space_id), ''-'') from public.tables where name = ''Kept''')
$$;
select t.equal(pg_temp.moved(format('folder_id = %L', t.id('f_tables'))), 's2', 'put in a folder of another Space');
update public.tables set folder_id = t.id('f_tables') where name = 'Kept';
select t.equal(pg_temp.moved('folder_id = null'), 's2', 'taken out of the folder, it stays');
select t.equal(pg_temp.moved(format('folder_id = %L', t.id('f_one'))), 's1', 'moved to a folder of the first Space');
select t.equal(pg_temp.moved(format('domain_id = %L', t.id('d_open'))), 's1', 'put in a Domain: the Domain before the folder');
select t.equal(pg_temp.moved(format('strategy_id = %L', t.id('p_tables'))), 's1', 'put in a Portfolio: the Portfolio before the folder');
select t.equal(pg_temp.moved(format('activity_space_id = %L', t.id('s1'))), 's2', 'the Space of a placed Table cannot be written');
select t.equal(pg_temp.moved('activity_space_id = null'), 's2', 'nor cleared');
update public.tables set domain_id = t.id('d_open') where name = 'Kept';
select t.equal(pg_temp.moved('domain_id = null'), 's2', 'taken out of the Domain, the folder''s');
select t.equal(pg_temp.moved(format('domain_id = %L, folder_id = null', t.id('d_other'))), 's2', 'from one Domain to another Space''s');
select t.equal(t.try('both_spaces', format('insert into public.tables (name, created_by, folder_id, activity_space_id) values (''Spoofed'', %L, %L, %L)',
                                           t.id('both_spaces'), t.id('f_tables'), t.id('s1')),
                     'select t.n(activity_space_id) from public.tables where name = ''Spoofed'''), 's2', 'made in a folder with another Space');
update public.tables set domain_id = t.id('d_other') where name = 'Kept';
update public.tables set domain_id = null, folder_id = null where name = 'Kept';
select t.equal((select t.n(activity_space_id) from public.tables where name = 'Kept'), 's2', 'taken out of everything, it stays');
update public.tables set name = 'Own', description = 'x' where name = 'Own';
select t.equal((select coalesce(t.n(activity_space_id), '-') from public.tables where name = 'Own'), '-', 'a person''s own stays in no Space');

-- The place moved to another Space takes its Tables along; deleted, it leaves
-- them in the Space; the Space deleted, they are in none.
update public.folders set activity_space_id = t.id('s1') where id = t.id('f_tables');
select t.equal((select t.n(activity_space_id) from public.tables where name = 'In a folder'), 's1', 'the folder moved');
update public.domains set activity_space_id = t.id('s2') where id = t.id('d_open');
select t.equal((select t.n(activity_space_id) from public.tables where name = 'In a Domain'), 's2', 'the Domain moved');
update public.domains set activity_space_id = t.id('s1') where id = t.id('d_open');
delete from public.folders where id = t.id('f_tables');
select t.equal((select t.n(activity_space_id) from public.tables where name = 'In a folder'), 's1', 'the folder deleted');
select t.equal(t.try('space_owner', format('delete from public.activity_spaces where id = %L', t.id('s1')),
                     'select string_agg(name || ''='' || coalesce(t.n(activity_space_id), ''-''), '', '' order by name) from public.tables'),
               'In a Domain=-, In a Portfolio=-, In a folder=-, Kept=s2, Own=-', 'the Space deleted');
select t.ok(not has_function_privilege('anon', 'alcon_internal.tables_set_space()', 'execute')
            and not has_function_privilege('authenticated', 'alcon_internal.place_carries_tables()', 'execute'), 'the trigger functions are nobody''s to call');
