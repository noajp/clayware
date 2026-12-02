-- An Element lives somewhere: in an Object (object_id, or a link in
-- element_objects) or with one person (owner_id).
--
-- An Element with none of the three belonged to no Space, and every policy
-- and helper admitted it to everyone signed in, of every Space: to read, to
-- edit and to delete. One held only by a link was such a row to everyone who
-- could not see the link: the policies read element_objects as the caller.
-- That branch goes, and with it the only way to write such a row:
--
-- 1. elements' four policies, user_can_see_element and its three relatives,
--    visible_element_ids and get_explorer_data admit an Element through its
--    Object, a linked Object or its owner, and nothing else. Their other
--    branches are as they were. An Element held only by links is edited
--    through them (the update's check asked for object_id or owner_id).
-- 2. user_can_manage_approval took an Element with no Object and no owner as
--    anyone's. One held only by links is managed in the linked Objects;
--    otherwise nobody's.
-- 3. Two triggers keep it so, for every writer: an Element cannot be created
--    without a home or lose its last one. When the last one is a link and
--    the Object itself is deleted, the Element goes with it, as the Elements
--    with that object_id do (element_deletions keeps it).
--
-- get_explorer_data's rootElements (Elements in no Object, not personal) is
-- always empty now; the key stays for the app that reads it.
--
-- A row without a home stops the migration rather than disappearing from
-- everyone: give it an object_id or an owner_id, and run it again.
--
-- Guarded: preview branches replay this on an empty database.

do $mig$
declare
  v_count integer;
begin
  if to_regclass('public.elements') is null or to_regclass('public.element_objects') is null
     or to_regclass('public.objects') is null
     or to_regprocedure('alcon_internal.my_readable_object_ids()') is null
     or to_regprocedure('alcon_internal.visible_object_ids()') is null
     or to_regprocedure('alcon_internal.user_can_see_object_as(uuid, uuid)') is null
     or to_regprocedure('alcon_internal.user_can_see_worker(uuid)') is null
     or to_regprocedure('public.alcon_restoring()') is null then
    raise notice 'elements_need_a_home skipped: base schema not present'; return;
  end if;
  set local lock_timeout = '5s';
  -- A write still open when the rows are counted would leave one behind.
  lock table public.elements, public.element_objects in share row exclusive mode;

  select count(*) into v_count from public.elements e
   where e.object_id is null and e.owner_id is null
     and not exists (select 1 from public.element_objects eo where eo.element_id = e.id);
  if v_count > 0 then
    raise exception '% Elements have no Object and no owner. Give each an object_id or an owner_id first', v_count;
  end if;

  -- 1. Who sees it.
  execute 'drop policy if exists "elements select visible" on public.elements';
  execute $p$create policy "elements select visible" on public.elements for select to authenticated
    using (
      owner_id = (select auth.uid())
      or (object_id is not null and object_id = any (array(select alcon_internal.my_readable_object_ids())))
      or exists (select 1 from public.element_objects eo
                  where eo.element_id = elements.id
                    and eo.object_id = any (array(select alcon_internal.my_readable_object_ids())))
    )$p$;

  execute 'drop policy if exists "elements insert allowed" on public.elements';
  execute $p$create policy "elements insert allowed" on public.elements for insert
    with check (
      (owner_id = (select auth.uid()) and (object_id is null or public.user_can_see_object(object_id)))
      or (object_id is not null and public.user_can_see_object(object_id))
    )$p$;

  execute 'drop policy if exists "elements update visible" on public.elements';
  execute $p$create policy "elements update visible" on public.elements for update
    using (
      owner_id = (select auth.uid())
      or (object_id is not null and public.user_can_see_object(object_id))
      or exists (select 1 from public.element_objects eo
                  where eo.element_id = elements.id and public.user_can_see_object(eo.object_id))
    )
    with check (
      (owner_id = (select auth.uid()) and (object_id is null or public.user_can_see_object(object_id)))
      or (object_id is not null and public.user_can_see_object(object_id))
      or (object_id is null and owner_id is null
          and exists (select 1 from public.element_objects eo
                       where eo.element_id = elements.id and public.user_can_see_object(eo.object_id)))
    )$p$;

  execute 'drop policy if exists "elements delete visible" on public.elements';
  execute $p$create policy "elements delete visible" on public.elements for delete
    using (
      owner_id = (select auth.uid())
      or (object_id is not null and public.user_can_see_object(object_id))
      or exists (select 1 from public.element_objects eo
                  where eo.element_id = elements.id and public.user_can_see_object(eo.object_id))
    )$p$;

  execute $sql$
    create or replace function public.user_can_see_element(_element_id uuid)
    returns boolean language sql stable security definer set search_path = public as $f$
      select
        exists (
          select 1 from elements e
          where e.id = _element_id
            and (
              e.owner_id = auth.uid()
              or (e.object_id is not null and public.user_can_see_object(e.object_id))
            )
        )
        or exists (
          select 1 from element_objects eo
          where eo.element_id = _element_id and public.user_can_see_object(eo.object_id)
        );
    $f$
  $sql$;

  execute $sql$
    create or replace function public.user_can_read_element(_element_id uuid)
    returns boolean language sql stable security definer set search_path = public as $f$
      select
        exists (
          select 1 from elements e
          where e.id = _element_id
            and (
              e.owner_id = auth.uid()
              or (e.object_id is not null and public.user_can_read_object(e.object_id))
            )
        )
        or exists (
          select 1 from element_objects eo
          where eo.element_id = _element_id and public.user_can_read_object(eo.object_id)
        );
    $f$
  $sql$;

  execute $sql$
    create or replace function alcon_internal.user_can_see_element_as(p_element uuid, p_user uuid)
    returns boolean language sql stable security definer set search_path = public as $f$
      select
        exists (
          select 1 from public.elements e
          where e.id = p_element
            and (
              e.owner_id = p_user
              or (e.object_id is not null and alcon_internal.user_can_see_object_as(e.object_id, p_user))
            )
        )
        or exists (
          select 1 from public.element_objects eo
          where eo.element_id = p_element and alcon_internal.user_can_see_object_as(eo.object_id, p_user)
        );
    $f$
  $sql$;

  execute $sql$
    create or replace function alcon_internal.user_can_read_element_as(p_element uuid, p_user uuid)
    returns boolean language sql stable security definer set search_path = public as $f$
      select
        exists (
          select 1 from public.elements e
          where e.id = p_element
            and (
              e.owner_id = p_user
              or (e.object_id is not null and alcon_internal.user_can_read_object_as(e.object_id, p_user))
            )
        )
        or exists (
          select 1 from public.element_objects eo
          where eo.element_id = p_element and alcon_internal.user_can_read_object_as(eo.object_id, p_user)
        );
    $f$
  $sql$;

  execute $sql$
    create or replace function alcon_internal.visible_element_ids()
    returns setof uuid language sql stable security definer set search_path = public as $f$
      with vo as (select alcon_internal.visible_object_ids() as id)
      select e.id from public.elements e
       where e.owner_id = auth.uid()
          or e.object_id in (select id from vo)
      union
      select eo.element_id from public.element_objects eo where eo.object_id in (select id from vo);
    $f$
  $sql$;

  execute $sql$
    create or replace function public.get_explorer_data(p_domain_id uuid default null, p_object_id uuid default null)
    returns jsonb language sql stable security definer set search_path = public as $f$
    with
    -- Visibility is asked once per Object and once per Element here, instead
    -- of by row-level security on every row of every table the JSON reads.
    -- The function is security definer, so each filter below restates the
    -- SELECT policy of its table (elements, element_objects,
    -- element_assignees, workers).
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
                   and (
                     p_domain_id is null
                     or o.domain_id = p_domain_id
                     -- object_domains' SELECT policy: the Domain must be readable.
                     or (public.user_can_read_domain(p_domain_id) and exists (
                          select 1 from public.object_domains od
                          where od.object_id = o.id and od.domain_id = p_domain_id
                        ))
                   )
            end
    ),
    -- elements' SELECT policy, for rows with no owner (the only ones listed).
    base_elements as (
      select e.* from public.elements e
      where e.owner_id is null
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

  -- 2. Who manages its approval.
  execute $sql$
    create or replace function public.user_can_manage_approval(p_element uuid)
    returns boolean language sql stable security definer set search_path = public as $f$
    with home as (
      select e.object_id from public.elements e where e.id = p_element and e.object_id is not null
      union
      select eo.object_id from public.element_objects eo join public.elements e on e.id = eo.element_id
       where e.id = p_element and e.object_id is null and e.owner_id is null
    ),
    domains as (
      select o.domain_id from home h join public.objects o on o.id = h.object_id where o.domain_id is not null
      union
      select od.domain_id from home h join public.object_domains od on od.object_id = h.object_id
    )
    select auth.uid() is not null and public.user_can_see_element(p_element) and case
      when exists (select 1 from domains)
        then exists (select 1 from domains d where public.user_has_domain_role(d.domain_id, array['owner', 'admin']))
      when exists (select 1 from home)
        then exists (select 1 from home h join public.objects o on o.id = h.object_id where o.user_id = auth.uid())
      else exists (select 1 from public.elements e where e.id = p_element and e.owner_id = auth.uid())
    end;
    $f$
  $sql$;

  -- 3. It stays somewhere.
  execute $sql$
    create or replace function alcon_internal.elements_keep_a_home()
    returns trigger language plpgsql security definer set search_path = '' as $f$
    begin
      -- restore_element writes the Element before its links, under their names.
      if new.object_id is not null or new.owner_id is not null or public.alcon_restoring() then
        return new;
      end if;
      -- Clearing object_id drops the link that recorded it as the primary
      -- home (sync_element_primary_object): the other links are what is left.
      if tg_op = 'UPDATE' and exists (
        select 1 from public.element_objects eo
         where eo.element_id = new.id
           and not (eo.is_primary and eo.object_id is not distinct from old.object_id)
      ) then
        return new;
      end if;
      raise exception 'An Element needs an Object, or an owner when it is personal'
        using errcode = '23514', hint = 'element_without_home';
    end
    $f$
  $sql$;
  execute 'revoke all on function alcon_internal.elements_keep_a_home() from public';
  execute 'drop trigger if exists elements_keep_a_home on public.elements';
  execute 'create trigger elements_keep_a_home before insert or update of object_id, owner_id on public.elements
    for each row execute function alcon_internal.elements_keep_a_home()';

  execute $sql$
    create or replace function alcon_internal.element_objects_keep_a_home()
    returns trigger language plpgsql security definer set search_path = '' as $f$
    declare
      v_el record;
    begin
      if tg_op = 'UPDATE' and new.element_id = old.element_id then
        return null;
      end if;
      -- Locked, so two links removed at once do not each count the other.
      select e.object_id, e.owner_id into v_el from public.elements e where e.id = old.element_id for update;
      if not found or v_el.object_id is not null or v_el.owner_id is not null or public.alcon_restoring()
         or exists (select 1 from public.element_objects eo where eo.element_id = old.element_id) then
        return null;
      end if;
      if not exists (select 1 from public.objects o where o.id = old.object_id) then
        delete from public.elements where id = old.element_id;
        return null;
      end if;
      raise exception 'This is the Element''s only Object: move it to another one first'
        using errcode = '23514', hint = 'element_without_home';
    end
    $f$
  $sql$;
  execute 'revoke all on function alcon_internal.element_objects_keep_a_home() from public';
  execute 'drop trigger if exists element_objects_keep_a_home on public.element_objects';
  execute 'create trigger element_objects_keep_a_home after delete or update of element_id on public.element_objects
    for each row execute function alcon_internal.element_objects_keep_a_home()';
end $mig$;
