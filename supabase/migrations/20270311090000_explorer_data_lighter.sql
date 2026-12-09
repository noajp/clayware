-- get_explorer_data: the same tree, made in one pass and with less in it.
--
-- Each Object's Elements and each Element's Objects are grouped once instead
-- of scanned again for every Object and every Element, so the work grows with
-- the number of Elements, not with Objects × Elements. Asked for one Object
-- (p_object_id), only that Object's Elements are made, not every Element the
-- viewer reads. A Worker's visibility is asked once per Worker, not once per
-- assignment, and an assignee carries only the Worker columns the screens
-- read; the rest of a Worker is read from the Worker lists. Every list has
-- one order: assignees in the order they were assigned, and Objects and
-- Elements that tie on their position by id.
--
-- Guarded: preview branches replay this on an empty database.

do $mig$
begin
  if to_regprocedure('public.get_explorer_data(uuid)') is null
     or to_regclass('public.element_objects') is null
     or to_regclass('public.element_assignees') is null
     or to_regclass('public.workers') is null then
    raise notice 'explorer_data_lighter skipped: get_explorer_data or its tables not present';
    return;
  end if;
  execute $sql$
    create or replace function public.get_explorer_data(p_object_id uuid default null)
     RETURNS jsonb
     LANGUAGE sql
     STABLE SECURITY DEFINER
     SET search_path TO 'public'
    AS $fn$
      -- Visibility is asked once per Object, once per Element and once per
      -- Worker here, instead of by row-level security on every row of every
      -- table the JSON reads. The function is security definer, so each filter
      -- below restates the SELECT policy of its table (elements,
      -- element_objects, element_assignees, workers).
      with
      vis_objects as (
        select o.id from public.objects o where public.user_can_read_object(o.id)
      ),
      scoped_objects as (
        select o.*
        from public.objects o
        join vis_objects v on v.id = o.id
        where case
                when p_object_id is not null then o.id = p_object_id
                else o.archived_at is null
              end
      ),
      readable_elements as (
        select e.id from public.elements e
        where e.owner_id = (select auth.uid())
           or (e.object_id is not null and e.object_id in (select id from vis_objects))
           or exists (select 1 from public.element_objects eo
                       where eo.element_id = e.id and eo.object_id in (select id from vis_objects))
      ),
      vis_links as materialized (
        select eo.* from public.element_objects eo
        where eo.object_id in (select id from vis_objects)
          and eo.element_id in (select id from readable_elements)
      ),
      listed as (
        select distinct eo.element_id as id
        from vis_links eo
        where eo.object_id in (select id from scoped_objects)
      ),
      base_elements as materialized (
        select e.* from public.elements e
        join listed l on l.id = e.id
        where e.owner_id is null
      ),
      link_ids as (
        select eo.element_id, array_agg(eo.object_id order by eo.order_index, eo.object_id) as object_ids
        from vis_links eo
        where eo.element_id in (select id from base_elements)
        group by eo.element_id
      ),
      vis_workers as (
        select w.id,
               -- What the screens read of an assignee's Worker (names, avatars, the
               -- AI badge and runner, reachability, capacity); the rest of the row
               -- is read from the Worker lists, not from here.
               jsonb_build_object(
                 'id', w.id, 'name', w.name, 'avatar_url', w.avatar_url, 'type', w.type,
                 'user_id', w.user_id, 'role', w.role, 'status', w.status,
                 'ai_model', w.ai_model, 'ai_config', w.ai_config,
                 'capacity_hours_per_day', w.capacity_hours_per_day
               ) as obj
        from public.workers w
        where w.id in (select a.worker_id from public.element_assignees a
                        where a.element_id in (select id from base_elements))
          and (w.user_id = (select auth.uid())
               or (w.user_id is null and w.object_id is null and w.activity_space_id is not null
                   and public.is_activity_space_member(w.activity_space_id))
               or (w.user_id is null and w.object_id is not null
                   and w.object_id in (select id from vis_objects))
               or alcon_internal.user_can_see_worker(w.id))
      ),
      assignee_json as (
        select a.element_id,
               jsonb_agg(to_jsonb(a.*) || jsonb_build_object('worker', vw.obj)
                         order by a.assigned_at, a.id) as assignees
        from public.element_assignees a
        left join vis_workers vw on vw.id = a.worker_id
        where a.element_id in (select id from base_elements)
        group by a.element_id
      ),
      enriched as materialized (
        select be.id, be.order_index, be.seq_number,
               to_jsonb(be.*)
                 || jsonb_build_object(
                      'assignees', coalesce(aj.assignees, '[]'::jsonb),
                      'objectIds', to_jsonb(coalesce(l.object_ids,
                                     case when be.object_id is not null then array[be.object_id]
                                          else array[]::uuid[] end)),
                      'isMultiHomed', (coalesce(array_length(coalesce(l.object_ids,
                                     case when be.object_id is not null then array[be.object_id]
                                          else array[]::uuid[] end), 1), 0) > 1)
                    ) as obj
        from base_elements be
        left join link_ids l on l.element_id = be.id
        left join assignee_json aj on aj.element_id = be.id
      ),
      obj_elements as (
        select eo.object_id,
               jsonb_agg(en.obj order by en.order_index nulls last, en.seq_number nulls last, en.id) as elements
        from vis_links eo
        join enriched en on en.id = eo.element_id
        where eo.object_id in (select id from scoped_objects)
        group by eo.object_id
      )
      select jsonb_build_object(
        'objects', coalesce((
          select jsonb_agg(
                   to_jsonb(so.*)
                   || jsonb_build_object(
                        'elements', coalesce(oe.elements, '[]'::jsonb),
                        'children', '[]'::jsonb,
                        'parentIds', '[]'::jsonb,
                        'isMultiHomed', false
                      )
                   order by so.order_index, so.id)
            from scoped_objects so
            left join obj_elements oe on oe.object_id = so.id
        ), '[]'::jsonb),
        'rootElements', '[]'::jsonb
      )
    $fn$
  $sql$;
  execute 'revoke all on function public.get_explorer_data(uuid) from public, anon';
  execute 'grant execute on function public.get_explorer_data(uuid) to authenticated, service_role';
end
$mig$;
