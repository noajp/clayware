-- The Space of an Object in no Domain, wherever the Space is worked out, and
-- who is told about its work.
--
-- The Space of an Element, a run, a code change, a Worker, a file or a prefix
-- was read through objects.domain_id. An Object in no Domain says its Space
-- itself (objects.activity_space_id); each function below takes that and
-- keeps the rest as it was, so an Object in a Domain is answered the same.
--
-- 1. object_home_space, object_in_space, element_space (which stamps runs and
--    code changes), coordination_element_in_space, work_import_object_in_space,
--    get_now_work, space_attachments (and search_attachments through it),
--    workflow_deployment_guard.
-- 2. The prefix of an Object is counted within its Space: set_object_display_id,
--    rename_object_prefix. set_object_display_id runs as the writer, so the
--    Space of an Object in a Domain still comes through the Domain they read.
-- 3. Notices. The owner of the Object's Domain hears that an Element is done,
--    blocked or commented on. In no Domain that is the Object's owners and
--    admins and its lead; with none of them, the Space's owners.
--    generate_due_soon_notifications no longer needs a Domain (3 days without
--    one).
-- 4. A Portfolio and an Object of different Spaces are not linked: whoever
--    reads a linked Object reads the Portfolio. Asked only when both Spaces
--    are known.
--
-- Guarded: preview branches replay this on an empty database.

