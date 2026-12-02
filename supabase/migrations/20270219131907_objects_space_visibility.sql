-- Who sees and manages an Object that is in no Domain: the people of its
-- Space (objects.activity_space_id, 20270219124533).
--
-- Every Object has a Domain today, and its answers stay exactly as they are:
-- each function and policy below keeps its branches and gets one more that
-- looks only at Objects with no domain_id. An Object in a Domain, a private
-- one included, is not opened to its Space, and a Domain's viewer stays one.
--
-- 1. Seen and read by the members of its Space (a Space has no viewers), and
--    as before by the Object's own members and through a linked Domain.
-- 2. Made by a member of the Space, who says which Space. The select policy
--    checks the new row's own columns first, as it does for the Domain:
--    insert ... returning reads the row back before the sets can see it.
-- 3. Managed (invite, remove members, archive, restore, hand over) by the
--    Object's owners and admins and by the Space's owners.
-- 4. Its approvals are decided by the same people, and by who made it.
-- 5. Put in a Domain of another Space, it moves between Spaces: only someone
--    who owns both does that, as when they write its Space. In a Domain of
--    its own Space it is put by its owners and admins who manage the Domain.
--
-- Left as they are, on purpose: objects_domain_move_guard (an Object does
-- not leave its Domain yet, and 5 asks beside it), user_owns_worker_fields
-- (its Space-owner branch follows object_in_space), and readable_column_ids /
-- custom_column_* — a property that belongs to a Domain is not one of an
-- Object in none.
--
-- Guarded: preview branches replay this on an empty database.

