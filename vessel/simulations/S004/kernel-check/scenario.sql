\set ON_ERROR_STOP 0
-- People: T01, T02 (team leads), M01 (manager), H (owner).
insert into activity_spaces values ('00000000-0000-0000-0000-00000000000a');
insert into auth.users values ('00000000-0000-0000-0000-0000000000a1'), ('00000000-0000-0000-0000-0000000000a2'), ('00000000-0000-0000-0000-0000000000a3'), ('00000000-0000-0000-0000-0000000000a4');
insert into activity_space_members values
  ('00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-0000000000a1', 'member'),
  ('00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-0000000000a2', 'member'),
  ('00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-0000000000a3', 'member'),
  ('00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-0000000000a4', 'owner');
insert into workers values
  ('11111111-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a1', 'T01'),
  ('11111111-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000a2', 'T02'),
  ('11111111-0000-0000-0000-000000000003', '00000000-0000-0000-0000-0000000000a3', 'M01'),
  ('11111111-0000-0000-0000-000000000004', '00000000-0000-0000-0000-0000000000a4', 'H');
insert into sustainments values ('22222222-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', '勤怠');
insert into sustainment_functions values ('33333333-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', '22222222-0000-0000-0000-000000000001', '勤怠', 'published', now(), $j${
  "types": [
    {"key": "employee", "kind": "party", "fields": [{"key": "code", "type": "text"}, {"key": "tl", "type": "worker"}, {"key": "manager", "type": "worker"}]},
    {"key": "ot_request", "kind": "document", "fields": [{"key": "emp", "type": "ref", "ref": "employee"}, {"key": "hours", "type": "number"}]},
    {"key": "attendance", "kind": "fact", "fields": [{"key": "emp", "type": "ref", "ref": "employee"}, {"key": "punches", "type": "number"}]},
    {"key": "delegation", "kind": "document", "fields": [{"key": "from_tl", "type": "worker"}, {"key": "to_tl", "type": "worker"}, {"key": "valid_from", "type": "date"}, {"key": "valid_to", "type": "date"}]}
  ],
  "approvals": [
    {"key": "ot", "type": "ot_request", "steps": [{"label": "TL", "assignee": "emp.tl"}, {"label": "manager", "assignee": "emp.manager", "when": "hours > 2"}]},
    {"key": "att", "type": "attendance", "steps": [{"role": "owner", "ai": true, "when": "punches >= 2"}, {"label": "TL", "assignee": "emp.tl", "when": "punches < 2"}]},
    {"key": "deleg", "type": "delegation", "steps": [{"assignee": "from_tl"}]},
    {"key": "people", "type": "employee", "steps": [{"role": "owner"}]}
  ],
  "delegations": [{"key": "tl_cover", "type": "delegation", "from": "from_tl", "to": "to_tl", "valid_from": "valid_from", "valid_to": "valid_to", "timezone": "Asia/Kolkata"}]
}$j$);

create function t_as(u text) returns void language sql as $$ select set_config('test.uid', u, false) $$;
create function t_put(p_id text, p_type text, p_fields jsonb, p_route smallint[] default null, p_target text default null, p_source text default 'person')
returns void language sql as $$
  insert into sustainment_records (id, activity_space_id, function_id, action, type_key, fields, target_id, source, route)
  values (p_id::uuid, '00000000-0000-0000-0000-00000000000a', '33333333-0000-0000-0000-000000000001', 'assert', p_type, p_fields, p_target::uuid, p_source, p_route) $$;
create function t_confirm(p_target text, p_source text default 'person') returns text language plpgsql as $$
declare v record;
begin
  insert into sustainment_records (activity_space_id, function_id, action, target_id, source, on_behalf_of)
  values ('00000000-0000-0000-0000-00000000000a', '33333333-0000-0000-0000-000000000001', 'confirm', p_target::uuid, p_source,
          '00000000-0000-0000-0000-0000000000a4')  -- a forged on_behalf_of: the kernel must drop it
  returning step, final, on_behalf_of, delegation_id into v;
  return format('ok step=%s final=%s for=%s via=%s', v.step, v.final, v.on_behalf_of, v.delegation_id);
exception when others then return 'refused: ' || sqlerrm;
end $$;
create function t_reverse(p_target text) returns void language sql as $$
  insert into sustainment_records (activity_space_id, function_id, action, target_id, source)
  values ('00000000-0000-0000-0000-00000000000a', '33333333-0000-0000-0000-000000000001', 'reverse', p_target::uuid, 'person') $$;

-- Employees: E104's TL is T01, manager M01.
select t_as('00000000-0000-0000-0000-0000000000a4');
select t_put('44444444-0000-0000-0000-000000000104', 'employee', '{"code": "E104", "tl": "11111111-0000-0000-0000-000000000001", "manager": "11111111-0000-0000-0000-000000000003"}');
select t_put('44444444-0000-0000-0000-000000000103', 'employee', '{"code": "E103", "tl": "11111111-0000-0000-0000-000000000001", "manager": "11111111-0000-0000-0000-000000000003"}');
select t_confirm('44444444-0000-0000-0000-000000000104') as h_confirms_e104, t_confirm('44444444-0000-0000-0000-000000000103') as h_confirms_e103;

\echo '== the claimant never checks their own claim: T01 states an overtime of E104 (TL T01) and is refused'
select t_as('00000000-0000-0000-0000-0000000000a1');
select t_put('55555555-0000-0000-0000-000000000001', 'ot_request', '{"emp": "44444444-0000-0000-0000-000000000104", "hours": "1.0"}', '{1}');
select t_confirm('55555555-0000-0000-0000-000000000001') as t01_own_claim_refused;
select t_as('00000000-0000-0000-0000-0000000000a4');