do $mig$
begin
  if to_regclass('public.objects') is null or to_regclass('public.domains') is null
     or to_regclass('public.object_domains') is null or to_regclass('public.elements') is null
     or to_regclass('public.strategy_objects') is null or to_regclass('public.strategies') is null
     or to_regclass('public.workflow_templates') is null or to_regclass('public.attachments') is null
     or to_regprocedure('alcon_internal.my_space_ids()') is null
     or to_regprocedure('alcon_internal.element_in_archived_work(uuid)') is null then
    raise notice 'objects_space_derivations skipped: base schema not present'; return;
  end if;
  set local lock_timeout = '5s';

  -- 1.
  execute $sql$
    create or replace function alcon_internal.object_home_space(p_object uuid)
    returns uuid language sql stable security definer set search_path = public as $f$
      select coalesce(
        (select o.activity_space_id from public.objects o where o.id = p_object),
        (select d.activity_space_id from public.objects o
           join public.domains d on d.id = o.domain_id
          where o.id = p_object and d.activity_space_id is not null),
        (select d.activity_space_id from public.object_domains od
           join public.domains d on d.id = od.domain_id
          where od.object_id = p_object and d.activity_space_id is not null
          order by od.is_primary desc limit 1));
    $f$
  $sql$;

  execute $sql$
    create or replace function alcon_internal.object_in_space(p_object uuid, p_space uuid)
    returns boolean language sql stable security definer set search_path = public as $f$
      select exists (select 1 from public.objects o
                      where o.id = p_object and o.activity_space_id = p_space)
          or exists (select 1 from public.objects o join public.domains d on d.id = o.domain_id
                      where o.id = p_object and d.activity_space_id = p_space)
          or exists (select 1 from public.object_domains od join public.domains d on d.id = od.domain_id
                      where od.object_id = p_object and d.activity_space_id = p_space);
    $f$
  $sql$;

  execute $sql$
    create or replace function public.element_space(p_element_id uuid)
    returns uuid language sql stable security definer set search_path = public as $f$
      select coalesce(o.activity_space_id, d.activity_space_id)
      from public.elements e
      join public.objects o on o.id = e.object_id
      left join public.domains d on d.id = o.domain_id
      where e.id = p_element_id
    $f$
  $sql$;

  execute $sql$
    create or replace function public.coordination_element_in_space(p_element_id uuid, p_space_id uuid)
    returns boolean language sql stable security definer set search_path = '' as $f$
      select auth.uid() is not null and p_space_id is not null
        and public.user_can_see_element(p_element_id)
        and exists (
          select 1 from public.elements e join public.objects o
            on o.id = e.object_id or exists (
              select 1 from public.element_objects eo where eo.element_id=e.id and eo.object_id=o.id)
          where e.id=p_element_id
            and public.user_can_see_object(o.id)
            and (o.activity_space_id=p_space_id
              or exists (select 1 from public.domains d where d.id=o.domain_id and d.activity_space_id=p_space_id)
              or exists (select 1 from public.object_domains od join public.domains d on d.id=od.domain_id
                where od.object_id=o.id and d.activity_space_id=p_space_id))
        );
    $f$
  $sql$;

  execute $sql$
    create or replace function alcon_internal.work_import_object_in_space(p_object_id uuid, p_space_id uuid)
    returns boolean language sql stable security definer set search_path = '' as $f$
      select auth.uid() is not null and public.is_activity_space_member(p_space_id)
        and public.user_can_see_object(p_object_id)
        and exists (select 1 from public.objects o where o.id=p_object_id and (
          o.activity_space_id=p_space_id
          or exists(select 1 from public.domains d where d.id=o.domain_id and d.activity_space_id=p_space_id)
          or exists(select 1 from public.object_domains od join public.domains d on d.id=od.domain_id
            where od.object_id=o.id and d.activity_space_id=p_space_id)));
    $f$
  $sql$;

  execute $sql$
    create or replace function public.get_now_work(p_space_id uuid)
    returns jsonb language plpgsql stable security definer set search_path = '' as $f$
    declare
      v_objects uuid[];
      v_elements uuid[];
      v_result jsonb;
    begin
      if auth.uid() is null then raise exception using errcode='42501', message='Sign in to read Space work.'; end if;
      if p_space_id is null then raise exception using errcode='22023', message='Select a Space.'; end if;
      -- Explicit Object membership also admits a guest; Space membership is not
      -- required when canonical visibility grants a narrower view of this Space.
      -- Archived Objects are not current work.
      select coalesce(array_agg(o.id), '{}') into v_objects from public.objects o
      where public.user_can_read_object(o.id)
        and o.archived_at is null
        and (o.activity_space_id=p_space_id
          or exists (select 1 from public.domains d where d.id=o.domain_id and d.activity_space_id=p_space_id)
          or exists (select 1 from public.object_domains od join public.domains d on d.id=od.domain_id
            where od.object_id=o.id and d.activity_space_id=p_space_id));
      select coalesce(array_agg(e.id), '{}') into v_elements from public.elements e
      where public.user_can_read_element(e.id)
        and (e.object_id=any(v_objects) or exists (
          select 1 from public.element_objects eo where eo.element_id=e.id and eo.object_id=any(v_objects)));
      if cardinality(v_objects)>10000 or cardinality(v_elements)>20000 then
        raise exception using errcode='54000', message='This Space exceeds the Now read limit. Open an Object to continue.';
      end if;
      with scoped_workers as materialized (
        select w.* from public.workers w where exists (
          select 1 from public.element_assignees ea where ea.worker_id=w.id and ea.element_id=any(v_elements))
          or w.object_id=any(v_objects)
          or (exists(select 1 from public.activity_space_members mine where mine.activity_space_id=p_space_id and mine.user_id=auth.uid())
            and w.object_id is null
            and exists(select 1 from public.activity_space_members member where member.activity_space_id=p_space_id and member.user_id=w.user_id))
      ), worker_rows as materialized (
        select w.id, to_jsonb(w) || jsonb_build_object('ai_config',null,'email',null,
          'object_id',case when w.object_id=any(v_objects) then w.object_id else null end) as item
        from scoped_workers w
      ), element_rows as (
        select e.id, to_jsonb(e) || jsonb_build_object(
          'object_id',case when e.object_id=any(v_objects) then e.object_id else null end,
          'objectIds', h.ids, 'isMultiHomed',jsonb_array_length(h.ids)>1,
          'objects', h.objects,
          'assignees', coalesce((select jsonb_agg(to_jsonb(ea) || jsonb_build_object('worker',w.item) order by ea.id)
            from public.element_assignees ea left join worker_rows w on w.id=ea.worker_id where ea.element_id=e.id), '[]'::jsonb)
        ) as item
        from public.elements e cross join lateral (
          select coalesce(jsonb_agg(o.id order by o.id),'[]'::jsonb) as ids,
            coalesce(jsonb_agg(jsonb_build_object('id',o.id,'name',o.name) order by o.id),'[]'::jsonb) as objects
          from public.objects o where o.id=any(v_objects) and (o.id=e.object_id or exists (
            select 1 from public.element_objects eo where eo.element_id=e.id and eo.object_id=o.id))
        ) h where e.id=any(v_elements)
      ), edge_rows as (
        select ed.id, case when ed.from_element=any(v_elements) and ed.to_element=any(v_elements)
          then to_jsonb(ed) else jsonb_build_object('id',ed.id,'from_element',ed.from_element,
            'to_element',ed.to_element,'edge_type','depends_on','attributes','{}'::jsonb,'created_at',null,'created_by',null) end as item
        from public.element_edges ed where ed.edge_type='depends_on'
          and (ed.from_element=any(v_elements) or ed.to_element=any(v_elements))
      )
      select jsonb_build_object(
        'elements',coalesce((select jsonb_agg(item order by id) from element_rows),'[]'::jsonb),
        'workers',coalesce((select jsonb_agg(item order by id) from worker_rows),'[]'::jsonb),
        'objects',coalesce((select jsonb_agg(jsonb_build_object('id',o.id,'name',o.name,'domain_id',
          case when exists(select 1 from public.domains d where d.id=o.domain_id and d.activity_space_id=p_space_id
            and public.user_can_read_domain(d.id)) then o.domain_id else null end) order by o.id)
          from public.objects o where o.id=any(v_objects)),'[]'::jsonb),
        'edges',coalesce((select jsonb_agg(item order by id) from edge_rows),'[]'::jsonb),
        'readAt',statement_timestamp()
      ) into v_result;
      -- A single scalar JSON result cannot be silently truncated by PostgREST's
      -- row cap. Never turn resource protection into partial, falsely-ready data.
      if octet_length(v_result::text)>25000000 then
        raise exception using errcode='54000', message='This Space exceeds the Now response limit. Open an Object to continue.';
      end if;
      return v_result;
    end;
    $f$
  $sql$;

  execute $sql$
    create or replace function public.space_attachments(p_space uuid, p_trashed boolean default false)
    returns table(id uuid, path text, name text, size bigint, mime_type text, uploaded_by uuid, created_at timestamp with time zone, deleted_at timestamp with time zone, previous_id uuid, element_id uuid, object_id uuid, strategy_id uuid, folder_id uuid, owner_label text, element_object_id uuid, domain_id uuid, versions integer, element_display_id text)
    language sql stable set search_path = public as $f$
      with recursive chain as (
        select a.id, a.id as root from attachments a where a.previous_id is null
        union all
        select a.id, c.root from attachments a join chain c on a.previous_id = c.id
      ),
      counts as (select root, count(*)::int as n from chain group by root),
      heads as (
        select a.* from attachments a
        where (a.deleted_at is not null) = p_trashed
          and (not p_trashed or a.deleted_at > now() - interval '30 days')
          and not exists (select 1 from attachments n where n.previous_id = a.id)
      )
      select h.id, h.path, h.name, h.size, h.mime_type, h.uploaded_by, h.created_at, h.deleted_at, h.previous_id,
        h.element_id, h.object_id, h.strategy_id, h.folder_id,
        coalesce(e.title, ob.name, s.name, fo.name) as owner_label,
        e.object_id as element_object_id,
        coalesce(eo.domain_id, ob.domain_id, fo.domain_id) as domain_id,
        coalesce(ct.n, 1) as versions,
        e.display_id as element_display_id
      from heads h
      left join chain ch on ch.id = h.id
      left join counts ct on ct.root = ch.root
      left join elements e on e.id = h.element_id
      left join objects eo on eo.id = e.object_id
      left join objects ob on ob.id = h.object_id
      left join domains d on d.id = coalesce(eo.domain_id, ob.domain_id)
      left join strategies s on s.id = h.strategy_id
      left join folders fo on fo.id = h.folder_id
      where coalesce(d.activity_space_id,
                     case when coalesce(eo.domain_id, ob.domain_id) is null then coalesce(eo.activity_space_id, ob.activity_space_id) end,
                     s.activity_space_id, fo.activity_space_id) = p_space
      order by coalesce(h.deleted_at, h.created_at) desc
    $f$
  $sql$;

  execute $sql$
    create or replace function public.workflow_deployment_guard()
    returns trigger language plpgsql security definer set search_path = public as $f$
    begin
      if tg_op = 'UPDATE' then
        new.activity_space_id := old.activity_space_id;
        new.created_by := old.created_by;
        new.updated_at := now();
        if new.template_id <> old.template_id and (select key from workflow_templates where id = new.template_id)
            is distinct from (select key from workflow_templates where id = old.template_id) then
          raise exception 'workflow deployment: a template may only move to another version of the same process';
        end if;
      end if;
      if new.domain_id is not null and not exists (
        select 1 from domains where id = new.domain_id and activity_space_id = new.activity_space_id) then
        raise exception 'workflow deployment: Domain % is not in this Space', new.domain_id;
      end if;
      if new.object_id is not null and not exists (
        select 1 from objects o left join domains d on d.id = o.domain_id
        where o.id = new.object_id and coalesce(o.activity_space_id, d.activity_space_id) = new.activity_space_id) then
        raise exception 'workflow deployment: Object % is not in this Space', new.object_id;
      end if;
      if new.worker_id is not null and not exists (
        select 1 from workers where id = new.worker_id
          and (activity_space_id is null or activity_space_id = new.activity_space_id)) then
        raise exception 'workflow deployment: Worker % is not in this Space', new.worker_id;
      end if;
      return new;
    end;
    $f$
  $sql$;

  -- 2.
  execute $sql$
    create or replace function public.set_object_display_id()
    returns trigger language plpgsql set search_path = public, pg_temp as $f$
    declare
      new_space uuid;
      base text;
      taken text[];
      candidate text;
      n int;
    begin
      if new.prefix is null or new.prefix = '' then
        base := public.generate_prefix(new.name);

        if new.domain_id is null then
          new_space := new.activity_space_id;
        else
          select d.activity_space_id into new_space
          from public.domains d
          where d.id = new.domain_id;
        end if;

        select array_agg(upper(o.prefix)) into taken
        from public.objects o
        left join public.domains d on d.id = o.domain_id
        where o.id is distinct from new.id
          and o.prefix is not null
          and o.prefix <> ''
          and case when o.domain_id is null then o.activity_space_id else d.activity_space_id end is not distinct from new_space;

        candidate := upper(base);
        if taken is not null and candidate = any(taken) then
          n := 2;
          loop
            candidate := upper(base) || n::text;
            exit when taken is null or not (candidate = any(taken));
            n := n + 1;
          end loop;
        end if;

        new.prefix := candidate;
      end if;

      new.display_id := 'OBJ_' || new.prefix;
      return new;
    end;
    $f$
  $sql$;

  execute $sql$
    create or replace function public.rename_object_prefix(p_object_id uuid, p_new_prefix text)
    returns objects language plpgsql security definer set search_path = public, pg_catalog as $f$
    declare
      v_space uuid;
      v_normalized text := upper(p_new_prefix);
      v_result objects;
    begin
      if not user_is_object_member(p_object_id) then
        raise exception 'Not authorized to rename this Object''s prefix'
          using errcode = '42501';
      end if;

      if p_new_prefix is null or p_new_prefix = '' or length(p_new_prefix) > 12
         or v_normalized !~ '^[A-Z0-9]+$' then
        raise exception 'Prefix can only contain letters and numbers, 1-12 characters'
          using errcode = '22023';
      end if;

      select coalesce(o.activity_space_id, d.activity_space_id) into v_space
      from objects o
      left join domains d on d.id = o.domain_id
      where o.id = p_object_id;

      if not found then
        raise exception 'Object not found' using errcode = 'P0002';
      end if;

      if v_space is not null then
        perform pg_advisory_xact_lock(hashtext('object_prefix'), hashtext(v_space::text));
      end if;

      if exists (
        select 1
        from objects o
        left join domains d on d.id = o.domain_id
        where o.id <> p_object_id
          and o.prefix is not null
          and o.prefix <> ''
          and upper(o.prefix) = v_normalized
          and coalesce(o.activity_space_id, d.activity_space_id) is not distinct from v_space
      ) then
        raise exception 'Prefix "%" is already used by another Object in this Space', v_normalized
          using errcode = '23505';
      end if;

      update objects set prefix = v_normalized where id = p_object_id
      returning * into v_result;

      return v_result;
    end
    $f$
  $sql$;

  -- 3.
  execute $sql$
    create or replace function alcon_internal.object_owners_to_notify(p_object uuid)
    returns setof uuid language sql stable security definer set search_path = '' as $f$
      with o as (
        select id, domain_id, lead_id, activity_space_id from public.objects where id = p_object
      ), own as (
        select om.user_id from o join public.object_members om on om.object_id = o.id
         where o.domain_id is null and om.role in ('owner', 'admin')
        union
        select w.user_id from o join public.workers w on w.id = o.lead_id
         where o.domain_id is null and w.user_id is not null
      )
      select d.user_id from o join public.domains d on d.id = o.domain_id where d.user_id is not null
      union
      select user_id from own
      union
      select m.user_id from o join public.activity_space_members m on m.activity_space_id = o.activity_space_id
       where o.domain_id is null and m.role = 'owner' and not exists (select 1 from own)
    $f$
  $sql$;
  execute 'revoke all on function alcon_internal.object_owners_to_notify(uuid) from public';

  execute $sql$
    create or replace function public.notify_element_status()
    returns trigger language plpgsql security definer set search_path = '' as $f$
    declare
      v_actor uuid := auth.uid();
      v_suffix text := case new.status when 'done' then ' is done' else ' is blocked' end;
    begin
      if exists (select 1 from public.element_check_ins ci
        where ci.request_id::text=current_setting('alcon.check_in_request',true)
          and ci.transaction_id=pg_current_xact_id() and ci.element_id=new.id
          and ci.author_id=v_actor and ci.result_updated_at=new.updated_at) then
        return new;
      end if;
      insert into public.notifications (recipient_id, actor_id, kind, element_id, title, body)
      select distinct r.user_id, v_actor, 'status_change', new.id,
        new.title || v_suffix, coalesce(old.status, '—') || ' → ' || new.status
      from (
        select w.user_id from public.element_assignees ea join public.workers w on w.id=ea.worker_id
          where ea.element_id=new.id and w.user_id is not null
        union select new.owner_id where new.owner_id is not null
        union select alcon_internal.object_owners_to_notify(new.object_id)
      ) r where r.user_id is not null and (v_actor is null or r.user_id<>v_actor)
        and alcon_internal.user_can_see_element_as(new.id, r.user_id);
      return new;
    end;
    $f$
  $sql$;

  execute $sql$
    create or replace function public.notify_element_comment()
    returns trigger language plpgsql security definer set search_path = public as $f$
    declare
      v_element text;
      v_author  text := coalesce(nullif(new.author_name, ''), 'Someone');
    begin
      if public.alcon_restoring() then return new; end if;
      select e.title into v_element from elements e where e.id = new.element_id;
      if v_element is null then return new; end if; -- element gone; nothing to say

      -- Named people, whoever wrote the comment. For an agent this is the
      -- whole delivery path. Only people who can see the Element.
      insert into notifications
        (recipient_id, actor_id, actor_name, kind, element_id, comment_id, title, body)
      select distinct m, new.author_id, new.author_name, 'mention',
             new.element_id, new.id,
             v_author || ' mentioned you in ' || v_element, left(new.content, 140)
      from unnest(new.mentions) as m
      where (new.author_id is null or m <> new.author_id)
        and alcon_internal.user_can_read_element_as(new.element_id, m);

      if new.author_kind = 'ai_agent' then
        return new;
      end if;

      -- Written by a person: the users behind assigned Workers, the Element's
      -- owner, the owner of the Domain it lives in (in no Domain, who looks
      -- after the Object), and everyone already in the thread — minus the
      -- author, minus anyone named above, and minus anyone who can no longer
      -- see the Element.
      insert into notifications
        (recipient_id, actor_id, actor_name, kind, element_id, comment_id, title, body)
      select distinct r.user_id, new.author_id, new.author_name, 'comment',
             new.element_id, new.id,
             v_author || ' commented on ' || v_element, left(new.content, 140)
      from (
        select w.user_id
        from element_assignees ea
        join workers w on w.id = ea.worker_id
        where ea.element_id = new.element_id and w.user_id is not null
        union
        select e.owner_id from elements e
        where e.id = new.element_id and e.owner_id is not null
        union
        select n.user_id
        from elements e
        cross join lateral alcon_internal.object_owners_to_notify(e.object_id) as n(user_id)
        where e.id = new.element_id
        union
        select c.author_id
        from element_comments c
        where c.element_id = new.element_id
          and c.author_kind = 'human'
          and c.author_id is not null
      ) r
      where r.user_id is not null
        and (new.author_id is null or r.user_id <> new.author_id)
        and not (r.user_id = any (new.mentions))
        and alcon_internal.user_can_read_element_as(new.element_id, r.user_id);

      return new;
    end
    $f$
  $sql$;

  execute $sql$
    create or replace function public.generate_due_soon_notifications()
    returns void language plpgsql security definer set search_path = public, pg_catalog as $f$
    begin
      insert into notifications (recipient_id, kind, element_id, title, body)
      select c.recipient_id, 'due_soon', c.element_id, c.title, c.body
      from (
        select distinct
          e.id as element_id,
          w.user_id as recipient_id,
          coalesce(e.title, 'Untitled') || ' is due ' || to_char(e.due_date, 'YYYY-MM-DD') as title,
          'Due ' || to_char(e.due_date, 'YYYY-MM-DD') as body
        from elements e
        join objects o on o.id = e.object_id
        left join domains d on d.id = o.domain_id
        join lateral (
          select case
            when jsonb_typeof(d.risk_thresholds -> 'due_soon_days') = 'number'
                 and (d.risk_thresholds ->> 'due_soon_days')::numeric > 0
                 and (d.risk_thresholds ->> 'due_soon_days')::numeric <= 3650
            then (d.risk_thresholds ->> 'due_soon_days')::numeric
            else 3
          end as due_soon_days
        ) t on true
        join element_assignees ea on ea.element_id = e.id
        join workers w on w.id = ea.worker_id
        where w.user_id is not null
          and e.status in ('backlog', 'todo')
          and e.due_date is not null
          and e.due_date >= current_date
          and e.due_date <= current_date + make_interval(days => t.due_soon_days::int)
          and not alcon_internal.element_in_archived_work(e.id)
          and alcon_internal.user_can_see_element_as(e.id, w.user_id)
      ) c
      where c.body is distinct from (
        select n.body
        from notifications n
        where n.element_id = c.element_id
          and n.recipient_id = c.recipient_id
          and n.kind = 'due_soon'
        order by n.created_at desc
        limit 1
      );
    end
    $f$
  $sql$;

  -- 4. After the write, so that who may not link at all is told that first.
  execute $sql$
    create or replace function alcon_internal.strategy_objects_same_space()
    returns trigger language plpgsql security definer set search_path = '' as $f$
    declare
      v_portfolio uuid;
      v_object uuid;
    begin
      select s.activity_space_id into v_portfolio from public.strategies s where s.id = new.strategy_id;
      v_object := alcon_internal.object_home_space(new.object_id);
      if v_portfolio is not null and v_object is not null and v_portfolio <> v_object then
        raise exception 'This Object is in another Space than the Portfolio' using errcode = '23514', hint = 'portfolio_in_another_space';
      end if;
      return null;
    end
    $f$
  $sql$;
  execute 'revoke all on function alcon_internal.strategy_objects_same_space() from public';
  execute 'drop trigger if exists strategy_objects_same_space on public.strategy_objects';
  execute 'create trigger strategy_objects_same_space after insert or update of strategy_id, object_id on public.strategy_objects
    for each row execute function alcon_internal.strategy_objects_same_space()';
end $mig$;
