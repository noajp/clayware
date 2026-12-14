-- Who receives a realtime ping against who may read the row
-- (supabase/migrations/20270312090000_realtime_user_pings.sql).
--
-- Run on the local load-test stack (scripts/loadtest/stack.sh), never on a
-- hosted project: it makes people, a Space, Objects, Portfolios and Elements
-- covering the ways in (Space member, Object guest, member of an ancestor
-- Portfolio, owner of a personal Element, another Space, an outsider), then
-- compares, for every person and row, what row-level security returns with
-- what alcon_internal.rt_*_readers returns, and lists the pings a few writes
-- send. Everything is rolled back.
--
--   psql "$LOCAL_DB_URL" -f scripts/loadtest/audience-check.sql
--
-- The first result must be empty (no row where the two disagree).
begin;
-- people
create temp table who(tag text primary key, id uuid);
insert into who values ('owner', gen_random_uuid()), ('member', gen_random_uuid()), ('guest', gen_random_uuid()),
  ('pmember', gen_random_uuid()), ('outsider', gen_random_uuid()), ('personal', gen_random_uuid()), ('other_owner', gen_random_uuid());
insert into auth.users (id, email, aud, role, instance_id) select id, tag || '-' || left(id::text, 6) || '@example.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000' from who;
create or replace function pg_temp.u(t text) returns uuid language sql as $$ select id from who where tag = t $$;
select set_config('request.jwt.claims', json_build_object('sub', pg_temp.u('owner'), 'role', 'authenticated')::text, true);
-- spaces, objects, portfolios, elements
create temp table ids(tag text primary key, id uuid);
do $$
declare s1 uuid; s2 uuid; v uuid; p0 uuid; p1 uuid; x uuid; e uuid; y1 uuid; g int;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.u('owner'), 'role', 'authenticated')::text, true);
  insert into public.activity_spaces (name, created_by) values ('S1', pg_temp.u('owner')) returning id into s1;
  insert into ids values ('s1', s1);
  insert into public.activity_space_members (activity_space_id, user_id, role) values (s1, pg_temp.u('member'), 'member') on conflict do nothing;
  for g in 1..3 loop
    insert into public.objects (name, activity_space_id, user_id) values ('X' || g, s1, pg_temp.u('owner')) returning id into x;
    insert into ids values ('x' || g, x);
    insert into public.elements (title, object_id) values ('E x' || g, x) returning id into e;
    insert into ids values ('e_x' || g, e);
  end loop;
  insert into public.object_members (object_id, user_id, role) values ((select id from ids where tag='x1'), pg_temp.u('guest'), 'viewer');
  insert into public.element_objects (element_id, object_id, is_primary) values ((select id from ids where tag='e_x3'), (select id from ids where tag='x1'), false);
  insert into public.visions (activity_space_id, name, created_by) values (s1, 'V', pg_temp.u('owner')) returning id into v;
  insert into public.strategies (name, created_by, vision_id, activity_space_id) values ('P0', pg_temp.u('owner'), v, s1) returning id into p0;
  insert into public.strategies (name, created_by, vision_id, activity_space_id) values ('P1', pg_temp.u('owner'), v, s1) returning id into p1;
  insert into ids values ('p0', p0), ('p1', p1);
  insert into public.portfolio_children (parent_portfolio_id, child_portfolio_id) values (p0, p1);
  insert into public.portfolio_objects (portfolio_id, object_id) values (p1, (select id from ids where tag='x2'));
  insert into public.portfolio_members (portfolio_id, user_id, role) values (p0, pg_temp.u('pmember'), 'viewer');
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.u('other_owner'), 'role', 'authenticated')::text, true);
  insert into public.activity_spaces (name, created_by) values ('S2', pg_temp.u('other_owner')) returning id into s2;
  insert into ids values ('s2', s2);
  insert into public.objects (name, activity_space_id, user_id) values ('Y1', s2, pg_temp.u('other_owner')) returning id into y1;
  insert into ids values ('y1', y1);
  insert into public.elements (title, object_id) values ('E y1', y1) returning id into e;
  insert into ids values ('e_y1', e);
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.u('personal'), 'role', 'authenticated')::text, true);
  insert into public.elements (title, owner_id) values ('E personal', pg_temp.u('personal')) returning id into e;
  insert into ids values ('e_personal', e);
