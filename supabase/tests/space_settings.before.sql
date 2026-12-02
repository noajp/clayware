\ir fixtures/work.sql
\ir fixtures/oracle.sql

-- What s1's Domains hold: d_first comes first by its order, then d_open, the
-- older of the two at 0 (d_late has no order, which counts as 0), then
-- d_late, then d_private.
insert into public.domains (id, name, activity_space_id, user_id, privacy, order_index, created_at) values
  (t.id('d_first'), 'First', t.id('s1'), t.id('domain_owner'), 'workspace', -1, '2026-06-01'),
  (t.id('d_late'), 'Late', t.id('s1'), t.id('domain_owner'), 'workspace', null, '2026-05-01'),
  (t.id('d_nospace'), 'Nowhere', null, t.id('domain_owner'), 'private', 0, '2026-01-01');
update public.domains set order_index = 0, created_at = '2026-04-01' where id = t.id('d_open');
update public.domains set order_index = 3, created_at = '2026-01-01' where id = t.id('d_private');
update public.domains set
  element_types = '["bug"]', object_types = '{}', element_type_icons = '{"BUG": "", "Gone": "Star"}',
  label_colors = '{"Red": "red"}', risk_thresholds = '{"due_soon_days": null, "idle_hours": 12}' where id = t.id('d_first');
update public.domains set
  element_types = '["Bug", "Task"]', object_types = '{Project}', element_type_icons = '{"Bug": "Bug", "task": "Check"}', object_type_icons = '{"project": "Box"}',
  label_colors = '{"Red": "pink", "red": "teal"}', risk_thresholds = '{"due_soon_days": 7, "idle_hours": 99}' where id = t.id('d_open');
update public.domains set
  element_types = '["Idea", 5]', object_types = '{PROJECT,Area}', element_type_icons = '{"bug": "Other", "Idea": 3}', object_type_icons = '{"Project": "Late", "Area": "Map"}',
  label_colors = '{"Late": "grey"}', risk_thresholds = '{"due_soon_days": 1, "stall_minutes": 30}' where id = t.id('d_late');
update public.domains set element_types = '["Secret", "Task"]', label_colors = '{"Late": "red", "Own": "green"}' where id = t.id('d_private');
update public.domains set element_types = '["Nowhere"]', label_colors = '{"X": "red"}' where id = t.id('d_nospace');
update public.domains set element_types = '["Other"]', label_colors = '{"Red": "orange"}' where id = t.id('d_other');

insert into public.element_templates (id, domain_id, name, type, labels, order_index) values
  (t.id('tp_bug'), t.id('d_open'), 'Bug report', 'Bug', '["a", "b"]', 2),
  (t.id('tp_same'), t.id('d_late'), ' bug REPORT', 'Bug', '["b", "a"]', 0),
  (t.id('tp_differs'), t.id('d_late'), 'Bug report', 'Task', '["a", "b"]', 1),
  (t.id('tp_twin'), t.id('d_open'), 'Bug report', 'Bug', '["a", "b"]', 3),
  (t.id('tp_other'), t.id('d_other'), 'Bug report', 'Bug', '["a", "b"]', 0),
  (t.id('tp_nowhere'), t.id('d_nospace'), 'Nowhere', null, '[]', 0);

select t.capture('before');
