-- Changes reach the people who may read them as pings on a private channel
-- of their own, u:<user id>, instead of through postgres_changes.
--
-- postgres_changes makes Realtime poll the database for changes
-- (realtime.list_changes) for as long as anything has used it, with or
-- without a subscriber, and check every change against every subscriber's
-- access. Here the database sends, once per statement, one small message to
-- each person who may read what changed:
--   {k, op, ids}  k = el (Elements: the row, its assignees, its homes),
--                     cm (comments on these Elements), ob (Objects),
--                     sc (comments on these Portfolios), nt (notifications),
--                     run (a Clay conversation's run moved: its steps or
--                     state; to the person who started it),
--                     me (what you may read changed: read again; no ids)
--                 op = I, U or D; ids are of the k's rows (for cm, Elements;
--                 for sc, Portfolios), or all:true past 500.
-- No row's values travel: the client reads the rows again, through
-- row-level security. Who receives a ping is decided by the same functions
-- row-level security uses (user_can_read_element_as, ..._object_as,
-- user_can_read_strategy_as): the candidates are gathered from membership
-- and then filtered by them, so nobody receives an id they could not read.
-- Someone who loses sight of a row gets `me`, not its id.
--
-- A channel u:<id> is joined only by that user (rt_user_receive); nobody can
-- send on it from a client (there is no insert policy).
--
-- Guarded: preview branches replay migrations on a database without Realtime
-- or the product's tables.

