-- from: 20270219165031
-- to: 20270219165031
-- until: 20270219183026
-- A Space has one set of settings: what its Domains held is in it, its members
-- read it, its owners change it. Run by run.sh.
set client_min_messages = warning;

create function pg_temp.who(p_sql text) returns text language sql as $$
  select string_agg(name, ' ' order by name) from (select name from t.people union all select 'anon') p where t.ask(name, p_sql) = 'true'
$$;
create function pg_temp.who_can(p_sql text) returns text language sql as $$
  select string_agg(name, ' ' order by name) from (select name from t.people union all select 'anon') p where t.try(name, p_sql) = '1'
$$;
create function pg_temp.of_s1(p_column text) returns text language sql as $$
  select format('select %I::text from public.space_settings where activity_space_id = %L', p_column, t.id('s1'))
$$;

-- Once more: nothing changes, whatever the Domains say by now.
update public.domains set label_colors = '{"New": "red"}', element_types = '["New"]' where id = t.id('d_first');
update public.space_settings set label_colors = label_colors || '{"Kept": "blue"}' where activity_space_id = t.id('s1');
\ir ../migrations/20270219165031_space_settings.sql
select t.ok(not exists (
  select r - 'updated_at' - 'label_colors' from t.settled except select r - 'updated_at' - 'label_colors' from (
    select to_jsonb(s) as r from public.space_settings s union all select to_jsonb(p) from public.element_templates p) q), 'as it was');
select t.equal((select label_colors->>'Kept' || coalesce(label_colors->>'New', '') from public.space_settings where activity_space_id = t.id('s1')), 'blue', 'what the Space set is kept');

-- Read by the Space's members and by who was invited to part of it.
select t.equal(pg_temp.who(format('select (count(*) = 1)::text from public.space_settings where activity_space_id = %L', t.id('s1'))),
               'both_spaces domain_admin domain_member domain_owner domain_viewer guest_object guest_private guest_viewer lead object_owner space_member space_owner vision_member', 'who reads s1''s');
select t.equal(pg_temp.who(format('select (count(*) = 1)::text from public.space_settings where activity_space_id = %L', t.id('s2'))), 'both_spaces other_member other_owner', 'who reads s2''s');
select t.equal(t.ask('anon', 'select count(*)::text from public.space_settings'), 'error 42501', 'signed out');

-- Changed by its owner, through either door.
select t.equal(pg_temp.who_can(format('update public.space_settings set updated_at = now() where activity_space_id = %L', t.id('s1'))), 'space_owner', 'who writes the row');
select t.equal(pg_temp.who_can(format('select public.merge_space_setting(%L, ''label_colors'', ''{"Red": "grey"}'', ''{}'')', t.id('s1'))), 'space_owner', 'who sets a colour');
select t.equal(pg_temp.who_can(format('select public.change_space_types(%L, ''element'', ''Chore'', null)', t.id('s1'))), 'space_owner', 'who adds a type');
select t.equal(t.try('space_member', format('select public.merge_space_setting(%L, ''label_colors'', ''{}'', ''{}'')', t.id('s1'))), 'error 42501', 'a member is told');
select t.equal(t.try('other_owner', format('select public.change_space_types(%L, ''object'', ''X'', null)', t.id('s1'))), 'error 42501', 'so is another Space''s owner');
select t.equal(t.try('space_owner', format('insert into public.space_settings (activity_space_id) values (%L)', t.id('s2'))), 'error 42501', 'no one makes a row');
select t.equal(t.try('space_owner', format('delete from public.space_settings where activity_space_id = %L', t.id('s1'))), 'error 42501', 'or deletes one');
select t.equal(t.try('space_owner', format('update public.space_settings set activity_space_id = %L where activity_space_id = %L', t.id('s2'), t.id('s1'))), 'error 42501', 'or moves one');
select t.equal(t.try('space_owner', format('select public.merge_space_setting(%L, ''updated_at'', ''{}'', ''{}'')', t.id('s1'))), 'error 22023', 'only the settings');

-- A change is of the keys it names.
select t.equal(t.try('space_owner', format('select public.merge_space_setting(%L, ''label_colors'', ''{"Red": "grey"}'', ''{Own}'')', t.id('s1')), pg_temp.of_s1('label_colors')),
               '{"Red": "grey", "red": "teal", "Kept": "blue", "Late": "grey"}', 'a colour set and one removed');
select t.equal(t.try('space_owner', format('select public.merge_space_setting(%L, ''risk_thresholds'', ''{"idle_hours": 5}'', ''{due_soon_days}'')', t.id('s1')), pg_temp.of_s1('risk_thresholds')),
               '{"idle_hours": 5, "stall_minutes": 30}', 'a threshold');
select t.equal(t.try('space_owner', format('select public.change_space_types(%L, ''element'', '' chore '', null)', t.id('s1')), pg_temp.of_s1('element_types')),
               '{bug,Task,Idea,Secret,Chore}', 'a type added, with a capital');