end $$;

-- RLS, as each person, against the audience functions
create temp table seen(kind text, tag text, who text, rls boolean, aud boolean);
grant all on seen to authenticated; grant select on ids, who to authenticated;
do $$
declare w record; r record; v boolean;
begin
  for w in select * from who loop
    perform set_config('request.jwt.claims', json_build_object('sub', w.id, 'role', 'authenticated')::text, true);
    for r in select * from ids where tag like 'e\_%' or tag like 'x%' or tag = 'y1' or tag like 'p_' loop
      execute 'set local role authenticated';
      if r.tag like 'e\_%' then execute 'select exists (select 1 from public.elements where id = $1)' into v using r.id;
      elsif r.tag like 'p_' then execute 'select exists (select 1 from public.strategies where id = $1)' into v using r.id;
      else execute 'select exists (select 1 from public.objects where id = $1)' into v using r.id; end if;
      execute 'reset role';
      insert into seen values (case when r.tag like 'e\_%' then 'element' when r.tag like 'p_' then 'portfolio' else 'object' end, r.tag, w.tag, v,
        case when r.tag like 'e\_%' then exists (select 1 from alcon_internal.rt_element_readers(array[r.id]) a where a.user_id = w.id)
             when r.tag like 'p_' then exists (select 1 from alcon_internal.rt_strategy_readers(array[r.id]) a where a.user_id = w.id)
             else exists (select 1 from alcon_internal.rt_object_readers(array[r.id]) a where a.user_id = w.id) end);
    end loop;
  end loop;
end $$;
select kind, tag, who, rls, aud from seen where rls is distinct from aud order by 1, 2, 3;
select 'checked', count(*), count(*) filter (where rls), count(*) filter (where rls is distinct from aud) from seen;
select kind || ':' || who, string_agg(tag, ',' order by tag) from seen where rls group by 1 order by 1;

-- What the triggers send
create temp table sent0 as select id from realtime.messages;
update public.elements set title = 'moved title' where id = (select id from ids where tag='e_x3');
update public.elements set order_index = 99 where id = (select id from ids where tag='e_x2');
insert into public.element_comments (element_id, content, author_id) values ((select id from ids where tag='e_x2'), 'hi', pg_temp.u('owner'));
delete from public.element_objects where element_id = (select id from ids where tag='e_x3') and object_id = (select id from ids where tag='x1');
delete from public.elements where id = (select id from ids where tag='e_x1');
-- An Element first in X2, second in X1: the guest sees it only through X1.
do $$ declare e uuid; begin
  insert into public.elements (title, object_id) values ('E x2+x1', (select id from ids where tag='x2')) returning id into e;
  insert into ids values ('e_x2x1', e);
end $$;
insert into public.element_objects (element_id, object_id, is_primary) values ((select id from ids where tag='e_x2x1'), (select id from ids where tag='x1'), false);
delete from public.elements where id = (select id from ids where tag='e_x2x1');
select (select tag from who where 'u:' || who.id = m.topic) as to_whom, m.payload->>'k' k, m.payload->>'op' op,
       (select string_agg(i.tag, ',') from ids i where m.payload->'ids' ? i.id::text) as about
  from realtime.messages m where m.id not in (select id from sent0) order by m.inserted_at, 1;
-- A burst: 20 Elements in one statement reach each reader as one ping.
create temp table sent1 as select id from realtime.messages;
insert into public.elements (title, object_id) select 'burst ' || g, (select id from ids where tag='x3') from generate_series(1, 20) g;
select 'burst messages', count(*) as messages, count(distinct topic) as readers from realtime.messages where id not in (select id from sent1);
rollback;
