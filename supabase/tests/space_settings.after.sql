set client_min_messages = warning;

select t.capture('after');
select t.ok((select count(*) > 5000 from t.answers where label = 'before'), 'the oracle asked');
-- Nothing else is answered otherwise. Due soon: what was due in two days is
-- within the Space's 7 as within the 3 there were.
select t.same('^rows of (space_settings|element_templates)$');

create function pg_temp.settings(p_space text) returns jsonb language sql as $$
  select to_jsonb(s) - 'activity_space_id' - 'updated_at' from public.space_settings s where s.activity_space_id = t.id(p_space)
$$;
-- As mergeTypes, mergeLabelColors and mergeThresholds show them.
do $$
declare
  s1 jsonb := pg_temp.settings('s1');
begin
  perform t.equal(s1->>'element_types', '["bug", "Task", "Idea", "Secret"]', 'Element types');
  perform t.equal(s1->>'object_types', '["Project", "Area"]', 'Object types');
  perform t.equal(s1->>'element_type_icons', '{"bug": "Bug", "Task": "Check"}', 'Element type icons');
  perform t.equal(s1->>'object_type_icons', '{"Area": "Map", "Project": "Box"}', 'Object type icons');
  perform t.equal(s1->>'label_colors', '{"Own": "green", "Red": "red", "red": "teal", "Late": "grey"}', 'label colours');
  perform t.equal(s1->>'risk_thresholds', '{"idle_hours": 12, "due_soon_days": 7, "stall_minutes": 30}', 'thresholds');
  perform t.equal(pg_temp.settings('s2')->>'element_types', '["Other"]', 'Element types of s2');
  perform t.equal(pg_temp.settings('s2')->>'label_colors', '{"Red": "orange"}', 'label colours of s2');
  perform t.equal((select count(*)::text from public.space_settings), (select count(*)::text from public.activity_spaces), 'a row a Space');
end $$;
-- The first of those alike is the Space's; the others stay where they were.
select t.equal((select string_agg(x || '>' || coalesce((select s.name from public.element_templates p join public.activity_spaces s on s.id = p.activity_space_id where p.id = t.id(x)), '-')
                                  || coalesce(' ' || (select d.name from public.element_templates p join public.domains d on d.id = p.domain_id where p.id = t.id(x)), ''), ', ' order by x)
                  from unnest(array['tp_bug', 'tp_same', 'tp_differs', 'tp_twin', 'tp_other', 'tp_nowhere']) x),
               'tp_bug>Space one, tp_differs>Space one, tp_nowhere>- Nowhere, tp_other>Space two, tp_same>- Late, tp_twin>- Open', 'templates');
create table t.settled as select to_jsonb(s) as r from public.space_settings s union all select to_jsonb(p) from public.element_templates p;
