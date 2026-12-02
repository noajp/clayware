-- An Element under another one (parent_id) is a step of it: the parent shows
-- it, and the lists of work do not.
--
-- get_now_work, get_my_elements and generate_due_soon_notifications listed
-- every Element, and a step would be counted beside the Element it belongs
-- to and reported due on its own. Nothing else in them changes.
--
-- Guarded: preview branches replay this on an empty database.

do $mig$
begin
  if to_regclass('public.elements') is null or to_regclass('public.objects') is null
     or to_regclass('public.element_assignees') is null or to_regclass('public.workers') is null
     or to_regprocedure('alcon_internal.object_owners_to_notify(uuid)') is null
     or to_regprocedure('alcon_internal.element_in_archived_work(uuid)') is null then
    raise notice 'subelements_not_listed skipped: base schema not present'; return;
  end if;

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
      -- Archived Objects are not current work, and an Element under another
      -- one is a step of it.
      select coalesce(array_agg(o.id), '{}') into v_objects from public.objects o
      where public.user_can_read_object(o.id)
        and o.archived_at is null
        and (o.activity_space_id=p_space_id
          or exists (select 1 from public.domains d where d.id=o.domain_id and d.activity_space_id=p_space_id)
          or exists (select 1 from public.object_domains od join public.domains d on d.id=od.domain_id
            where od.object_id=o.id and d.activity_space_id=p_space_id));
      select coalesce(array_agg(e.id), '{}') into v_elements from public.elements e
      where public.user_can_read_element(e.id)
        and e.parent_id is null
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
    create or replace function public.get_my_elements()
    returns jsonb language sql stable set search_path = public as $f$
    with
    my_workers as (
      select w.* from workers w where w.user_id = auth.uid()
    ),
    mine as (
      select m.* from (
        select e.* from elements e where e.owner_id = auth.uid()
        union
        select e.* from elements e
         where e.id in (
           select ea.element_id from element_assignees ea
            where ea.worker_id in (select id from my_workers)
         )
      ) m
      where m.parent_id is null
        and not alcon_internal.element_in_archived_work(m.id)
    ),
    enriched as (
      select
        e.order_index,
        to_jsonb(e.*) || jsonb_build_object(

          'assignees', coalesce((
            select jsonb_agg(to_jsonb(a.*) || jsonb_build_object('worker', to_jsonb(w.*)))
              from element_assignees a
              left join workers w on w.id = a.worker_id
             where a.element_id = e.id
          ), '[]'::jsonb),
          'objectIds', homes.ids,
          'isMultiHomed', jsonb_array_length(homes.ids) > 1,
          'objects', homes.objs
        ) as obj
      from mine e
      cross join lateral (
        -- Home Objects: the multi-home junction ∪ the primary object_id,
        -- primary first. Objects hidden by RLS and archived Objects drop out.
        select
          coalesce(jsonb_agg(o.id order by (o.id = e.object_id) desc, o.name), '[]'::jsonb) as ids,
          coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'name', o.name)
                             order by (o.id = e.object_id) desc, o.name), '[]'::jsonb) as objs
        from (
          select e.object_id as id where e.object_id is not null
          union
          select eo.object_id from element_objects eo where eo.element_id = e.id
        ) h
        join objects o on o.id = h.id and o.archived_at is null
      ) homes
    )
    select jsonb_build_object(
      'workers', coalesce((select jsonb_agg(to_jsonb(w.*)) from my_workers w), '[]'::jsonb),
      'elements', coalesce((
        select jsonb_agg(en.obj order by en.order_index nulls last) from enriched en
      ), '[]'::jsonb)
    );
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
          and e.parent_id is null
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
end $mig$;