\echo '== C4 Q2 (1 step): T02 is refused, T01 confirms'
select t_put('55555555-0000-0000-0000-000000000002', 'ot_request', '{"emp": "44444444-0000-0000-0000-000000000104", "hours": "1.0"}', '{1}');
select t_as('00000000-0000-0000-0000-0000000000a2'); select t_confirm('55555555-0000-0000-0000-000000000002') as t02_q2;
select t_as('00000000-0000-0000-0000-0000000000a1'); select t_confirm('55555555-0000-0000-0000-000000000002') as t01_q2;

\echo '== a hand-over T01 -> T02 around today (Asia/Kolkata), confirmed by T01'
select t_as('00000000-0000-0000-0000-0000000000a2');
select t_put('66666666-0000-0000-0000-000000000001', 'delegation', jsonb_build_object('from_tl', '11111111-0000-0000-0000-000000000001', 'to_tl', '11111111-0000-0000-0000-000000000002',
  'valid_from', ((now() at time zone 'Asia/Kolkata')::date - 1)::text, 'valid_to', ((now() at time zone 'Asia/Kolkata')::date + 1)::text));
\echo 'unconfirmed hand-over does not count: T02 on a new Q3'
select t_as('00000000-0000-0000-0000-0000000000a4');
select t_put('55555555-0000-0000-0000-000000000003', 'ot_request', '{"emp": "44444444-0000-0000-0000-000000000104", "hours": "2.5"}', '{1,2}');
select t_as('00000000-0000-0000-0000-0000000000a2'); select t_confirm('55555555-0000-0000-0000-000000000003') as t02_q3_unconfirmed;
select t_confirm('66666666-0000-0000-0000-000000000001') as t02_confirms_own_hand_over;
select t_as('00000000-0000-0000-0000-0000000000a1'); select t_confirm('66666666-0000-0000-0000-000000000001') as t01_confirms_hand_over;

\echo '== Q3 (2 steps): T02 confirms in T01 place; T01 cannot take step 2; M01 can'
select t_as('00000000-0000-0000-0000-0000000000a2'); select t_confirm('55555555-0000-0000-0000-000000000003') as t02_q3;
select t_as('00000000-0000-0000-0000-0000000000a1'); select t_confirm('55555555-0000-0000-0000-000000000003') as t01_q3_step2;
select t_as('00000000-0000-0000-0000-0000000000a3'); select t_confirm('55555555-0000-0000-0000-000000000003') as m01_q3_step2;

\echo '== the hand-over reversed, one outside its days: T02 refused on Q4'
select t_as('00000000-0000-0000-0000-0000000000a1'); select t_reverse('66666666-0000-0000-0000-000000000001');
select t_as('00000000-0000-0000-0000-0000000000a2');
select t_put('66666666-0000-0000-0000-000000000002', 'delegation', '{"from_tl": "11111111-0000-0000-0000-000000000001", "to_tl": "11111111-0000-0000-0000-000000000002", "valid_from": "2026-11-19", "valid_to": "2026-11-20"}');
select t_as('00000000-0000-0000-0000-0000000000a1');
select t_confirm('66666666-0000-0000-0000-000000000002') as t01_confirms_past_hand_over;
select t_as('00000000-0000-0000-0000-0000000000a4');
select t_put('55555555-0000-0000-0000-000000000004', 'ot_request', '{"emp": "44444444-0000-0000-0000-000000000104", "hours": "2.0"}', '{1}');
select t_as('00000000-0000-0000-0000-0000000000a2'); select t_confirm('55555555-0000-0000-0000-000000000004') as t02_q4_outside;

\echo '== C2: the 11-17 attendance of E103 (one punch) waits on T01 only'
select t_as('00000000-0000-0000-0000-0000000000a4');
select t_put('77777777-0000-0000-0000-000000000103', 'attendance', '{"emp": "44444444-0000-0000-0000-000000000103", "punches": "1"}', '{2}', null, 'ai');
select w.name from notifications n join workers w on w.user_id = n.recipient_id where n.sustainment_record_id = '77777777-0000-0000-0000-000000000103' order by 1;
select t_confirm('77777777-0000-0000-0000-000000000103', 'ai') as clay_on_tl_step;

\echo '== a corrected employee: the reference reads the correction (E104 TL becomes T02)'
select t_reverse('44444444-0000-0000-0000-000000000104');
select t_put('44444444-0000-0000-0000-000000001104', 'employee', '{"code": "E104", "tl": "11111111-0000-0000-0000-000000000002", "manager": "11111111-0000-0000-0000-000000000003"}', null, '44444444-0000-0000-0000-000000000104');
select t_confirm('44444444-0000-0000-0000-000000001104') as h_confirms_correction;
select t_put('55555555-0000-0000-0000-000000000005', 'ot_request', '{"emp": "44444444-0000-0000-0000-000000000104", "hours": "1.0"}', '{1}');
select t_as('00000000-0000-0000-0000-0000000000a1'); select t_confirm('55555555-0000-0000-0000-000000000005') as t01_q5;
select t_as('00000000-0000-0000-0000-0000000000a2'); select t_confirm('55555555-0000-0000-0000-000000000005') as t02_q5;

\echo '== shape: on_behalf_of only with its hand-over, only on a confirmation'
select t_as('00000000-0000-0000-0000-0000000000a4');
insert into sustainment_records (activity_space_id, function_id, action, type_key, fields, source, on_behalf_of)
  values ('00000000-0000-0000-0000-00000000000a', '33333333-0000-0000-0000-000000000001', 'assert', 'employee', '{"code": "X"}', 'person', '00000000-0000-0000-0000-0000000000a1')
  returning on_behalf_of as assert_on_behalf_dropped;
