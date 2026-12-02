-- The work of a Space, read at once: its Objects with their Elements, for the
-- caller.
--
-- get_explorer_data reads by Domain, or everything the caller sees in every
-- Space. get_space_explorer_data(p_space_id) reads one Space, Objects in no
-- Domain included, in the same shape. It is a function of its own name: a
-- third argument on get_explorer_data would be a second overload, and the
-- calls made today could not be told apart.
--
-- An Element under another one is a step of it and is not listed; its parent
-- shows it.
--
-- Guarded: preview branches replay this on an empty database.

do $mig$
begin
  if to_regclass('public.objects') is null or to_regclass('public.elements') is null
     or to_regclass('public.element_objects') is null or to_regclass('public.element_assignees') is null
     or to_regclass('public.workers') is null or to_regclass('public.domains') is null
     or to_regprocedure('alcon_internal.my_space_ids()') is null
     or to_regprocedure('alcon_internal.user_can_see_worker(uuid)') is null then
    raise notice 'space_explorer_data skipped: base schema not present'; return;
  end if;

  execute $sql$
    create or replace function public.get_space_explorer_data(p_space_id uuid)
    returns jsonb language sql stable security definer set search_path = public as $f$
    with
    -- Visibility is asked once per Object and once per Element here, instead
    -- of by row-level security on every row of every table the JSON reads.
    -- The function is security definer, so each filter below restates the
    -- SELECT policy of its table (elements, element_objects,
    -- element_assignees, workers).
    vis_objects as (
      select alcon_internal.my_readable_object_ids() as id
    ),
    scoped_objects as (
      select o.*
      from public.objects o
      join vis_objects v on v.id = o.id
      where o.archived_at is null
        and (
          o.activity_space_id = p_space_id
          -- object_domains' SELECT policy: the Domain must be readable.
          or exists (
               select 1 from public.object_domains od
               join public.domains d on d.id = od.domain_id
               where od.object_id = o.id and d.activity_space_id = p_space_id
                 and public.user_can_read_domain(d.id)
             )
        )
    ),
    -- elements' SELECT policy, for rows with no owner and under no other
    -- Element (the only ones listed).
    base_elements as (
      select e.* from public.elements e
      where e.owner_id is null
        and e.parent_id is null
        and (
          (e.object_id is not null and e.object_id in (select id from vis_objects))
          or exists (select 1 from public.element_objects eo
                      where eo.element_id = e.id and eo.object_id in (select id from vis_objects))
        )
    ),
    -- user_can_read_element for every Element: owned by me, or as above.
    readable_elements as (
      select e.id from public.elements e
      where e.owner_id = (select auth.uid())
         or (e.object_id is not null and e.object_id in (select id from vis_objects))
         or exists (select 1 from public.element_objects eo
                     where eo.element_id = e.id and eo.object_id in (select id from vis_objects))
    ),
    -- element_objects' SELECT policy.
    vis_links as (
      select eo.* from public.element_objects eo
      where eo.object_id in (select id from vis_objects)
        and eo.element_id in (select id from readable_elements)
    ),
    elem_objids as (
      select be.id as element_id,
             coalesce(
               (select array_agg(eo.object_id order by eo.order_index, be.seq_number)
                  from vis_links eo where eo.element_id = be.id),
               case when be.object_id is not null then array[be.object_id]
                    else array[]::uuid[] end
             ) as object_ids
      from base_elements be
    ),
    -- Read for every Object below: worked out once.
    enriched as materialized (
      select be.id,
             be.object_id,
             be.order_index,
             be.seq_number,
             to_jsonb(be.*)
               || jsonb_build_object(

                    'assignees',
                      coalesce((select jsonb_agg(
                                  to_jsonb(a.*)
                                  || jsonb_build_object('worker',
                                       (select to_jsonb(w.*) from public.workers w
                                         where w.id = a.worker_id
                                           -- workers' SELECT policy
                                           and (w.user_id = (select auth.uid())
                                                or (w.user_id is null and w.object_id is null and w.activity_space_id is not null
                                                    and public.is_activity_space_member(w.activity_space_id))
                                                or (w.user_id is null and w.object_id is not null
                                                    and w.object_id in (select id from vis_objects))
                                                or alcon_internal.user_can_see_worker(w.id)))))
                                  from public.element_assignees a where a.element_id = be.id), '[]'::jsonb),
                    'objectIds', to_jsonb(eo.object_ids),
                    'isMultiHomed', (coalesce(array_length(eo.object_ids, 1), 0) > 1)
                  ) as obj
      from base_elements be
      join elem_objids eo on eo.element_id = be.id
    ),
    obj_elements as (
      select so.id as object_id,
             coalesce((
               select jsonb_agg(en.obj order by en.order_index nulls last, en.seq_number nulls last)
                 from vis_links eo
                 join enriched en on en.id = eo.element_id
                where eo.object_id = so.id
             ), '[]'::jsonb) as elements
      from scoped_objects so
    )
    select jsonb_build_object(
      'objects', coalesce((
        select jsonb_agg(
                 to_jsonb(so.*)
                 || jsonb_build_object(
                      'elements', oe.elements,
                      'children', '[]'::jsonb,
                      'parentIds', '[]'::jsonb,
                      'isMultiHomed', false
                    )
                 order by so.order_index)
          from scoped_objects so
          join obj_elements oe on oe.object_id = so.id
      ), '[]'::jsonb),
      'rootElements', '[]'::jsonb
    );
    $f$
  $sql$;
  execute 'revoke all on function public.get_space_explorer_data(uuid) from public, anon';
  execute 'grant execute on function public.get_space_explorer_data(uuid) to authenticated, service_role';
end $mig$;