do $mig$
begin
  if to_regclass('realtime.messages') is null
     or to_regprocedure('realtime.topic()') is null
     or to_regclass('public.elements') is null
     or to_regclass('public.element_objects') is null
     or to_regclass('public.element_assignees') is null
     or to_regclass('public.element_comments') is null
     or to_regclass('public.objects') is null
     or to_regclass('public.object_members') is null
     or to_regclass('public.activity_space_members') is null
     or to_regclass('public.strategies') is null
     or to_regclass('public.strategy_members') is null
     or to_regclass('public.strategy_objects') is null
     or to_regclass('public.strategy_children') is null
     or to_regclass('public.strategy_comments') is null
     or to_regclass('public.notifications') is null
     or to_regclass('public.agent_runs') is null
     or to_regclass('public.agent_run_steps') is null
     or to_regprocedure('alcon_internal.user_can_read_element_as(uuid,uuid)') is null
     or to_regprocedure('alcon_internal.user_can_read_object_as(uuid,uuid)') is null
     or to_regprocedure('alcon_internal.is_activity_space_member_as(uuid,uuid)') is null
     or to_regprocedure('alcon_internal.strategy_role_as(uuid,uuid)') is null
     or to_regprocedure('alcon_internal.strategy_and_ancestors(uuid)') is null then
    raise notice 'realtime user pings skipped: Realtime or the tables it follows are not present';
    return;
  end if;

  -- Who may join u:<id>: that user, to receive.
  execute 'drop policy if exists rt_user_receive on realtime.messages';
  execute $p$
    create policy rt_user_receive on realtime.messages for select to authenticated
      using (extension = 'broadcast' and (select realtime.topic()) = 'u:' || (select auth.uid())::text)
  $p$;

  -- public.user_can_read_strategy for any user.
  execute $f$
    create or replace function alcon_internal.user_can_read_strategy_as(p_strategy uuid, p_user uuid)
    returns boolean language sql stable security definer set search_path = '' as $body$
      select p_user is not null and (
        exists (select 1 from public.strategies s
                 where s.id = p_strategy
                   and (s.created_by = p_user
                        or (s.activity_space_id is not null
                            and alcon_internal.is_activity_space_member_as(s.activity_space_id, p_user))))
        or alcon_internal.strategy_role_as(p_strategy, p_user) is not null
        or exists (select 1 from public.strategy_objects so
                    where so.strategy_id = p_strategy
                      and alcon_internal.user_can_read_object_as(so.object_id, p_user)))
    $body$
  $f$;

  -- Who may read these Objects: the Space's members, the Object's own
  -- people, the members of the Portfolios that hold it and their ancestors —
  -- each kept only if user_can_read_object_as says so.
  execute $f$
    create or replace function alcon_internal.rt_object_readers(p_ids uuid[])
    returns table(id uuid, user_id uuid) language sql stable security definer set search_path = '' as $body$
      with recursive up(object_id, strategy_id) as (
        select so.object_id, so.strategy_id from public.strategy_objects so where so.object_id = any(p_ids)
        union
        select up.object_id, sc.parent_strategy_id
          from public.strategy_children sc join up on sc.child_strategy_id = up.strategy_id
      ), cand as (
        select o.id, m.user_id
          from public.objects o join public.activity_space_members m on m.activity_space_id = o.activity_space_id
         where o.id = any(p_ids)
        union
        select om.object_id, om.user_id from public.object_members om where om.object_id = any(p_ids)
        union
        select up.object_id, sm.user_id from up join public.strategy_members sm on sm.strategy_id = up.strategy_id
      )
      select c.id, c.user_id from cand c
       where c.user_id is not null and alcon_internal.user_can_read_object_as(c.id, c.user_id)
    $body$
  $f$;

  -- Who may read these Elements: their owner and the readers of their homes,
  -- kept only if user_can_read_element_as says so.
  execute $f$
    create or replace function alcon_internal.rt_element_readers(p_ids uuid[])
    returns table(id uuid, user_id uuid) language sql stable security definer set search_path = '' as $body$
      with homes as (
        select e.id as element_id, e.object_id from public.elements e
         where e.id = any(p_ids) and e.object_id is not null
        union
        select eo.element_id, eo.object_id from public.element_objects eo where eo.element_id = any(p_ids)
      ), cand as (
        select h.element_id as id, r.user_id
          from homes h
          join alcon_internal.rt_object_readers(array(select distinct object_id from homes)) r on r.id = h.object_id
        union
        select e.id, e.owner_id from public.elements e where e.id = any(p_ids) and e.owner_id is not null
      )
      select c.id, c.user_id from cand c where alcon_internal.user_can_read_element_as(c.id, c.user_id)
    $body$
  $f$;

  -- Who may read these Portfolios.
  execute $f$
    create or replace function alcon_internal.rt_strategy_readers(p_ids uuid[])
    returns table(id uuid, user_id uuid) language sql stable security definer set search_path = '' as $body$
      with cand as (
        select s.id, s.created_by as user_id from public.strategies s where s.id = any(p_ids)
        union
        select s.id, m.user_id
          from public.strategies s join public.activity_space_members m on m.activity_space_id = s.activity_space_id
         where s.id = any(p_ids)
        union
        select s.id, sm.user_id
          from unnest(p_ids) as s(id)
          join public.strategy_members sm on sm.strategy_id in (select alcon_internal.strategy_and_ancestors(s.id))
        union
        select so.strategy_id, r.user_id
          from public.strategy_objects so
          join alcon_internal.rt_object_readers(array(select so2.object_id from public.strategy_objects so2
                                                       where so2.strategy_id = any(p_ids))) r on r.id = so.object_id
         where so.strategy_id = any(p_ids)
      )
      select c.id, c.user_id from cand c
       where c.user_id is not null and alcon_internal.user_can_read_strategy_as(c.id, c.user_id)
    $body$
  $f$;

  -- Sends one message per user: the ids (pairs aligned by position) that user
  -- may read, as {k, op, ids}; past 500 ids, {k, op, all: true}. One insert,
  -- guarded once: a message that cannot be written (no partition for today
  -- yet, Realtime's table missing) is dropped with a warning and never fails
  -- the write that caused it.
  execute $f$
    create or replace function alcon_internal.rt_send(p_kind text, p_op text, p_ids uuid[], p_users uuid[])
    returns void language plpgsql volatile security definer set search_path = '' as $body$
    begin
      if p_users is null then return; end if;
      insert into realtime.messages (topic, extension, event, payload, private)
      select 'u:' || g.user_id, 'broadcast', 'd',
             case when g.n > 500 then jsonb_build_object('k', p_kind, 'op', p_op, 'all', true)
                  else jsonb_build_object('k', p_kind, 'op', p_op, 'ids', to_jsonb(g.ids)) end,
             true
        from (select x.user_id, array_agg(distinct x.id) filter (where x.id is not null) as ids, count(distinct x.id) as n
                from unnest(p_ids, p_users) as x(id, user_id)
               where x.user_id is not null
               group by x.user_id) g;
    exception when others then
      raise warning 'realtime ping not sent: %', sqlerrm;
    end
    $body$
  $f$;

  -- `me`: read again what you may read. No ids.
  execute $f$
    create or replace function alcon_internal.rt_send_me(p_users uuid[])
    returns void language plpgsql volatile security definer set search_path = '' as $body$
    begin
      if p_users is null then return; end if;
      insert into realtime.messages (topic, extension, event, payload, private)
      select 'u:' || u, 'broadcast', 'd', jsonb_build_object('k', 'me'), true
        from (select distinct u from unnest(p_users) as u where u is not null) x;
    exception when others then
      raise warning 'realtime ping not sent: %', sqlerrm;
    end
    $body$
  $f$;

  -- ---------- Elements ----------
  -- One statement, one message per reader. An UPDATE that only moved
  -- updated_at, a lease (claim_expires_at) or a position (order_index) sends
  -- nothing: nobody watches those move.
  execute $f$
    create or replace function alcon_internal.rt_elements_changed()
    returns trigger language plpgsql security definer set search_path = '' as $body$
    declare
      v_ids uuid[];
      v_users uuid[];
      v_lost uuid[];
    begin
      if tg_op = 'INSERT' then
        select array_agg(r.id), array_agg(r.user_id) into v_ids, v_users
          from alcon_internal.rt_element_readers(array(select id from new_rows)) r;
        perform alcon_internal.rt_send('el', 'I', v_ids, v_users);
      elsif tg_op = 'UPDATE' then
        select array_agg(r.id), array_agg(r.user_id) into v_ids, v_users
          from alcon_internal.rt_element_readers(array(
                 select n.id from new_rows n join old_rows o on o.id = n.id
                  where (to_jsonb(n) - array['updated_at', 'claim_expires_at', 'order_index'])
                        is distinct from (to_jsonb(o) - array['updated_at', 'claim_expires_at', 'order_index']))) r;
        perform alcon_internal.rt_send('el', 'U', v_ids, v_users);
        -- Moved to another home or owner: who could read it before and cannot now.
        select array_agg(distinct b.user_id) into v_lost
          from (select o.id, o.owner_id as user_id from old_rows o join new_rows n on n.id = o.id
                 where (o.object_id, o.owner_id) is distinct from (n.object_id, n.owner_id) and o.owner_id is not null
                union
                select o.id, r.user_id from old_rows o join new_rows n on n.id = o.id
                  join alcon_internal.rt_object_readers(array(
                         select o2.object_id from old_rows o2 join new_rows n2 on n2.id = o2.id
                          where (o2.object_id, o2.owner_id) is distinct from (n2.object_id, n2.owner_id))) r
                    on r.id = o.object_id
                 where (o.object_id, o.owner_id) is distinct from (n.object_id, n.owner_id)) b
         where not alcon_internal.user_can_read_element_as(b.id, b.user_id);
        perform alcon_internal.rt_send_me(v_lost);
      else
        -- Gone: its owner and the readers of the home it had.
        select array_agg(x.id), array_agg(x.user_id) into v_ids, v_users
          from (select o.id, o.owner_id as user_id from old_rows o where o.owner_id is not null
                union
                select o.id, r.user_id from old_rows o
                  join alcon_internal.rt_object_readers(array(select object_id from old_rows where object_id is not null)) r
                    on r.id = o.object_id) x;
        perform alcon_internal.rt_send('el', 'D', v_ids, v_users);
      end if;
      return null;
    end
    $body$
  $f$;

  -- Assignees, comments and homes change what an Element shows: its readers
  -- read it again. A home's link is a ping of its own only when it is a
  -- second home: the first is elements.object_id, which the Element's own
  -- triggers already cover (and which a trigger writes one Element at a time).
  -- A second home removed tells its readers who no longer see the Element to
  -- read again; one removed with its Element (deleted) tells them it is gone.
  execute $f$
    create or replace function alcon_internal.rt_element_parts_changed()
    returns trigger language plpgsql security definer set search_path = '' as $body$
    declare
      v_elements uuid[];
      v_ids uuid[];
      v_users uuid[];
      v_lost uuid[];
    begin
      if tg_table_name = 'element_objects' then
        if tg_op = 'DELETE' then
          select array_agg(o.element_id), array_agg(r.user_id) into v_ids, v_users
            from old_rows o
            join alcon_internal.rt_object_readers(array(select distinct object_id from old_rows where not is_primary)) r
              on r.id = o.object_id
           where not o.is_primary and not exists (select 1 from public.elements e where e.id = o.element_id);
          perform alcon_internal.rt_send('el', 'D', v_ids, v_users);
          v_elements := array(select distinct o.element_id from old_rows o
                               where not o.is_primary and exists (select 1 from public.elements e where e.id = o.element_id));
        else
          v_elements := array(select distinct element_id from new_rows where not is_primary);
        end if;
        if coalesce(cardinality(v_elements), 0) = 0 then return null; end if;
      elsif tg_op = 'DELETE' then
        v_elements := array(select distinct element_id from old_rows);
      elsif tg_op = 'INSERT' then
        v_elements := array(select distinct element_id from new_rows);
      else
        v_elements := array(select element_id from new_rows union select element_id from old_rows);
      end if;
      select array_agg(r.id), array_agg(r.user_id) into v_ids, v_users
        from alcon_internal.rt_element_readers(v_elements) r;
      perform alcon_internal.rt_send(case when tg_table_name = 'element_comments' then 'cm' else 'el' end, 'U', v_ids, v_users);
      if tg_table_name = 'element_objects' and tg_op = 'DELETE' then
        select array_agg(distinct r.user_id) into v_lost
          from old_rows o
          join alcon_internal.rt_object_readers(array(select distinct object_id from old_rows where not is_primary)) r on r.id = o.object_id
         where not o.is_primary and o.element_id = any(v_elements)
           and not alcon_internal.user_can_read_element_as(o.element_id, r.user_id);
        perform alcon_internal.rt_send_me(v_lost);
      end if;
      return null;
    end
    $body$
  $f$;

  -- ---------- Objects ----------
  execute $f$
    create or replace function alcon_internal.rt_objects_changed()
    returns trigger language plpgsql security definer set search_path = '' as $body$
    declare
      v_ids uuid[];
      v_users uuid[];
      v_lost uuid[];
    begin
      if tg_op = 'INSERT' then
        select array_agg(r.id), array_agg(r.user_id) into v_ids, v_users
          from alcon_internal.rt_object_readers(array(select id from new_rows)) r;
        perform alcon_internal.rt_send('ob', 'I', v_ids, v_users);
      else
        select array_agg(r.id), array_agg(r.user_id) into v_ids, v_users
          from alcon_internal.rt_object_readers(array(
                 select n.id from new_rows n join old_rows o on o.id = n.id
                  where (to_jsonb(n) - array['updated_at', 'order_index'])
                        is distinct from (to_jsonb(o) - array['updated_at', 'order_index']))) r;
        perform alcon_internal.rt_send('ob', 'U', v_ids, v_users);
        -- Moved to another Space: its readers there before, now not.
        select array_agg(distinct m.user_id) into v_lost
          from old_rows o join new_rows n on n.id = o.id
          join public.activity_space_members m on m.activity_space_id = o.activity_space_id
         where o.activity_space_id is distinct from n.activity_space_id
           and not alcon_internal.user_can_read_object_as(o.id, m.user_id);
        perform alcon_internal.rt_send_me(v_lost);
      end if;
      return null;
    end
    $body$
  $f$;

  -- Before an Object is deleted, while its people and Portfolios are still
  -- there: its readers learn it is gone, with the Elements it takes along.
  execute $f$
    create or replace function alcon_internal.rt_object_deleting()
    returns trigger language plpgsql security definer set search_path = '' as $body$
    declare
      v_users uuid[];
      v_elements uuid[];
    begin
      select array_agg(r.user_id) into v_users from alcon_internal.rt_object_readers(array[old.id]) r;
      v_elements := array(select e.id from public.elements e where e.object_id = old.id);
      if v_users is not null then
        begin
          insert into realtime.messages (topic, extension, event, payload, private)
          select 'u:' || u, 'broadcast', 'd',
                 jsonb_build_object('k', 'ob', 'op', 'D', 'ids', jsonb_build_array(old.id), 'els', to_jsonb(v_elements)),
                 true
            from (select distinct u from unnest(v_users) as u) x;
        exception when others then
          raise warning 'realtime ping not sent: %', sqlerrm;
        end;
      end if;
      return old;
    end
    $body$
  $f$;

  -- ---------- Portfolio comments ----------
  execute $f$
    create or replace function alcon_internal.rt_strategy_comments_changed()
    returns trigger language plpgsql security definer set search_path = '' as $body$
    declare
      v_ids uuid[];
      v_users uuid[];
    begin
      select array_agg(r.id), array_agg(r.user_id) into v_ids, v_users
        from alcon_internal.rt_strategy_readers(case
               when tg_op = 'DELETE' then array(select distinct strategy_id from old_rows)
               else array(select distinct strategy_id from new_rows) end) r;
      perform alcon_internal.rt_send('sc', 'U', v_ids, v_users);
      return null;
    end
    $body$
  $f$;

  -- ---------- Notifications: their recipient ----------
  execute $f$
    create or replace function alcon_internal.rt_notifications_changed()
    returns trigger language plpgsql security definer set search_path = '' as $body$
    declare
      v_ids uuid[];
      v_users uuid[];
    begin
      if tg_op = 'DELETE' then
        select array_agg(id), array_agg(recipient_id) into v_ids, v_users from old_rows;
      else
        select array_agg(id), array_agg(recipient_id) into v_ids, v_users from new_rows;
      end if;
      perform alcon_internal.rt_send('nt', left(tg_op, 1), v_ids, v_users);
      return null;
    end
    $body$
  $f$;

  -- ---------- Clay's runs: the person who started the conversation ----------
  -- A Clay (Copilot) run is read by whoever started it (agent_runs_select:
  -- no Element, no Portfolio, a conversation or mode copilot). Its reply is
  -- written step by step, so every step written moves it.
  execute $f$
    create or replace function alcon_internal.rt_copilot_runs_changed()
    returns trigger language plpgsql security definer set search_path = '' as $body$
    declare
      v_runs uuid[];
      v_ids uuid[];
      v_users uuid[];
    begin
      if tg_table_name = 'agent_runs' then
        v_runs := array(select id from new_rows);
      elsif tg_op = 'DELETE' then
        v_runs := array(select distinct run_id from old_rows);
      else
        v_runs := array(select distinct run_id from new_rows);
      end if;
      select array_agg(r.id), array_agg(r.triggered_by) into v_ids, v_users
        from public.agent_runs r
       where r.id = any(v_runs)
         and r.element_id is null and r.strategy_id is null
         and (r.ai_session_id is not null or r.mode = 'copilot');
      perform alcon_internal.rt_send('run', 'U', v_ids, v_users);
      return null;
    end
    $body$
  $f$;

  -- ---------- Membership: the member reads again ----------
  execute $f$
    create or replace function alcon_internal.rt_membership_changed()
    returns trigger language plpgsql security definer set search_path = '' as $body$
    begin
      -- Added by another trigger (the creator enrolled in what they just
      -- made): what they made reaches them on its own ping. A membership
      -- removed with what it was of (a Portfolio deleted) still tells them.
      if pg_trigger_depth() > 1 and tg_op = 'INSERT' then return null; end if;
      if tg_op = 'DELETE' then
        perform alcon_internal.rt_send_me(array(select user_id from old_rows));
      elsif tg_op = 'INSERT' then
        perform alcon_internal.rt_send_me(array(select user_id from new_rows));
      else
        perform alcon_internal.rt_send_me(array(select user_id from new_rows union select user_id from old_rows));
      end if;
      return null;
    end
    $body$
  $f$;

  execute 'revoke all on function alcon_internal.user_can_read_strategy_as(uuid, uuid) from public, anon, authenticated';
  execute 'revoke all on function alcon_internal.rt_object_readers(uuid[]) from public, anon, authenticated';
  execute 'revoke all on function alcon_internal.rt_element_readers(uuid[]) from public, anon, authenticated';
  execute 'revoke all on function alcon_internal.rt_strategy_readers(uuid[]) from public, anon, authenticated';
  execute 'revoke all on function alcon_internal.rt_send(text, text, uuid[], uuid[]) from public, anon, authenticated';
  execute 'revoke all on function alcon_internal.rt_send_me(uuid[]) from public, anon, authenticated';

  -- The triggers: one per table and event (transition tables need it).
  execute 'drop trigger if exists rt_elements_ins on public.elements';
  execute 'drop trigger if exists rt_elements_upd on public.elements';
  execute 'drop trigger if exists rt_elements_del on public.elements';
  execute 'create trigger rt_elements_ins after insert on public.elements referencing new table as new_rows for each statement execute function alcon_internal.rt_elements_changed()';
  execute 'create trigger rt_elements_upd after update on public.elements referencing old table as old_rows new table as new_rows for each statement execute function alcon_internal.rt_elements_changed()';
  execute 'create trigger rt_elements_del after delete on public.elements referencing old table as old_rows for each statement execute function alcon_internal.rt_elements_changed()';

  execute 'drop trigger if exists rt_element_assignees_ins on public.element_assignees';
  execute 'drop trigger if exists rt_element_assignees_upd on public.element_assignees';
  execute 'drop trigger if exists rt_element_assignees_del on public.element_assignees';
  execute 'create trigger rt_element_assignees_ins after insert on public.element_assignees referencing new table as new_rows for each statement execute function alcon_internal.rt_element_parts_changed()';
  execute 'create trigger rt_element_assignees_upd after update on public.element_assignees referencing old table as old_rows new table as new_rows for each statement execute function alcon_internal.rt_element_parts_changed()';
  execute 'create trigger rt_element_assignees_del after delete on public.element_assignees referencing old table as old_rows for each statement execute function alcon_internal.rt_element_parts_changed()';

  execute 'drop trigger if exists rt_element_objects_ins on public.element_objects';
  execute 'drop trigger if exists rt_element_objects_del on public.element_objects';
  execute 'create trigger rt_element_objects_ins after insert on public.element_objects referencing new table as new_rows for each statement execute function alcon_internal.rt_element_parts_changed()';
  execute 'create trigger rt_element_objects_del after delete on public.element_objects referencing old table as old_rows for each statement execute function alcon_internal.rt_element_parts_changed()';

  execute 'drop trigger if exists rt_element_comments_ins on public.element_comments';
  execute 'drop trigger if exists rt_element_comments_upd on public.element_comments';
  execute 'drop trigger if exists rt_element_comments_del on public.element_comments';
  execute 'create trigger rt_element_comments_ins after insert on public.element_comments referencing new table as new_rows for each statement execute function alcon_internal.rt_element_parts_changed()';
  execute 'create trigger rt_element_comments_upd after update on public.element_comments referencing old table as old_rows new table as new_rows for each statement execute function alcon_internal.rt_element_parts_changed()';
  execute 'create trigger rt_element_comments_del after delete on public.element_comments referencing old table as old_rows for each statement execute function alcon_internal.rt_element_parts_changed()';

  execute 'drop trigger if exists rt_objects_ins on public.objects';
  execute 'drop trigger if exists rt_objects_upd on public.objects';
  execute 'drop trigger if exists zz_rt_objects_del on public.objects';
  execute 'create trigger rt_objects_ins after insert on public.objects referencing new table as new_rows for each statement execute function alcon_internal.rt_objects_changed()';
  execute 'create trigger rt_objects_upd after update on public.objects referencing old table as old_rows new table as new_rows for each statement execute function alcon_internal.rt_objects_changed()';
  execute 'create trigger zz_rt_objects_del before delete on public.objects for each row execute function alcon_internal.rt_object_deleting()';

  execute 'drop trigger if exists rt_strategy_comments_ins on public.strategy_comments';
  execute 'drop trigger if exists rt_strategy_comments_upd on public.strategy_comments';
  execute 'drop trigger if exists rt_strategy_comments_del on public.strategy_comments';
  execute 'create trigger rt_strategy_comments_ins after insert on public.strategy_comments referencing new table as new_rows for each statement execute function alcon_internal.rt_strategy_comments_changed()';
  execute 'create trigger rt_strategy_comments_upd after update on public.strategy_comments referencing old table as old_rows new table as new_rows for each statement execute function alcon_internal.rt_strategy_comments_changed()';
  execute 'create trigger rt_strategy_comments_del after delete on public.strategy_comments referencing old table as old_rows for each statement execute function alcon_internal.rt_strategy_comments_changed()';

  execute 'drop trigger if exists rt_notifications_ins on public.notifications';
  execute 'drop trigger if exists rt_notifications_upd on public.notifications';
  execute 'drop trigger if exists rt_notifications_del on public.notifications';
  execute 'create trigger rt_notifications_ins after insert on public.notifications referencing new table as new_rows for each statement execute function alcon_internal.rt_notifications_changed()';
  execute 'create trigger rt_notifications_upd after update on public.notifications referencing old table as old_rows new table as new_rows for each statement execute function alcon_internal.rt_notifications_changed()';
  execute 'create trigger rt_notifications_del after delete on public.notifications referencing old table as old_rows for each statement execute function alcon_internal.rt_notifications_changed()';

  execute 'drop trigger if exists rt_agent_run_steps_ins on public.agent_run_steps';
  execute 'drop trigger if exists rt_agent_run_steps_upd on public.agent_run_steps';
  execute 'drop trigger if exists rt_agent_run_steps_del on public.agent_run_steps';
  execute 'drop trigger if exists rt_agent_runs_upd on public.agent_runs';
  execute 'create trigger rt_agent_run_steps_ins after insert on public.agent_run_steps referencing new table as new_rows for each statement execute function alcon_internal.rt_copilot_runs_changed()';
  execute 'create trigger rt_agent_run_steps_upd after update on public.agent_run_steps referencing old table as old_rows new table as new_rows for each statement execute function alcon_internal.rt_copilot_runs_changed()';
  execute 'create trigger rt_agent_run_steps_del after delete on public.agent_run_steps referencing old table as old_rows for each statement execute function alcon_internal.rt_copilot_runs_changed()';
  execute 'create trigger rt_agent_runs_upd after update on public.agent_runs referencing old table as old_rows new table as new_rows for each statement execute function alcon_internal.rt_copilot_runs_changed()';

  execute 'drop trigger if exists rt_activity_space_members_ins on public.activity_space_members';
  execute 'drop trigger if exists rt_activity_space_members_upd on public.activity_space_members';
  execute 'drop trigger if exists rt_activity_space_members_del on public.activity_space_members';
  execute 'create trigger rt_activity_space_members_ins after insert on public.activity_space_members referencing new table as new_rows for each statement execute function alcon_internal.rt_membership_changed()';
  execute 'create trigger rt_activity_space_members_upd after update on public.activity_space_members referencing old table as old_rows new table as new_rows for each statement execute function alcon_internal.rt_membership_changed()';
  execute 'create trigger rt_activity_space_members_del after delete on public.activity_space_members referencing old table as old_rows for each statement execute function alcon_internal.rt_membership_changed()';

  execute 'drop trigger if exists rt_object_members_ins on public.object_members';
  execute 'drop trigger if exists rt_object_members_upd on public.object_members';
  execute 'drop trigger if exists rt_object_members_del on public.object_members';
  execute 'create trigger rt_object_members_ins after insert on public.object_members referencing new table as new_rows for each statement execute function alcon_internal.rt_membership_changed()';
  execute 'create trigger rt_object_members_upd after update on public.object_members referencing old table as old_rows new table as new_rows for each statement execute function alcon_internal.rt_membership_changed()';
  execute 'create trigger rt_object_members_del after delete on public.object_members referencing old table as old_rows for each statement execute function alcon_internal.rt_membership_changed()';

  execute 'drop trigger if exists rt_strategy_members_ins on public.strategy_members';
  execute 'drop trigger if exists rt_strategy_members_upd on public.strategy_members';
  execute 'drop trigger if exists rt_strategy_members_del on public.strategy_members';
  execute 'create trigger rt_strategy_members_ins after insert on public.strategy_members referencing new table as new_rows for each statement execute function alcon_internal.rt_membership_changed()';
  execute 'create trigger rt_strategy_members_upd after update on public.strategy_members referencing old table as old_rows new table as new_rows for each statement execute function alcon_internal.rt_membership_changed()';
  execute 'create trigger rt_strategy_members_del after delete on public.strategy_members referencing old table as old_rows for each statement execute function alcon_internal.rt_membership_changed()';
end
$mig$;