select t.equal(t.try('space_owner', format('select public.change_space_types(%L, ''element'', ''BUG'', null)', t.id('s1')), pg_temp.of_s1('element_types')),
               '{bug,Task,Idea,Secret}', 'one there is');
select t.equal(t.try('space_owner', format('select public.change_space_types(%L, ''element'', null, ''TASK'')', t.id('s1')),
                     format('select element_types::text || element_type_icons::text from public.space_settings where activity_space_id = %L', t.id('s1'))),
               '{bug,Idea,Secret}{"bug": "Bug"}', 'one removed, with its icon');
select t.equal(t.try('space_owner', format('select public.change_space_types(%L, ''object'', null, ''Area'')', t.id('s1')), pg_temp.of_s1('object_types')), '{Project}', 'an Object type removed');

-- A colour picked on a Domain is the Space's, for who may change it.
select t.equal(t.try('domain_owner', format('select public.merge_domain_label_colors(%L, ''{"Red": "grey"}'', ''{}'')', t.id('d_open'))), 'error 42501', 'the owner of a Domain alone');
insert into public.domain_members (domain_id, user_id, role) values (t.id('d_open'), t.id('space_owner'), 'owner'), (t.id('d_nospace'), t.id('domain_owner'), 'owner');
select t.equal(t.try('space_owner', format('select public.merge_domain_label_colors(%L, ''{"Red": "grey"}'', ''{}'')', t.id('d_open')),
                     format('select label_colors->>''Red'' from public.space_settings where activity_space_id = %L', t.id('s1'))), 'grey', 'the owner of both');
select t.equal(t.try('domain_owner', format('select public.merge_domain_label_colors(%L, ''{"X": "grey"}'', ''{}'')', t.id('d_nospace')),
                     format('select label_colors->>''X'' from public.domains where id = %L', t.id('d_nospace'))), 'grey', 'a Domain in no Space');

-- Templates: read by the Space, written by its owner.
select t.equal(pg_temp.who(format('select (count(*) = 1)::text from public.element_templates where id = %L', t.id('tp_bug'))),
               'both_spaces domain_admin domain_member domain_owner domain_viewer lead object_owner space_member space_owner vision_member', 'who reads a template');
select t.equal(pg_temp.who_can(format('update public.element_templates set name = ''X'' where id = %L', t.id('tp_bug'))), 'space_owner', 'who edits it');
select t.equal(pg_temp.who_can(format('delete from public.element_templates where id = %L', t.id('tp_bug'))), 'space_owner', 'who deletes it');
select t.equal(pg_temp.who_can(format('insert into public.element_templates (activity_space_id, name) values (%L, ''New'') returning id', t.id('s1'))), 'space_owner', 'who makes one');
select t.equal(t.try('space_owner', 'insert into public.element_templates (name) values (''New'')'), 'error 42501', 'of nothing');
select t.equal(t.try('space_owner', format('insert into public.element_templates (name, activity_space_id, domain_id) values (''New'', %L, %L)', t.id('s1'), t.id('d_open'))), 'error 23514', 'of two things');
select t.equal(t.try('server', format('delete from public.domains where id = %L', t.id('d_first')),
                     format('select count(*)::text from public.element_templates where id = %L', t.id('tp_bug'))), '1', 'a Domain deleted leaves the Space''s');

-- Due soon is the Space's 7 days, for an Object in no Domain too.
update public.elements set due_date = current_date + 6 where id = t.id('e_open');
insert into public.objects (id, name, activity_space_id) values (t.id('f_due'), 'Free', t.id('s1'));
insert into public.elements (id, title, object_id, status, due_date) values (t.id('fe_due'), 'Free due', t.id('f_due'), 'todo', current_date + 6);
insert into public.element_assignees (element_id, worker_id, role)
select e, w.id, 'assignee' from unnest(array[t.id('e_open'), t.id('fe_due')]) e, public.workers w where w.user_id = t.id('space_member') and w.object_id is null on conflict do nothing;
select t.equal(t.try('server', 'select public.generate_due_soon_notifications()',
  format('select count(distinct element_id)::text from public.notifications where kind = ''due_soon'' and element_id in (%L, %L)', t.id('e_open'), t.id('fe_due'))), '2', 'within the Space''s days');
update public.space_settings set risk_thresholds = '{}' where activity_space_id = t.id('s1');
select t.equal(t.try('server', 'select public.generate_due_soon_notifications()',
  format('select count(*)::text from public.notifications where kind = ''due_soon'' and element_id in (%L, %L)', t.id('e_open'), t.id('fe_due'))), '0', 'within the 3 there are without');

-- A Space made has its settings, and one deleted takes them with it.
select t.equal(t.try('outsider', format('insert into public.activity_spaces (id, name, created_by) values (%L, ''New'', %L)', t.id('s3'), t.id('outsider')),
                     format('select count(*)::text from public.space_settings where activity_space_id = %L', t.id('s3'))), '1', 'a new Space');
select t.equal(t.try('space_owner', format('delete from public.activity_spaces where id = %L', t.id('s1')),
                     format('select count(*)::text from public.space_settings where activity_space_id = %L', t.id('s1'))), '0', 'a Space deleted');