do $mig$
begin
  if to_regclass('public.objects') is null or to_regclass('public.domains') is null
     or to_regclass('public.object_domains') is null or to_regclass('public.object_members') is null
     or to_regclass('public.element_objects') is null or to_regclass('public.activity_spaces') is null
     or to_regclass('public.activity_space_members') is null
     or to_regprocedure('public.is_activity_space_member(uuid)') is null
     or to_regprocedure('alcon_internal.is_activity_space_member_as(uuid, uuid)') is null
     or to_regprocedure('alcon_internal.objects_set_space()') is null
     or to_regprocedure('alcon_internal.elements_keep_a_home()') is null then
    raise notice 'objects_space_visibility skipped: base schema not present'; return;
  end if;
  set local lock_timeout = '5s';

  -- 1. The caller's Spaces, as a set: one read per statement, not per row.
  execute $sql$
    create or replace function alcon_internal.my_space_ids()
    returns setof uuid language sql stable security definer set search_path = public as $f$
      select m.activity_space_id from public.activity_space_members m where m.user_id = auth.uid()
    $f$
  $sql$;
  execute 'revoke all on function alcon_internal.my_space_ids() from public, anon';
  execute 'grant execute on function alcon_internal.my_space_ids() to authenticated, service_role';

  execute $sql$
    create or replace function public.user_can_see_object(_object_id uuid)
    returns boolean language sql stable security definer set search_path = public as $f$
      select
        public.user_is_object_member(_object_id)
        or exists (select 1 from objects o
                   where o.id = _object_id and o.domain_id is not null
                     and public.user_can_see_domain(o.domain_id))
        or exists (select 1 from object_domains od
                   where od.object_id = _object_id
                     and public.user_can_see_domain(od.domain_id))
        or exists (select 1 from objects o
                   where o.id = _object_id and o.domain_id is null and o.activity_space_id is not null
                     and public.is_activity_space_member(o.activity_space_id));
    $f$
  $sql$;

  execute $sql$
    create or replace function public.user_can_read_object(_object_id uuid)
    returns boolean language sql stable security definer set search_path = public as $f$
      select
        public.user_is_object_member(_object_id)
        or exists (select 1 from objects o
                   where o.id = _object_id and o.domain_id is not null
                     and public.user_can_read_domain(o.domain_id))
        or exists (select 1 from object_domains od
                   where od.object_id = _object_id
                     and public.user_can_read_domain(od.domain_id))
        or exists (select 1 from objects o
                   where o.id = _object_id and o.domain_id is null and o.activity_space_id is not null
                     and public.is_activity_space_member(o.activity_space_id));
    $f$
  $sql$;

  execute $sql$
    create or replace function alcon_internal.user_can_see_object_as(p_object uuid, p_user uuid)
    returns boolean language sql stable security definer set search_path = public as $f$
      select
        alcon_internal.user_is_object_member_as(p_object, p_user)
        or exists (select 1 from public.objects o
                   where o.id = p_object and o.domain_id is not null
                     and alcon_internal.user_can_see_domain_as(o.domain_id, p_user))
        or exists (select 1 from public.object_domains od
                   where od.object_id = p_object
                     and alcon_internal.user_can_see_domain_as(od.domain_id, p_user))
        or exists (select 1 from public.objects o
                   where o.id = p_object and o.domain_id is null and o.activity_space_id is not null
                     and alcon_internal.is_activity_space_member_as(o.activity_space_id, p_user));
    $f$
  $sql$;

  execute $sql$
    create or replace function alcon_internal.user_can_read_object_as(p_object uuid, p_user uuid)
    returns boolean language sql stable security definer set search_path = public as $f$
      select
        alcon_internal.user_is_object_member_as(p_object, p_user)
        or exists (select 1 from public.objects o
                   where o.id = p_object and o.domain_id is not null
                     and alcon_internal.user_can_read_domain_as(o.domain_id, p_user))
        or exists (select 1 from public.object_domains od
                   where od.object_id = p_object
                     and alcon_internal.user_can_read_domain_as(od.domain_id, p_user))
        or exists (select 1 from public.objects o
                   where o.id = p_object and o.domain_id is null and o.activity_space_id is not null
                     and alcon_internal.is_activity_space_member_as(o.activity_space_id, p_user));
    $f$
  $sql$;

  execute $sql$
    create or replace function alcon_internal.my_readable_object_ids()
    returns setof uuid language sql stable security definer set search_path = public as $f$
      with domains as (select alcon_internal.my_readable_domain_ids() as id)
      select om.object_id from public.object_members om where om.user_id = auth.uid()
      union
      select o.id from public.objects o where o.domain_id in (select id from domains)
      union
      select od.object_id from public.object_domains od where od.domain_id in (select id from domains)
      union
      select o.id from public.objects o
       where o.domain_id is null and o.activity_space_id in (select alcon_internal.my_space_ids())
    $f$
  $sql$;

  execute $sql$
    create or replace function alcon_internal.visible_object_ids()
    returns setof uuid language sql stable security definer set search_path = public as $f$
      with vd as (select alcon_internal.visible_domain_ids() as id)
      select om.object_id from public.object_members om where om.user_id = auth.uid()
      union
      select o.id from public.objects o where o.domain_id in (select id from vd)
      union
      select od.object_id from public.object_domains od where od.domain_id in (select id from vd)
      union
      select o.id from public.objects o
       where o.domain_id is null and o.activity_space_id in (select alcon_internal.my_space_ids());
    $f$
  $sql$;

  -- 2.
  execute 'drop policy if exists "objects select visible" on public.objects';
  -- The row's own columns are checked first: insert ... returning reads the
  -- new row back before my_readable_object_ids can see it.
  execute 'create policy "objects select visible" on public.objects for select to authenticated
    using ((domain_id is not null and domain_id = any (array(select alcon_internal.my_readable_domain_ids())))
           or (domain_id is null and activity_space_id = any (array(select alcon_internal.my_space_ids())))
           or id = any (array(select alcon_internal.my_readable_object_ids())))';

  execute 'drop policy if exists "objects insert authenticated" on public.objects';
  execute 'create policy "objects insert authenticated" on public.objects for insert to authenticated
    with check ((select auth.uid()) is not null
                and ((domain_id is not null and public.user_can_see_domain(domain_id))
                     or (domain_id is null and activity_space_id is not null
                         and public.is_activity_space_member(activity_space_id))))';

  -- 3.
  execute $sql$
    create or replace function alcon_internal.user_manages_scope_as(p_user uuid, p_scope text, p_scope_id uuid)
    returns boolean language sql stable security definer set search_path = '' as $f$
      select p_user is not null and p_scope_id is not null and case p_scope
        when 'space' then exists (
          select 1 from public.activity_space_members m
           where m.activity_space_id = p_scope_id and m.user_id = p_user and m.role = 'owner')
        when 'domain' then exists (
          select 1 from public.domain_members dm
           where dm.domain_id = p_scope_id and dm.user_id = p_user and dm.role in ('owner', 'admin'))
        when 'object' then exists (
          select 1 from public.objects o
            join public.domain_members dm on dm.domain_id = o.domain_id
           where o.id = p_scope_id and dm.user_id = p_user and dm.role in ('owner', 'admin'))
          or exists (
          select 1 from public.objects o
           where o.id = p_scope_id and o.domain_id is null
             and (exists (select 1 from public.object_members om
                           where om.object_id = o.id and om.user_id = p_user and om.role in ('owner', 'admin'))
                  or exists (select 1 from public.activity_space_members m
                              where m.activity_space_id = o.activity_space_id and m.user_id = p_user and m.role = 'owner')))
        else false
      end
    $f$
  $sql$;

  execute $sql$
    create or replace function alcon_internal.user_manages_object(p_object uuid)
    returns boolean language sql stable security definer set search_path = '' as $f$
      select auth.uid() is not null and exists (
        select 1 from public.objects o
         where o.id = p_object
           and case when o.domain_id is not null
                 then alcon_internal.user_manages_scope_as(auth.uid(), 'domain', o.domain_id)
                 else alcon_internal.user_manages_scope_as(auth.uid(), 'object', o.id)
               end
      )
    $f$
  $sql$;

  -- Who manages the Object removes its members: for one in a Domain, its
  -- Domain's owners and admins, as before. The role is asked first because
  -- anon may not call the function.
  execute 'drop policy if exists object_members_delete on public.object_members';
  execute $p$create policy object_members_delete on public.object_members for delete
    using (user_id = (select auth.uid())
           or (pg_has_role('authenticated', 'usage')
               and alcon_internal.user_manages_scope_as((select auth.uid()), 'object', object_id)))$p$;

  -- 4.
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
    ),
    -- In no Domain: the Object's own managers.
    free as (
      select h.object_id from home h join public.objects o on o.id = h.object_id where o.domain_id is null
    )
    select auth.uid() is not null and public.user_can_see_element(p_element) and case
      when exists (select 1 from free f where alcon_internal.user_manages_scope_as(auth.uid(), 'object', f.object_id))
        then true
      when exists (select 1 from domains)
        then exists (select 1 from domains d where public.user_has_domain_role(d.domain_id, array['owner', 'admin']))
      when exists (select 1 from home)
        then exists (select 1 from home h join public.objects o on o.id = h.object_id where o.user_id = auth.uid())
      else exists (select 1 from public.elements e where e.id = p_element and e.owner_id = auth.uid())
    end;
    $f$
  $sql$;

  -- 5. Who may move it is asked in one place, however the Space is written.
  execute $sql$
    create or replace function alcon_internal.objects_set_space()
    returns trigger language plpgsql security definer set search_path = '' as $f$
    begin
      if new.domain_id is not null then
        -- The Domain is locked first and read in a statement of its own: a
        -- Domain that moves meanwhile is waited for and then read as it
        -- moved, or waits for this row and carries it too. Joined to the
        -- Space: while one is deleted, the Domain can still name it.
        perform 1 from public.domains d where d.id = new.domain_id for share;
        select s.id into new.activity_space_id
          from public.domains d
          join public.activity_spaces s on s.id = d.activity_space_id
         where d.id = new.domain_id;
        if not found then
          new.activity_space_id := null;
        end if;
        -- From one Domain to another is asked by objects_domain_move_guard.
        if tg_op = 'INSERT' or old.domain_id is not null or auth.uid() is null
           or old.activity_space_id is null
           or new.activity_space_id is not distinct from old.activity_space_id then
          return new;
        end if;
      else
        if auth.uid() is null then
          return new;
        end if;
        if tg_op = 'INSERT' then
          if new.activity_space_id is null then
            raise exception 'An Object needs a Domain or a Space' using errcode = '23502';
          end if;
          return new;
        end if;
        if new.activity_space_id is not distinct from old.activity_space_id then
          return new;
        end if;
        -- Deleting the Space clears it (FK on delete set null).
        if new.activity_space_id is null
           and not exists (select 1 from public.activity_spaces s where s.id = old.activity_space_id) then
          return new;
        end if;
      end if;
      if new.activity_space_id is null
         or not exists (select 1 from public.activity_space_members m
                         where m.activity_space_id = new.activity_space_id
                           and m.user_id = auth.uid() and m.role = 'owner')
         or (old.activity_space_id is not null
             and not exists (select 1 from public.activity_space_members m
                              where m.activity_space_id = old.activity_space_id
                                and m.user_id = auth.uid() and m.role = 'owner')) then
        raise exception 'Only owners of both Spaces can move this Object' using errcode = '42501';
      end if;
      return new;
    end
    $f$
  $sql$;
  -- An Object written while its Domain moved is where its Domain is.
  execute 'update public.objects o set activity_space_id = d.activity_space_id
    from public.domains d
   where d.id = o.domain_id and o.activity_space_id is distinct from d.activity_space_id';
end $mig$;
