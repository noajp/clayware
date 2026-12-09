-- get_explorer_data: the same tree, built as json instead of jsonb.
--
-- The tree is made once per call and sent as it is; nobody looks inside it in
-- the database. Building it as json writes the text straight out, where jsonb
-- first parses every row into its binary form and then back to text, so the
-- same answer is built in less than half the time. The keys, values and order
-- are those of the jsonb version; only the return type changes, so the
-- function is dropped and made again with the same grants in one transaction.
--
-- Guarded: preview branches replay this on an empty database.

do $mig$
begin
  if to_regprocedure('public.get_explorer_data(uuid)') is null
     or to_regclass('public.element_objects') is null
     or to_regclass('public.element_assignees') is null
     or to_regclass('public.workers') is null then
    raise notice 'explorer_data_json skipped: get_explorer_data or its tables not present';
    return;
  end if;
  execute 'drop function public.get_explorer_data(uuid)';
  execute $sql$
    create function public.get_explorer_data(p_object_id uuid default null)
     RETURNS json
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
               json_build_object(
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
               json_agg((select row_to_json(r) from (select a.*, vw.obj as worker) r)
                        order by a.assigned_at, a.id) as assignees
        from public.element_assignees a
        left join vis_workers vw on vw.id = a.worker_id
        where a.element_id in (select id from base_elements)
        group by a.element_id
      ),
      enriched as materialized (
        select be.id, be.order_index, be.seq_number,
               (select row_to_json(r) from (
                  select be.*,
                         coalesce(aj.assignees, '[]'::json) as "assignees",
                         to_json(ids.object_ids) as "objectIds",
                         coalesce(array_length(ids.object_ids, 1), 0) > 1 as "isMultiHomed"
                ) r) as obj
        from base_elements be
        left join link_ids l on l.element_id = be.id
        left join assignee_json aj on aj.element_id = be.id
        cross join lateral (
          select coalesce(l.object_ids,
                          case when be.object_id is not null then array[be.object_id]
                               else array[]::uuid[] end) as object_ids
        ) ids
      ),
      obj_elements as (
        select eo.object_id,
               json_agg(en.obj order by en.order_index nulls last, en.seq_number nulls last, en.id) as elements
        from vis_links eo
        join enriched en on en.id = eo.element_id
        where eo.object_id in (select id from scoped_objects)
        group by eo.object_id
      )
      select json_build_object(
        'objects', coalesce((
          select json_agg(
                   (select row_to_json(r) from (
                      select so.*,
                             coalesce(oe.elements, '[]'::json) as "elements",
                             '[]'::json as "children",
                             '[]'::json as "parentIds",
                             false as "isMultiHomed"
                    ) r)
                   order by so.order_index, so.id)
            from scoped_objects so
            left join obj_elements oe on oe.object_id = so.id
        ), '[]'::json),
        'rootElements', '[]'::json
      )
    $fn$
  $sql$;
  execute 'revoke all on function public.get_explorer_data(uuid) from public, anon';
  execute 'grant execute on function public.get_explorer_data(uuid) to authenticated, service_role';
end
$mig$;
