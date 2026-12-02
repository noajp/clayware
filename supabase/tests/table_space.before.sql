\ir fixtures/work.sql
\ir fixtures/oracle.sql
-- Tables placed each way, and one that is only its maker's.
insert into public.folders (id, activity_space_id, name, position, app, scope, created_by)
values (t.id('f_tables'), t.id('s2'), 'Tables', 0, 'tables', 'space', t.id('other_owner')),
       (t.id('f_one'), t.id('s1'), 'Tables', 0, 'tables', 'space', t.id('space_owner'));
insert into public.strategies (id, name, created_by, activity_space_id)
values (t.id('p_tables'), 'Tables', t.id('space_owner'), t.id('s1'));
insert into public.tables (name, created_by, domain_id, strategy_id, folder_id) values
  ('In a Domain', t.id('both_spaces'), t.id('d_open'), null, null),
  ('In a Portfolio', t.id('both_spaces'), null, t.id('p_tables'), null),
  ('In a folder', t.id('both_spaces'), null, null, t.id('f_tables')),
  ('Own', t.id('both_spaces'), null, null, null);
insert into public.dev_control (id, domain_id) values (1, t.id('d_other'))
  on conflict (id) do update set domain_id = excluded.domain_id;
