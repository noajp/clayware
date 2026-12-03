-- The Domains' tables, columns, functions and policies.
--
-- There has been no Domain since 20270219183026, and nothing of the product
-- reads or writes one. A Space holds its Objects, and an Object's people are
-- the Space's members and its own.
--
-- 1. Who sees, reads and manages an Object.
-- 2. The Space of an Object, an Element, a Table, a Worker.
-- 3. What the screens and Clay read: the answers have no domain_id, and
--    list_assignable_workers and get_explorer_data no p_domain_id. Each is
--    dropped and made again: with two of a name, PostgREST could not choose.
-- 4. Invitations are to a Space or an Object.
-- 5. Properties, files, boards, templates, reactions and links.
-- 6. Who may decide: the refusals speak of the Object.
-- 7. The columns, with the rules that name them.
-- 8. The tables, and the functions that were only theirs. The approaches were
--    a Domain's plan, and go with it.
--
-- It stops, with nothing done, while a Domain or a row of one is left.
--
-- Guarded: preview branches replay this on an empty database. Running it again
-- finds no table of Domains.

do $mig$
declare
  v_left integer;
begin
  if to_regclass('public.domains') is null or to_regclass('public.objects') is null
     or to_regprocedure('public.user_can_see_domain(uuid)') is null
     or to_regprocedure('alcon_internal.user_manages_scope_as(uuid, text, uuid)') is null then
    raise notice 'drop_domains skipped: base schema not present'; return;
  end if;
  set local lock_timeout = '5s';

  execute $q$
    select (select count(*) from public.domains) + (select count(*) from public.domain_approaches)
         + (select count(*) from public.objects where domain_id is not null)
         + (select count(*) from public.custom_columns where domain_id is not null)
         + (select count(*) from public.element_templates where domain_id is not null)
         + (select count(*) from public.element_reactions where domain_id is not null)
         + (select count(*) from public.artifact_links where domain_id is not null)
         + (select count(*) from public.membership_invitations where domain_id is not null)
         + (select count(*) from public.phases where activity_space_id is null)
         + (select count(*) from public.folders where scope = 'domain')
         + (select count(*) from public.boards where subject_kind = 'domain')
         + (select count(*) from public.widgets where origin_kind = 'domain')
         + (select count(*) from public.home_pins where entity_type = 'domain')
         + (select count(*) from public.intent_bindings where target_type = 'domain')
  $q$ into v_left;
  if v_left > 0 then
    raise exception '% rows still belong to a Domain', v_left;
  end if;

  -- 1. Who sees, reads and manages an Object: its Space and its own members.
  execute $sql$
    create or replace function public.user_can_see_object(_object_id uuid)
     RETURNS boolean
     LANGUAGE sql
     STABLE SECURITY DEFINER
     SET search_path TO 'public'
    as $fn$
      select public.user_is_object_member(_object_id)
          or exists (select 1 from objects o
                      where o.id = _object_id and o.activity_space_id is not null
                        and public.is_activity_space_member(o.activity_space_id));
    $fn$
  $sql$;
  execute $sql$
    create or replace function public.user_can_read_object(_object_id uuid)
     RETURNS boolean
     LANGUAGE sql
     STABLE SECURITY DEFINER
     SET search_path TO 'public'
    as $fn$
      select alcon_internal.user_is_on_object_as(_object_id, auth.uid())
          or exists (select 1 from objects o
                      where o.id = _object_id and o.activity_space_id is not null
                        and public.is_activity_space_member(o.activity_space_id));
    $fn$
  $sql$;
  execute $sql$
    create or replace function alcon_internal.user_can_see_object_as(p_object uuid, p_user uuid)
     RETURNS boolean
     LANGUAGE sql
     STABLE SECURITY DEFINER
     SET search_path TO 'public'
    as $fn$
      select alcon_internal.user_is_object_member_as(p_object, p_user)
          or exists (select 1 from public.objects o
                      where o.id = p_object and o.activity_space_id is not null
                        and alcon_internal.is_activity_space_member_as(o.activity_space_id, p_user));
    $fn$
  $sql$;
  execute $sql$
    create or replace function alcon_internal.user_can_read_object_as(p_object uuid, p_user uuid)
     RETURNS boolean
     LANGUAGE sql
     STABLE SECURITY DEFINER
     SET search_path TO 'public'
    as $fn$
      select alcon_internal.user_is_on_object_as(p_object, p_user)
          or exists (select 1 from public.objects o
                      where o.id = p_object and o.activity_space_id is not null
                        and alcon_internal.is_activity_space_member_as(o.activity_space_id, p_user));
    $fn$
  $sql$;
  execute $sql$
    create or replace function alcon_internal.user_reaches_object_as(p_object uuid, p_user uuid)
     RETURNS boolean
     LANGUAGE sql
     STABLE SECURITY DEFINER
     SET search_path TO ''
    as $fn$
      select exists (select 1 from public.objects o
                      where o.id = p_object and o.activity_space_id is not null
                        and alcon_internal.is_activity_space_member_as(o.activity_space_id, p_user))
    $fn$
  $sql$;
  execute $sql$
    create or replace function alcon_internal.visible_object_ids()
     RETURNS SETOF uuid
     LANGUAGE sql
     STABLE SECURITY DEFINER
     SET search_path TO 'public'
    as $fn$
      select om.object_id from public.object_members om where om.user_id = auth.uid() and om.role <> 'viewer'
      union
      select o.id from public.objects o where o.activity_space_id in (select alcon_internal.my_space_ids());
    $fn$
  $sql$;
  execute $sql$
    create or replace function alcon_internal.my_readable_object_ids()
     RETURNS SETOF uuid
     LANGUAGE sql
     STABLE SECURITY DEFINER
     SET search_path TO 'public'
    as $fn$
      select om.object_id from public.object_members om where om.user_id = auth.uid()
      union
      select o.id from public.objects o where o.activity_space_id in (select alcon_internal.my_space_ids())
    $fn$
  $sql$;
  execute $sql$
    create or replace function alcon_internal.user_manages_scope_as(p_user uuid, p_scope text, p_scope_id uuid)
     RETURNS boolean
     LANGUAGE sql
     STABLE SECURITY DEFINER
     SET search_path TO ''
    as $fn$
      select p_user is not null and p_scope_id is not null and case p_scope
        when 'space' then exists (
          select 1 from public.activity_space_members m
           where m.activity_space_id = p_scope_id and m.user_id = p_user and m.role = 'owner')
        when 'object' then exists (
          select 1 from public.objects o
           where o.id = p_scope_id
             and (exists (select 1 from public.object_members om
                           where om.object_id = o.id and om.user_id = p_user and om.role in ('owner', 'admin'))
                  or exists (select 1 from public.activity_space_members m
                              where m.activity_space_id = o.activity_space_id and m.user_id = p_user and m.role = 'owner')))
        else false
      end
    $fn$
  $sql$;
  execute $sql$
    create or replace function alcon_internal.user_manages_object(p_object uuid)
     RETURNS boolean
     LANGUAGE sql
     STABLE SECURITY DEFINER
     SET search_path TO ''
    as $fn$
      select auth.uid() is not null and alcon_internal.user_manages_scope_as(auth.uid(), 'object', p_object)
    $fn$
  $sql$;
  execute $sql$
    create or replace function alcon_internal.object_owners_to_notify(p_object uuid)
     RETURNS SETOF uuid
     LANGUAGE sql
     STABLE SECURITY DEFINER
     SET search_path TO ''
    as $fn$
      with o as (
        select id, lead_id, activity_space_id from public.objects where id = p_object
      ), own as (
        select om.user_id from o join public.object_members om on om.object_id = o.id
         where om.role in ('owner', 'admin')
        union
        select w.user_id from o join public.workers w on w.id = o.lead_id
          join public.activity_space_members m on m.activity_space_id = o.activity_space_id and m.user_id = w.user_id
      )
      select user_id from own
      union
      select m.user_id from o join public.activity_space_members m on m.activity_space_id = o.activity_space_id
       where m.role = 'owner' and not exists (select 1 from own)
    $fn$
  $sql$;
  execute $sql$
    create or replace function public.user_can_manage_approval(p_element uuid)
     RETURNS boolean
     LANGUAGE sql
     STABLE SECURITY DEFINER
     SET search_path TO 'public'
    as $fn$
      with home as (
        select e.object_id from public.elements e where e.id = p_element and e.object_id is not null
        union
        select eo.object_id from public.element_objects eo join public.elements e on e.id = eo.element_id
         where e.id = p_element and e.object_id is null and e.owner_id is null
      )
      select auth.uid() is not null and public.user_can_see_element(p_element) and case
        when exists (select 1 from home h where alcon_internal.user_manages_scope_as(auth.uid(), 'object', h.object_id))
          then true
        when exists (select 1 from home)
          then exists (select 1 from home h join public.objects o on o.id = h.object_id where o.user_id = auth.uid())
        else exists (select 1 from public.elements e where e.id = p_element and e.owner_id = auth.uid())
      end;
    $fn$
  $sql$;
  execute $sql$
    create or replace function public.set_object_member_role(p_object uuid, p_user uuid, p_role text)
     RETURNS text
     LANGUAGE plpgsql
     SECURITY DEFINER
     SET search_path TO ''
    AS $fn$
          declare
            v_actor uuid := auth.uid();
            v_current text;
          begin
            if v_actor is null then
              raise exception 'Sign in to change roles' using errcode = '42501';
            end if;
            if p_object is null or p_user is null or p_role is null
               or p_role not in ('owner', 'admin', 'member', 'viewer') then
              raise exception 'Choose a person and a role: owner, admin, member or viewer' using errcode = '22023';
            end if;
            if not alcon_internal.user_manages_scope_as(v_actor, 'object', p_object) then
              raise exception 'Only people who manage this Object can change roles' using errcode = '42501';
            end if;
            select om.role into v_current from public.object_members om
             where om.object_id = p_object and om.user_id = p_user
             for update;
            if not found then
              raise exception 'This person is not a member of this Object' using errcode = 'P0002';
            end if;
            if v_current = p_role then
              return v_current;
            end if;
            if (p_role = 'owner' or v_current = 'owner') and not exists (
                 select 1 from public.object_members om
                  where om.object_id = p_object and om.user_id = v_actor and om.role = 'owner')
               and not exists (
                 select 1 from public.objects o
                  where o.id = p_object
                    and exists (select 1 from public.activity_space_members m
                                 where m.activity_space_id = o.activity_space_id and m.user_id = v_actor and m.role = 'owner')) then
              raise exception 'Only an owner of this Object can grant or change ownership' using errcode = '42501';
            end if;
            if p_role = 'viewer' and alcon_internal.user_reaches_object_as(p_object, p_user) then
              raise exception 'This person works in this Object as a member of its Space'
                using errcode = '22023', hint = 'alcon:viewer_reaches_through_space';
            end if;
            -- object_members_guard_last_owner refuses to demote the last owner.
            update public.object_members set role = p_role
             where object_id = p_object and user_id = p_user;
            return p_role;
          end
        $fn$
  $sql$;
  execute $sql$
    alter policy "objects select visible" on public.objects
      using (activity_space_id = any (array(select alcon_internal.my_space_ids()))
             or id = any (array(select alcon_internal.my_readable_object_ids())))
  $sql$;
  execute $sql$
    alter policy "objects insert authenticated" on public.objects
      with check ((select auth.uid()) is not null and activity_space_id is not null
                  and public.is_activity_space_member(activity_space_id))
  $sql$;
  -- 2. The Space of an Object, an Element, a Table, a Worker.
  execute $sql$
    create or replace function alcon_internal.object_home_space(p_object uuid)
     RETURNS uuid
     LANGUAGE sql
     STABLE SECURITY DEFINER
     SET search_path TO 'public'
    as $fn$
      select o.activity_space_id from public.objects o where o.id = p_object;
    $fn$
  $sql$;
  execute $sql$
    create or replace function alcon_internal.object_in_space(p_object uuid, p_space uuid)
     RETURNS boolean
     LANGUAGE sql
     STABLE SECURITY DEFINER
     SET search_path TO 'public'
    as $fn$
      select exists (select 1 from public.objects o where o.id = p_object and o.activity_space_id = p_space);
    $fn$
  $sql$;
  execute $sql$
    create or replace function public.element_space(p_element_id uuid)
     RETURNS uuid
     LANGUAGE sql
     STABLE SECURITY DEFINER
     SET search_path TO 'public'
    as $fn$
      select o.activity_space_id from public.elements e join public.objects o on o.id = e.object_id
       where e.id = p_element_id
    $fn$
  $sql$;
  execute $sql$
    create or replace function public.coordination_element_in_space(p_element_id uuid, p_space_id uuid)
     RETURNS boolean
     LANGUAGE sql
     STABLE SECURITY DEFINER
     SET search_path TO ''
    AS $fn$
          select auth.uid() is not null and p_space_id is not null
            and public.user_can_see_element(p_element_id)
            and exists (
              select 1 from public.elements e join public.objects o
                on o.id = e.object_id or exists (
                  select 1 from public.element_objects eo where eo.element_id=e.id and eo.object_id=o.id)
              where e.id=p_element_id
                and public.user_can_see_object(o.id)
                and o.activity_space_id=p_space_id
            );
        $fn$
  $sql$;
  execute $sql$
    create or replace function alcon_internal.objects_set_space()
     RETURNS trigger
     LANGUAGE plpgsql
     SECURITY DEFINER
     SET search_path TO ''
    as $fn$
      begin
        if auth.uid() is null then
          return new;
        end if;
        if tg_op = 'INSERT' then
          if new.activity_space_id is null then
            raise exception 'An Object needs a Space' using errcode = '23502';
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
    $fn$
  $sql$;
  execute 'drop trigger objects_set_space on public.objects';
  execute $sql$
    create trigger objects_set_space before insert or update of activity_space_id on public.objects
      for each row execute function alcon_internal.objects_set_space()
  $sql$;
  execute 'drop trigger objects_domain_move_guard on public.objects';
  execute $sql$
    create or replace function alcon_internal.tables_set_space()
     RETURNS trigger
     LANGUAGE plpgsql
     SECURITY DEFINER
     SET search_path TO ''
    as $fn$
      declare
        v_place_space uuid;
      begin
        if new.strategy_id is null and new.folder_id is null then
          return new;
        end if;
        v_place_space := coalesce(
          (select s.activity_space_id from public.strategies s where s.id = new.strategy_id),
          (select f.activity_space_id from public.folders f where f.id = new.folder_id));
        new.activity_space_id := (select a.id from public.activity_spaces a where a.id = v_place_space);
        return new;
      end
    $fn$
  $sql$;
  execute 'drop trigger tables_set_space on public.tables';
  execute $sql$
    create trigger tables_set_space before insert or update of strategy_id, folder_id, activity_space_id on public.tables
      for each row execute function alcon_internal.tables_set_space()
  $sql$;
  execute $sql$
    create or replace function alcon_internal.worker_in_space(p_worker uuid, p_space uuid)
     RETURNS boolean
     LANGUAGE sql
     STABLE SECURITY DEFINER
     SET search_path TO 'public'
    AS $fn$
          select exists (
            select 1 from public.workers w
            where w.id = p_worker and p_space is not null and (
              (w.object_id is not null and alcon_internal.object_in_space(w.object_id, p_space))
              or (w.object_id is null and w.user_id is not null and (
                 exists (select 1 from public.activity_space_members m
                          where m.activity_space_id = p_space and m.user_id = w.user_id)
                 or exists (select 1 from public.object_members om
                             where om.user_id = w.user_id and alcon_internal.object_in_space(om.object_id, p_space))))
              or (w.user_id is null and w.object_id is null and w.activity_space_id = p_space)));
        $fn$
  $sql$;
  execute $sql$
    create or replace function alcon_internal.user_can_list_worker(p_worker uuid)
     RETURNS boolean
     LANGUAGE sql
     STABLE SECURITY DEFINER
     SET search_path TO 'public'
    AS $fn$
          select auth.uid() is not null and exists (
            select 1 from public.workers w
            where w.id = p_worker and (
              w.user_id = auth.uid()
              or (w.object_id is not null and public.user_can_read_object(w.object_id))
              or (w.object_id is null and w.user_id is not null and (
                   exists (select 1 from public.activity_space_members mine
                             join public.activity_space_members theirs
                               on theirs.activity_space_id = mine.activity_space_id
                            where mine.user_id = auth.uid() and theirs.user_id = w.user_id)
                   or exists (select 1 from public.object_members om
                               where om.user_id = w.user_id and public.user_can_read_object(om.object_id))))
              or (w.user_id is null and w.object_id is null and w.activity_space_id is not null
                  and public.is_activity_space_member(w.activity_space_id))));
        $fn$
  $sql$;
  execute $sql$
    create or replace function alcon_internal.user_owns_worker_fields(p_user uuid, p_object uuid, p_space uuid)
     RETURNS boolean
     LANGUAGE sql
     STABLE SECURITY DEFINER
     SET search_path TO 'public'
    as $fn$
      select auth.uid() is not null and exists (
        select 1 from public.activity_space_members m
         where m.user_id = auth.uid() and m.role = 'owner' and (
           (p_user is not null and p_object is null and (
              alcon_internal.is_activity_space_member_as(m.activity_space_id, p_user)
              or exists (select 1 from public.object_members om
                          where om.user_id = p_user
                            and alcon_internal.object_in_space(om.object_id, m.activity_space_id))))
           or (p_object is not null and alcon_internal.object_in_space(p_object, m.activity_space_id))
           or (p_user is null and p_object is null and p_space = m.activity_space_id)));
    $fn$
  $sql$;
  execute $sql$
    create or replace function alcon_internal.workers_guard_update()
     RETURNS trigger
     LANGUAGE plpgsql
     SECURITY DEFINER
     SET search_path TO 'public'
    AS $fn$
        declare
          v_uid uuid := auth.uid();
          v_space uuid;
        begin
          if v_uid is null then return new; end if;
          if new.id is distinct from old.id or new.type is distinct from old.type
             or new.seq_number is distinct from old.seq_number or new.display_id is distinct from old.display_id
             or new.created_at is distinct from old.created_at then
            raise exception 'A Worker''s type and identity cannot change' using errcode = '42501';
          end if;

          if old.user_id is not null then
            if new.user_id is distinct from old.user_id or new.object_id is distinct from old.object_id
               or new.activity_space_id is distinct from old.activity_space_id then
              raise exception 'A person''s Worker stays linked to them' using errcode = '42501';
            end if;
            if old.user_id <> v_uid
               and (to_jsonb(new) - 'capacity_hours_per_day' - 'status' - 'updated_at')
                   is distinct from (to_jsonb(old) - 'capacity_hours_per_day' - 'status' - 'updated_at') then
              raise exception 'Only this person can change their Worker; an owner may change its capacity and status'
                using errcode = '42501';
            end if;
            return new;
          end if;

          if new.user_id is not null then
            v_space := alcon_internal.object_home_space(old.object_id);
            if old.object_id is null or old.type is distinct from 'human'
               or new.object_id is distinct from old.object_id
               or not alcon_internal.user_owns_worker_fields(null, old.object_id, old.activity_space_id)
               or v_space is null
               or not (alcon_internal.is_activity_space_member_as(v_space, new.user_id)
                       or exists (select 1 from public.object_members om
                                   where om.user_id = new.user_id and alcon_internal.object_in_space(om.object_id, v_space))) then
              raise exception 'Only an owner of the Object''s Space can connect its human Worker, to someone in that Space'
                using errcode = '42501';
            end if;
          end if;
          if new.activity_space_id is distinct from old.activity_space_id and new.activity_space_id is not null
             and not public.is_activity_space_member(new.activity_space_id) then
            raise exception 'A Worker can only move into a Space you belong to' using errcode = '42501';
          end if;
          if new.object_id is distinct from old.object_id and new.object_id is not null
             and not public.user_can_see_object(new.object_id) then
            raise exception 'A Worker can only move into an Object you can see' using errcode = '42501';
          end if;
          return new;
        end;
        $fn$
  $sql$;
  execute $sql$
    create or replace function alcon_internal.user_reads_space_settings(p_space uuid)
     RETURNS boolean
     LANGUAGE sql
     STABLE SECURITY DEFINER
     SET search_path TO ''
    AS $fn$
          select exists (select 1 from public.activity_space_members m
                          where m.activity_space_id = p_space and m.user_id = auth.uid())
              or exists (select 1 from public.object_members om join public.objects o on o.id = om.object_id
                          where om.user_id = auth.uid() and o.activity_space_id = p_space)
        $fn$
  $sql$;
  execute 'drop function public.list_assignable_workers(uuid, uuid, uuid, boolean)';
  execute $sql$
    create function public.list_assignable_workers(p_space_id uuid default null, p_element_id uuid default null, p_include_inactive boolean default false)
    returns setof workers language plpgsql stable security definer set search_path to 'public' as $fn$
      begin
        if auth.uid() is null then return; end if;
        if p_element_id is not null then
          if not public.user_can_see_element(p_element_id) then return; end if;
          return query
            select w.* from public.workers w
             where public.worker_assignable(w.id, p_element_id)
             order by w.type, w.name;
          return;
        end if;
        return query
          select w.* from public.workers w
           where alcon_internal.user_can_list_worker(w.id)
             and (p_space_id is null or alcon_internal.worker_in_space(w.id, p_space_id))
             and (p_include_inactive or w.status is distinct from 'inactive' or w.user_id = auth.uid())
           order by w.type, w.name;
      end
    $fn$
  $sql$;
  execute 'revoke all on function public.list_assignable_workers(uuid, uuid, boolean) from public, anon';
  execute 'grant execute on function public.list_assignable_workers(uuid, uuid, boolean) to authenticated, service_role';
  execute $sql$
    create or replace function public.set_object_display_id()
     RETURNS trigger
     LANGUAGE plpgsql
     SET search_path TO 'public', 'pg_temp'
    AS $fn$
        declare
          new_space uuid;
          base text;
          taken text[];
          candidate text;
          n int;
        begin
          if new.prefix is null or new.prefix = '' then
            base := public.generate_prefix(new.name);

            new_space := new.activity_space_id;

            select array_agg(upper(o.prefix)) into taken
            from public.objects o
            where o.id is distinct from new.id
              and o.prefix is not null
              and o.prefix <> ''
              and o.activity_space_id is not distinct from new_space;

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
        $fn$
  $sql$;
  execute $sql$
    create or replace function public.rename_object_prefix(p_object_id uuid, p_new_prefix text)
     RETURNS objects
     LANGUAGE plpgsql
     SECURITY DEFINER
     SET search_path TO 'public', 'pg_catalog'
    AS $fn$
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

          select o.activity_space_id into v_space
          from objects o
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
            where o.id <> p_object_id
              and o.prefix is not null
              and o.prefix <> ''
              and upper(o.prefix) = v_normalized
              and o.activity_space_id is not distinct from v_space
          ) then
            raise exception 'Prefix "%" is already used by another Object in this Space', v_normalized
              using errcode = '23505';
          end if;

          update objects set prefix = v_normalized where id = p_object_id
          returning * into v_result;

          return v_result;
        end
        $fn$
  $sql$;
  execute $sql$
    create or replace function public.workflow_deployment_guard()
     RETURNS trigger
     LANGUAGE plpgsql
     SECURITY DEFINER
     SET search_path TO 'public'
    AS $fn$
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
          if new.object_id is not null and not exists (
            select 1 from objects o
            where o.id = new.object_id and o.activity_space_id = new.activity_space_id) then
            raise exception 'workflow deployment: Object % is not in this Space', new.object_id;
          end if;
          if new.worker_id is not null and not exists (
            select 1 from workers where id = new.worker_id
              and (activity_space_id is null or activity_space_id = new.activity_space_id)) then
            raise exception 'workflow deployment: Worker % is not in this Space', new.worker_id;
          end if;
          return new;
        end;
        $fn$
  $sql$;
  execute $sql$
    create or replace function public.user_can_see_deployment(_deployment_id uuid)
     RETURNS boolean
     LANGUAGE sql
     STABLE SECURITY DEFINER
     SET search_path TO 'public'
    as $fn$
      select exists (
        select 1 from workflow_deployments d
         where d.id = _deployment_id and public.is_activity_space_member(d.activity_space_id));
    $fn$
  $sql$;
  execute $sql$
    create or replace function public.agent_runs_guard_client()
     RETURNS trigger
     LANGUAGE plpgsql
     SECURITY DEFINER
     SET search_path TO 'public', 'pg_temp'
    AS $fn$
      begin
        if coalesce(auth.role(), '') <> 'authenticated' then
          return new;
        end if;
        if tg_op = 'INSERT' and new.status <> 'queued' then
          raise exception 'a run starts queued' using errcode = '42501';
        end if;
        if tg_op = 'UPDATE' then
          -- Its conversation was deleted: only the link to it goes.
          if new.ai_session_id is null and old.ai_session_id is not null
             and (to_jsonb(new) - 'ai_session_id') = (to_jsonb(old) - 'ai_session_id') then
            return new;
          end if;
          -- Its Worker was deleted: only that goes.
          if new.worker_id is null and old.worker_id is not null
             and (to_jsonb(new) - 'worker_id') = (to_jsonb(old) - 'worker_id') then
            return new;
          end if;
          if old.status not in ('queued', 'running', 'awaiting_approval', 'paused') or new.status <> 'cancelled' then
            raise exception 'a run can only be cancelled from the app, while it is open' using errcode = '42501';
          end if;
          if (to_jsonb(new) - 'status' - 'finished_at') is distinct from (to_jsonb(old) - 'status' - 'finished_at') then
            raise exception 'cancelling a run changes nothing but its status' using errcode = '42501';
          end if;
          if old.triggered_by is distinct from auth.uid() and not public.user_can_manage_approval(old.element_id) then
            raise exception 'only who started a run, or who manages its Element, can cancel it' using errcode = '42501';
          end if;
        end if;
        return new;
      end
      $fn$
  $sql$;
  -- 3. What the screens and Clay read.
  execute 'drop function public.get_explorer_data(uuid, uuid)';
  execute $sql$
    create function public.get_explorer_data(p_object_id uuid default null)
     RETURNS jsonb
     LANGUAGE sql
     STABLE SECURITY DEFINER
     SET search_path TO 'public'
    AS $fn$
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
        $fn$
  $sql$;
  execute 'revoke all on function public.get_explorer_data(uuid) from public, anon';
  execute 'grant execute on function public.get_explorer_data(uuid) to authenticated, service_role';
  execute $sql$
    create or replace function public.get_space_explorer_data(p_space_id uuid)
     RETURNS jsonb
     LANGUAGE sql
     STABLE SECURITY DEFINER
     SET search_path TO 'public'
    AS $fn$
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
            and o.activity_space_id = p_space_id
        ),
        -- elements' SELECT policy, for rows with no owner and under no other
        -- Element (the only ones listed).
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
        $fn$
  $sql$;
  execute $sql$
    create or replace function public.get_now_work(p_space_id uuid)
     RETURNS jsonb
     LANGUAGE plpgsql
     STABLE SECURITY DEFINER
     SET search_path TO ''
    AS $fn$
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
            and o.activity_space_id=p_space_id;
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
            'objects',coalesce((select jsonb_agg(jsonb_build_object('id',o.id,'name',o.name) order by o.id)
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
        $fn$
  $sql$;
  execute 'drop function public.search_attachments(uuid, text, integer)';
  execute $sql$
    create function public.search_attachments(p_space uuid, p_query text, p_limit integer DEFAULT 20)
     RETURNS TABLE(id uuid, name text, mime_type text, element_id uuid, object_id uuid, strategy_id uuid, folder_id uuid, owner_label text, element_object_id uuid, snippet text, element_display_id text)
     LANGUAGE sql
     STABLE
     SET search_path TO 'public'
    AS $fn$
          with q as (select '%' || replace(replace(replace(p_query, '\\', '\\\\'), '%', '\\%'), '_', '\\_') || '%' as pattern)
          select s.id, s.name, s.mime_type, s.element_id, s.object_id, s.strategy_id, s.folder_id,
            s.owner_label, s.element_object_id,
            case when x.pos > 0 then
              (case when x.pos > 40 then '…' else '' end)
              || regexp_replace(substr(t.body, greatest(1, x.pos - 40), 140), '\\s+', ' ', 'g')
              || (case when length(t.body) > x.pos + 100 then '…' else '' end)
            end as snippet,
            s.element_display_id
          from public.space_attachments(p_space) s
          cross join q
          left join public.attachment_texts t on t.attachment_id = s.id
          cross join lateral (select coalesce(strpos(lower(t.body), lower(p_query)), 0) as pos) x
          where length(trim(p_query)) > 0
            and (s.name ilike q.pattern or s.owner_label ilike q.pattern or t.body ilike q.pattern)
          order by (s.name ilike q.pattern) desc, s.created_at desc
          limit greatest(1, least(p_limit, 50))
        $fn$
  $sql$;
  execute 'grant execute on function public.search_attachments(uuid, text, integer) to authenticated, service_role';
  execute 'drop function public.space_attachments(uuid, boolean)';
  execute $sql$
    create function public.space_attachments(p_space uuid, p_trashed boolean DEFAULT false)
     RETURNS TABLE(id uuid, path text, name text, size bigint, mime_type text, uploaded_by uuid, created_at timestamp with time zone, deleted_at timestamp with time zone, previous_id uuid, element_id uuid, object_id uuid, strategy_id uuid, folder_id uuid, owner_label text, element_object_id uuid, versions integer, element_display_id text)
     LANGUAGE sql
     STABLE
     SET search_path TO 'public'
    AS $fn$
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
            coalesce(ct.n, 1) as versions,
            e.display_id as element_display_id
          from heads h
          left join chain ch on ch.id = h.id
          left join counts ct on ct.root = ch.root
          left join elements e on e.id = h.element_id
          left join objects eo on eo.id = e.object_id
          left join objects ob on ob.id = h.object_id
          left join strategies s on s.id = h.strategy_id
          left join folders fo on fo.id = h.folder_id
          where coalesce(eo.activity_space_id, ob.activity_space_id, s.activity_space_id, fo.activity_space_id) = p_space
          order by coalesce(h.deleted_at, h.created_at) desc
        $fn$
  $sql$;
  execute 'grant execute on function public.space_attachments(uuid, boolean) to authenticated, service_role';
  execute 'drop function public.search_memories(text, uuid, uuid, integer)';
  execute $sql$
    create function public.search_memories(p_query text, p_space_id uuid DEFAULT NULL::uuid, p_element_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 20)
     RETURNS TABLE(id uuid, layer text, kind text, status text, scope text, activity_space_id uuid, user_id uuid, title text, gist text, body text, topic_key text, element_id uuid, strategy_id uuid, integration_name text, origin text, created_by uuid, pinned boolean, use_count integer, last_used_at timestamp with time zone, created_at timestamp with time zone, score real)
     LANGUAGE sql
     STABLE
     SET search_path TO 'public', 'extensions'
    AS $fn$
        select m.id, m.layer, m.kind, m.status, m.scope, m.activity_space_id, m.user_id,
          m.title, m.gist, m.body, m.topic_key, m.element_id, m.strategy_id,
          m.integration_name, m.origin, m.created_by, m.pinned, m.use_count,
          m.last_used_at, m.created_at,
          (found.rank
            + case when p_element_id is not null and m.element_id = p_element_id then 0.25 else 0 end
            + case when m.layer = 'durable' then 0.05 else 0 end)::real as score
        from public.memories m
        cross join lateral (
          select greatest(
            extensions.word_similarity(coalesce(p_query, ''), m.search_text),
            extensions.word_similarity(m.title || ' ' || coalesce(m.gist, ''), coalesce(p_query, ''))
          ) as rank
        ) found
        where m.status = 'active'
          and (p_space_id is null or m.activity_space_id = p_space_id or m.scope = 'personal')
          and (coalesce(p_query, '') = '' or found.rank >= 0.3)
        order by score desc, m.use_count desc, m.created_at desc
        limit greatest(1, least(coalesce(p_limit, 20), 100))
      $fn$
  $sql$;
  execute 'revoke all on function public.search_memories(text, uuid, uuid, integer) from public, anon';
  execute 'grant execute on function public.search_memories(text, uuid, uuid, integer) to authenticated, service_role';
  execute 'drop function public.import_existing_work(uuid, uuid, uuid, uuid, text, jsonb)';
  execute $sql$
    create function public.import_existing_work(p_space_id uuid, p_batch_id uuid, p_object_id uuid, p_project_name text, p_rows jsonb)
     RETURNS jsonb
     LANGUAGE plpgsql
     SET search_path TO ''
    AS $fn$
          declare
            v_user uuid := auth.uid();
            v_request jsonb;
            v_receipt public.work_import_receipts%rowtype;
            v_object uuid := p_object_id;
            v_row jsonb;
            v_id uuid;
            v_worker uuid;
            v_date date;
            v_description text;
            v_source jsonb;
            v_result jsonb := '[]'::jsonb;
            v_count integer;
          begin
            if v_user is null or p_batch_id is null or p_space_id is null or not public.is_activity_space_member(p_space_id) then
              raise exception 'An authenticated Space member is required' using errcode = '42501';
            end if;
            if p_rows is null or jsonb_typeof(p_rows) <> 'array' then raise exception 'Import rows must be an array'; end if;
            v_count := jsonb_array_length(p_rows);
            if v_count < 1 or v_count > 100 or octet_length(p_rows::text) > 1048576 then
              raise exception 'Import 1 to 100 Elements, up to 1 MB, at a time';
            end if;
            if (select count(distinct r->>'rowKey') from jsonb_array_elements(p_rows) r) <> v_count then
              raise exception 'Every import row must have a unique key';
            end if;
            v_request := jsonb_build_object('space',p_space_id,'object',p_object_id,
              'name',p_project_name,'rows',p_rows);
            perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_batch_id::text, 0));
            select * into v_receipt from public.work_import_receipts where id = p_batch_id;
            if found then
              if v_receipt.outcome='abandoned' then
                raise exception 'This import was closed before any work was saved. Start a new import.' using errcode='P2001';
              end if;
              if v_receipt.created_by <> v_user or v_receipt.request <> v_request then
                raise exception 'This import was already used with different contents';
              end if;
              if not alcon_internal.work_import_object_in_space(v_receipt.object_id,p_space_id) or exists (
                select 1 from jsonb_array_elements(v_receipt.result) r
                where not exists (select 1 from public.elements e
                  where e.id = (r->>'elementId')::uuid and e.object_id = v_receipt.object_id)
              ) then raise exception 'Imported work has been removed or is no longer visible. Open the project to check it.' using errcode='P2002'; end if;
              return jsonb_build_object('saved',v_receipt.result,'objectId',v_receipt.object_id,'replayed',true);
            end if;

            if v_object is not null then
              if not alcon_internal.work_import_object_in_space(v_object,p_space_id) then
                raise exception 'Choose a visible project in this Space' using errcode = '42501';
              end if;
            else
              if nullif(btrim(p_project_name),'') is null or length(p_project_name) > 160 then
                raise exception 'Give this project a name of up to 160 characters';
              end if;
              -- objects_enrol_creator makes the caller the project's owner.
              insert into public.objects(name,activity_space_id,user_id) values(btrim(p_project_name),p_space_id,v_user) returning id into v_object;
            end if;

            for v_row in select value from jsonb_array_elements(p_rows) loop
              if jsonb_typeof(v_row) <> 'object' or nullif(btrim(v_row->>'rowKey'),'') is null
                or length(v_row->>'rowKey') > 120 or nullif(btrim(v_row->>'title'),'') is null
                or jsonb_typeof(v_row->'title') <> 'string' or jsonb_typeof(v_row->'rowKey') <> 'string'
                or length(v_row->>'title') > 500 or length(coalesce(v_row->>'description','')) > 20000
                or (v_row->>'status') is null or (v_row->>'status') not in ('backlog','todo','in_progress','review','done','blocked','cancelled') then
                raise exception 'Invalid title, status, or description in import row %', v_row->>'sourceRow';
              end if;
              v_date := null;
              if nullif(v_row->>'due_date','') is not null then
                if (v_row->>'due_date') !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'Use unambiguous ISO dates'; end if;
                v_date := (v_row->>'due_date')::date;
                if to_char(v_date,'YYYY-MM-DD') <> v_row->>'due_date' then raise exception 'Invalid date'; end if;
              end if;
              v_worker := nullif(v_row->>'worker_id','')::uuid;

              v_source := coalesce(v_row->'source','{}'::jsonb);
              if jsonb_typeof(v_source) <> 'object' or octet_length(v_source::text)>8000 then raise exception 'Invalid import source'; end if;
              v_description := nullif(concat_ws(E'\n\n', nullif(v_row->>'description',''),
                'Imported record — not synchronized with the source.' || E'\n'
                || concat_ws(E'\n',
                  case when nullif(v_source->>'id','') is not null then 'Source ID: ' || (v_source->>'id') end,
                  case when nullif(coalesce(v_source->>'original_url',v_source->>'url'),'') is not null then 'Source URL: ' || coalesce(v_source->>'original_url',v_source->>'url') end,
                  case when nullif(v_source->>'status','') is not null then 'Source status: ' || (v_source->>'status') end,
                  case when nullif(v_source->>'assignee','') is not null then 'Source assignee: ' || (v_source->>'assignee') end,
                  case when nullif(v_source->>'due_date','') is not null then 'Source due date: ' || (v_source->>'due_date') end
                )), '');
              insert into public.elements(object_id,title,description,status,due_date,progress,owner_id,is_approval,approval_state)
                values(v_object,btrim(v_row->>'title'),v_description,v_row->>'status',v_date,
                  case when v_row->>'status'='done' then 100 else null end,null,false,null) returning id into v_id;
              insert into public.element_objects(element_id,object_id) values(v_id,v_object) on conflict do nothing;
              if v_worker is not null then
                -- Checked against the Element just written, like every other
                -- assignment; a refusal rolls back the whole import.
                if not public.worker_assignable(v_worker, v_id) then
                  raise exception 'An assignee is no longer available in this Space' using errcode='42501';
                end if;
                insert into public.element_assignees(element_id,worker_id,role) values(v_id,v_worker,'assignee');
              end if;
              v_result := v_result || jsonb_build_array(jsonb_build_object('rowKey',v_row->>'rowKey','elementId',v_id));
            end loop;
            insert into public.work_import_receipts(id,created_by,activity_space_id,object_id,request,result)
              values(p_batch_id,v_user,p_space_id,v_object,v_request,v_result);
            return jsonb_build_object('saved',v_result,'objectId',v_object,'replayed',false);
          end;
          $fn$
  $sql$;
  execute 'revoke all on function public.import_existing_work(uuid, uuid, uuid, text, jsonb) from public, anon';
  execute 'grant execute on function public.import_existing_work(uuid, uuid, uuid, text, jsonb) to authenticated, service_role';
  execute $sql$
    create or replace function alcon_internal.work_import_object_in_space(p_object_id uuid, p_space_id uuid)
     RETURNS boolean
     LANGUAGE sql
     STABLE SECURITY DEFINER
     SET search_path TO ''
    as $fn$
      select auth.uid() is not null and public.is_activity_space_member(p_space_id)
        and public.user_can_see_object(p_object_id)
        and alcon_internal.object_in_space(p_object_id, p_space_id);
    $fn$
  $sql$;
  -- 4. Invitations are to a Space or an Object.
  execute $sql$
    create or replace function public.invite_member(p_scope text, p_scope_id uuid, p_user uuid, p_role text DEFAULT 'member'::text)
     RETURNS uuid
     LANGUAGE plpgsql
     SECURITY DEFINER
     SET search_path TO ''
    AS $fn$
          declare
            v_actor uuid := auth.uid();
            v_role text := coalesce(p_role, 'member');
            v_scope_name text;
            v_inviter_name text;
            v_is_member boolean;
            v_label text;
            v_id uuid;
          begin
            if v_actor is null then
              raise exception 'Sign in to invite people' using errcode = '42501';
            end if;
            if p_scope is null or p_scope not in ('space', 'object') or p_scope_id is null or p_user is null then
              raise exception 'Choose a Space or an Object and a person to invite' using errcode = '22023';
            end if;
            if v_role not in ('member', 'viewer') or (v_role = 'viewer' and p_scope = 'space') then
              raise exception 'Invite to an Object as a member or a viewer, and to a Space as a member'
                using errcode = '22023';
            end if;
            if p_user = v_actor then
              raise exception 'You cannot invite yourself' using errcode = '22023';
            end if;
            if not alcon_internal.user_manages_scope_as(v_actor, p_scope, p_scope_id) then
              raise exception 'Only people who manage this % can invite to it', p_scope using errcode = '42501';
            end if;
            if not exists (select 1 from auth.users where id = p_user) then
              raise exception 'That person has no account' using errcode = '22023';
            end if;

            if p_scope = 'space' then
              select s.name into v_scope_name from public.activity_spaces s where s.id = p_scope_id;
              select exists (select 1 from public.activity_space_members
                              where activity_space_id = p_scope_id and user_id = p_user) into v_is_member;
              v_label := 'Space';
            else
              select o.name into v_scope_name from public.objects o where o.id = p_scope_id;
              select exists (select 1 from public.object_members
                              where object_id = p_scope_id and user_id = p_user) into v_is_member;
              v_label := 'Object';
            end if;
            if v_is_member then
              raise exception 'This person is already a member' using errcode = '23505';
            end if;
            -- A Space member already works in the Space's Objects; a viewer
            -- invitation would read as a restriction it is not.
            if v_role = 'viewer' and alcon_internal.user_reaches_object_as(p_scope_id, p_user) then
              raise exception 'This person already works in this % as a member of its Space. Invite them as a member, or change their role in its member list.', v_label
                using errcode = '22023', hint = 'alcon:viewer_reaches_through_space';
            end if;
            if exists (select 1 from public.membership_invitations
                        where status = 'pending' and invitee_id = p_user
                          and coalesce(activity_space_id, object_id) = p_scope_id) then
              raise exception 'This person already has a pending invitation' using errcode = '23505';
            end if;
            if exists (select 1 from public.membership_invitations
                        where status = 'declined' and invitee_id = p_user
                          and coalesce(activity_space_id, object_id) = p_scope_id
                          and responded_at > now() - interval '7 days') then
              raise exception 'This person declined an invitation here in the last 7 days' using errcode = '22023';
            end if;

            select nullif(btrim(p.display_name), '') into v_inviter_name from public.profiles p where p.id = v_actor;

            insert into public.membership_invitations
              (activity_space_id, object_id, invitee_id, invited_by, role, scope_name, inviter_name)
            values (
              case when p_scope = 'space' then p_scope_id end,
              case when p_scope = 'object' then p_scope_id end,
              p_user, v_actor, v_role, coalesce(v_scope_name, ''), v_inviter_name)
            returning id into v_id;

            insert into public.notifications (recipient_id, actor_id, actor_name, kind, invitation_id, title, body)
            values (
              p_user, v_actor, v_inviter_name, 'invite', v_id,
              coalesce(v_inviter_name, 'Someone') || ' invited you to '
                || case when v_role = 'viewer' then 'view ' else '' end
                || v_label || ' ' || coalesce(v_scope_name, ''),
              case when v_role = 'viewer'
                then 'You join as a viewer when you accept: you can read everything in it and change nothing. Until then nothing in it is shared with you.'
                else 'You join when you accept. Until then you are not a member and nothing in it is shared with you.' end);

            return v_id;
          end
        $fn$
  $sql$;
  execute $sql$
    create or replace function public.respond_to_invite(p_invitation uuid, p_accept boolean)
     RETURNS text
     LANGUAGE plpgsql
     SECURITY DEFINER
     SET search_path TO ''
    AS $fn$
          declare
            v public.membership_invitations%rowtype;
            v_scope text;
            v_scope_id uuid;
            v_status text;
          begin
            if auth.uid() is null then
              raise exception 'Sign in to answer an invitation' using errcode = '42501';
            end if;
            select * into v from public.membership_invitations where id = p_invitation for update;
            if not found or v.invitee_id <> auth.uid() then
              raise exception 'Invitation not found' using errcode = 'P0002';
            end if;
            if v.status <> 'pending' then
              return v.status;
            end if;

            v_scope := case when v.activity_space_id is not null then 'space' else 'object' end;
            v_scope_id := coalesce(v.activity_space_id, v.object_id);

            if not coalesce(p_accept, false) then
              v_status := 'declined';
            elsif not alcon_internal.user_manages_scope_as(v.invited_by, v_scope, v_scope_id) then
              v_status := 'canceled';
            else
              v_status := 'accepted';
            end if;

            update public.membership_invitations
               set status = v_status, responded_at = now()
             where id = v.id;

            if v_status = 'accepted' then
              if v_scope = 'space' then
                insert into public.activity_space_members (activity_space_id, user_id, role)
                values (v.activity_space_id, v.invitee_id, 'member') on conflict do nothing;
              else
                -- Who came to work in it meanwhile is not made a viewer.
                insert into public.object_members (object_id, user_id, role)
                values (v.object_id, v.invitee_id,
                        case when v.role = 'viewer' and not alcon_internal.user_reaches_object_as(v.object_id, v.invitee_id)
                             then 'viewer' else 'member' end)
                on conflict do nothing;
              end if;
            end if;

            update public.notifications set is_read = true
             where invitation_id = v.id and recipient_id = v.invitee_id;

            return v_status;
          end
        $fn$
  $sql$;
  execute $sql$
    create or replace function public.cancel_invite(p_invitation uuid)
     RETURNS void
     LANGUAGE plpgsql
     SECURITY DEFINER
     SET search_path TO ''
    AS $fn$
        declare
          v public.membership_invitations%rowtype;
          v_scope text;
        begin
          if auth.uid() is null then
            raise exception 'Sign in to cancel an invitation' using errcode = '42501';
          end if;
          select * into v from public.membership_invitations where id = p_invitation for update;
          if not found then
            raise exception 'Invitation not found' using errcode = 'P0002';
          end if;
          v_scope := case when v.activity_space_id is not null then 'space' else 'object' end;
          if not (v.invited_by = auth.uid()
                  or alcon_internal.user_manages_scope_as(auth.uid(), v_scope,
                       coalesce(v.activity_space_id, v.object_id))) then
            raise exception 'Only the inviter or people who manage this % can cancel it', v_scope using errcode = '42501';
          end if;
          if v.status <> 'pending' then
            return;
          end if;
          update public.membership_invitations set status = 'canceled', responded_at = now() where id = v.id;
          delete from public.notifications where invitation_id = v.id;
        end
        $fn$
  $sql$;
  execute $sql$
    create function alcon_internal.user_can_see_invitation(p_space uuid, p_object uuid, p_invitee uuid, p_inviter uuid)
    returns boolean language sql stable security definer set search_path to '' as $fn$
      select auth.uid() is not null and (
        p_invitee = auth.uid()
        or p_inviter = auth.uid()
        or (p_space is not null and public.is_activity_space_member(p_space))
        or (p_object is not null and (public.user_is_object_member(p_object)
            or alcon_internal.user_manages_scope_as(auth.uid(), 'object', p_object))))
    $fn$
  $sql$;
  execute 'revoke all on function alcon_internal.user_can_see_invitation(uuid, uuid, uuid, uuid) from public, anon';
  execute 'grant execute on function alcon_internal.user_can_see_invitation(uuid, uuid, uuid, uuid) to authenticated';
  execute $sql$
    alter policy membership_invitations_select on public.membership_invitations
      using (alcon_internal.user_can_see_invitation(activity_space_id, object_id, invitee_id, invited_by))
  $sql$;
  execute 'drop function alcon_internal.user_can_see_invitation(uuid, uuid, uuid, uuid, uuid)';
  execute $sql$
    create or replace function alcon_internal.enrol_creator_as_owner()
     RETURNS trigger
     LANGUAGE plpgsql
     SECURITY DEFINER
     SET search_path TO ''
    AS $fn$
        begin
          if auth.uid() is null then
            return new;
          end if;
          if tg_table_name = 'activity_spaces' then
            insert into public.activity_space_members (activity_space_id, user_id, role)
            values (new.id, auth.uid(), 'owner') on conflict do nothing;
          else
            insert into public.object_members (object_id, user_id, role)
            values (new.id, auth.uid(), 'owner') on conflict do nothing;
          end if;
          return new;
        end
        $fn$
  $sql$;
  -- 5. Properties, files, boards, templates, reactions and links.
  execute $sql$
    create or replace function alcon_internal.custom_columns_guard_scope()
     RETURNS trigger
     LANGUAGE plpgsql
     SET search_path TO 'public'
    AS $fn$
        begin
          if auth.uid() is null then return new; end if;  -- service role
          if new.object_id is distinct from old.object_id
             or new.activity_space_id is distinct from old.activity_space_id
             or new.owner_user_id is distinct from old.owner_user_id then
            raise exception 'a Property''s scope cannot be changed' using errcode = '42501';
          end if;
          return new;
        end
        $fn$
  $sql$;
  execute $sql$
    create or replace function alcon_internal.custom_column_fits(p_column uuid, p_element uuid, p_object uuid)
     RETURNS boolean
     LANGUAGE sql
     STABLE SECURITY DEFINER
     SET search_path TO 'public'
    as $fn$
      select auth.uid() is not null and p_element is not null and exists (
        select 1 from public.custom_columns c
         where c.id = p_column and (
           (c.owner_user_id is not null and c.owner_user_id = auth.uid())
           or (c.object_id is not null and alcon_internal.element_homed_in(p_element, c.object_id))
           or (c.activity_space_id is not null and exists (
                select 1 from public.custom_column_placements pl
                 where pl.column_id = c.id
                   and ((pl.object_id is not null and alcon_internal.element_homed_in(p_element, pl.object_id))
                        or (pl.owner_user_id is not null and pl.owner_user_id = auth.uid()))))));
    $fn$
  $sql$;
  execute $sql$
    create function alcon_internal.custom_column_manageable(p_object uuid, p_space uuid, p_owner uuid)
    returns boolean language sql stable security definer set search_path to 'public' as $fn$
      select auth.uid() is not null and (
        (p_object is not null and public.user_can_see_object(p_object))
        or (p_space is not null and public.is_activity_space_member(p_space))
        or (p_owner is not null and p_owner = auth.uid()));
    $fn$
  $sql$;
  execute $sql$
    create function alcon_internal.custom_column_readable(p_column uuid, p_object uuid, p_space uuid, p_owner uuid)
    returns boolean language sql stable security definer set search_path to 'public' as $fn$
      select auth.uid() is not null and (
        (p_object is not null and public.user_can_read_object(p_object))
        or (p_space is not null and (
              public.is_activity_space_member(p_space)
              or exists (select 1 from public.custom_column_placements pl
                          where pl.column_id = p_column and pl.object_id is not null
                            and public.user_can_read_object(pl.object_id))))
        or (p_owner is not null and p_owner = auth.uid()));
    $fn$
  $sql$;
  execute 'revoke all on function alcon_internal.custom_column_manageable(uuid, uuid, uuid) from public, anon';
  execute 'grant execute on function alcon_internal.custom_column_manageable(uuid, uuid, uuid) to authenticated';
  execute 'revoke all on function alcon_internal.custom_column_readable(uuid, uuid, uuid, uuid) from public, anon';
  execute 'grant execute on function alcon_internal.custom_column_readable(uuid, uuid, uuid, uuid) to authenticated';
  execute 'alter policy custom_columns_select on public.custom_columns using (alcon_internal.custom_column_readable(id, object_id, activity_space_id, owner_user_id))';
  execute 'alter policy custom_columns_insert on public.custom_columns with check (alcon_internal.custom_column_manageable(object_id, activity_space_id, owner_user_id))';
  execute $sql$
    alter policy custom_columns_update on public.custom_columns
      using (alcon_internal.custom_column_manageable(object_id, activity_space_id, owner_user_id))
      with check (alcon_internal.custom_column_manageable(object_id, activity_space_id, owner_user_id))
  $sql$;
  execute 'alter policy custom_columns_delete on public.custom_columns using (alcon_internal.custom_column_manageable(object_id, activity_space_id, owner_user_id))';
  execute $sql$
    create or replace function alcon_internal.user_can_see_custom_column(p_column uuid)
     RETURNS boolean
     LANGUAGE sql
     STABLE SECURITY DEFINER
     SET search_path TO 'public'
    as $fn$
      select coalesce((
        select alcon_internal.custom_column_readable(c.id, c.object_id, c.activity_space_id, c.owner_user_id)
          from public.custom_columns c where c.id = p_column), false);
    $fn$
  $sql$;
  execute $sql$
    create or replace function alcon_internal.readable_column_ids()
     RETURNS SETOF uuid
     LANGUAGE sql
     STABLE SECURITY DEFINER
     SET search_path TO 'public'
    as $fn$
      with vo as (select alcon_internal.visible_object_ids() as id)
      select c.id from public.custom_columns c
       where auth.uid() is not null and (
             c.object_id in (select id from vo)
          or c.activity_space_id in (select m.activity_space_id from public.activity_space_members m
                                      where m.user_id = auth.uid())
          or c.owner_user_id = auth.uid()
          or (c.activity_space_id is not null and c.id in (
                select pl.column_id from public.custom_column_placements pl
                 where pl.object_id in (select id from vo))));
    $fn$
  $sql$;
  execute 'drop function alcon_internal.custom_column_manageable(uuid, uuid, uuid, uuid)';
  execute 'drop function alcon_internal.custom_column_readable(uuid, uuid, uuid, uuid, uuid)';
  execute 'drop trigger trg_custom_columns_guard_scope on public.custom_columns';
  execute $sql$
    create trigger trg_custom_columns_guard_scope before update of object_id, activity_space_id, owner_user_id on public.custom_columns
      for each row execute function alcon_internal.custom_columns_guard_scope()
  $sql$;
  execute $sql$
    create function public.artifact_scope_visible(_space uuid, _scope text, _object uuid, _owner uuid)
    returns boolean language sql stable security definer set search_path to 'public' as $fn$
      select public.is_activity_space_member(_space) and case _scope
        when 'space' then true
        when 'object' then _object is not null and public.user_can_see_object(_object)
        when 'my' then _owner = auth.uid()
        else false
      end;
    $fn$
  $sql$;
  execute 'revoke all on function public.artifact_scope_visible(uuid, text, uuid, uuid) from public, anon';
  execute 'grant execute on function public.artifact_scope_visible(uuid, text, uuid, uuid) to authenticated, service_role';
  execute $sql$
    create or replace function public.user_can_see_artifact_folder(_folder_id uuid)
     RETURNS boolean
     LANGUAGE sql
     STABLE SECURITY DEFINER
     SET search_path TO 'public'
    AS $fn$
        select exists (
          select 1 from public.folders f
          where f.id = _folder_id
            and (f.app <> 'files' and public.is_activity_space_member(f.activity_space_id)
                 or f.app = 'files' and public.artifact_scope_visible(f.activity_space_id, f.scope, f.object_id, f.owner_id))
        );
      $fn$
  $sql$;
  execute $sql$
    alter policy folders_visible on public.folders
      using (case when app = 'files' then public.artifact_scope_visible(activity_space_id, scope, object_id, owner_id)
             else public.is_activity_space_member(activity_space_id) end)
      with check (case when app = 'files' then public.artifact_scope_visible(activity_space_id, scope, object_id, owner_id)
             else public.is_activity_space_member(activity_space_id) end)
  $sql$;
  execute 'drop function public.artifact_scope_visible(uuid, text, uuid, uuid, uuid)';
  execute $sql$
    create or replace function public.folders_inherit_scope()
     RETURNS trigger
     LANGUAGE plpgsql
     SET search_path TO 'public'
    AS $fn$
      declare
        p public.folders%rowtype;
      begin
        if new.parent_id is null then
          return new;
        end if;
        select * into p from public.folders where id = new.parent_id;
        if not found then
          return new;
        end if;
        new.activity_space_id := p.activity_space_id;
        new.app := p.app;
        new.scope := p.scope;
        new.object_id := p.object_id;
        new.owner_id := p.owner_id;
        new.is_root := false;
        return new;
      end
      $fn$
  $sql$;
  execute $sql$
    create or replace function public.board_presence_allowed(p_topic text)
     RETURNS boolean
     LANGUAGE sql
     STABLE
     SET search_path TO ''
    AS $fn$
          select case
            when p_topic ~ '^board:(object|element|initiative):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
              then public.user_can_read_widget_subject(split_part(p_topic, ':', 2), split_part(p_topic, ':', 3)::uuid)
            else false
          end
        $fn$
  $sql$;
  execute $sql$
    create or replace function public.user_can_see_widget_subject(_kind text, _id uuid)
     RETURNS boolean
     LANGUAGE sql
     STABLE
     SET search_path TO ''
    AS $fn$
          select case _kind
            when 'me' then _id = (select auth.uid())
            when 'object' then public.user_can_see_object(_id)
            when 'element' then public.user_can_see_element(_id)
            when 'initiative' then public.user_can_see_strategy(_id)
            else false
          end
        $fn$
  $sql$;
  execute $sql$
    create or replace function public.user_can_read_widget_subject(_kind text, _id uuid)
     RETURNS boolean
     LANGUAGE sql
     STABLE
     SET search_path TO ''
    AS $fn$
            select case _kind
              when 'me' then _id = (select auth.uid())
              when 'object' then public.user_can_read_object(_id)
              when 'element' then public.user_can_read_element(_id)
              when 'initiative' then public.user_can_read_strategy(_id)
              else false
            end
          $fn$
  $sql$;
  execute 'alter policy element_templates_select on public.element_templates using (activity_space_id in (select alcon_internal.my_space_ids()))';
  execute 'alter policy element_templates_insert on public.element_templates with check (alcon_internal.user_manages_space_settings(activity_space_id))';
  execute $sql$
    alter policy element_templates_update on public.element_templates
      using (alcon_internal.user_manages_space_settings(activity_space_id))
      with check (alcon_internal.user_manages_space_settings(activity_space_id))
  $sql$;
  execute 'alter policy element_templates_delete on public.element_templates using (alcon_internal.user_manages_space_settings(activity_space_id))';
  execute $sql$
    alter policy element_reactions_insert on public.element_reactions with check (
    ((user_id = ( SELECT auth.uid() AS uid)) AND
    CASE
        WHEN (element_id IS NOT NULL) THEN user_can_see_element(element_id)
        WHEN (strategy_id IS NOT NULL) THEN user_can_read_strategy(strategy_id)
        WHEN (object_id IS NOT NULL) THEN user_can_see_object(object_id)
        WHEN (vision_id IS NOT NULL) THEN user_can_see_vision(vision_id)
        ELSE (EXISTS ( SELECT 1
           FROM element_comments c
          WHERE ((c.id = element_reactions.comment_id) AND user_can_see_element(c.element_id))))
    END))
  $sql$;
  execute $sql$
    alter policy element_reactions_select on public.element_reactions using (

    CASE
        WHEN (element_id IS NOT NULL) THEN user_can_read_element(element_id)
        WHEN (strategy_id IS NOT NULL) THEN user_can_read_strategy(strategy_id)
        WHEN (object_id IS NOT NULL) THEN user_can_read_object(object_id)
        WHEN (vision_id IS NOT NULL) THEN user_can_see_vision(vision_id)
        ELSE (EXISTS ( SELECT 1
           FROM element_comments c
          WHERE (c.id = element_reactions.comment_id)))
    END)
  $sql$;
  execute $sql$
    alter policy artifact_links_insert on public.artifact_links with check (
    ((added_by = ( SELECT auth.uid() AS uid)) AND
    CASE
        WHEN (vision_id IS NOT NULL) THEN user_has_vision_role(vision_id, ARRAY['owner'::text, 'admin'::text, 'member'::text])
        WHEN (strategy_id IS NOT NULL) THEN alcon_internal.user_can_edit_strategy(strategy_id)
        WHEN (object_id IS NOT NULL) THEN user_can_see_object(object_id)
        ELSE user_can_see_element(element_id)
    END))
  $sql$;
  execute $sql$
    alter policy artifact_links_select on public.artifact_links using (

    CASE
        WHEN (vision_id IS NOT NULL) THEN user_can_see_vision(vision_id)
        WHEN (strategy_id IS NOT NULL) THEN user_can_read_strategy(strategy_id)
        WHEN (object_id IS NOT NULL) THEN user_can_read_object(object_id)
        ELSE user_can_read_element(element_id)
    END)
  $sql$;
  -- 6. Who may decide: what the refusals say.
  execute $sql$
    create or replace function public.element_assignees_guard_reviewer()
     RETURNS trigger
     LANGUAGE plpgsql
     SECURITY DEFINER
     SET search_path TO 'public'
    AS $fn$
      begin
        if auth.uid() is null or public.alcon_restoring() then return coalesce(new, old); end if;
        if tg_op = 'DELETE' then
          if old.role = 'reviewer' and exists (select 1 from public.elements e where e.id = old.element_id)
             and exists (select 1 from public.workers w where w.id = old.worker_id)
             and not public.user_can_manage_approval(old.element_id) then
            raise exception 'Only an owner or admin of its Object can remove a reviewer' using errcode = '42501';
          end if;
          return old;
        end if;
        if new.role = 'reviewer' and exists (select 1 from public.workers w where w.id = new.worker_id and w.user_id = auth.uid())
           and (tg_op = 'INSERT' or old.role <> 'reviewer') and exists (
             select 1 from public.element_assignees ea join public.workers w on w.id = ea.worker_id
             where ea.element_id = new.element_id and w.user_id = auth.uid() and ea.role in ('assignee', 'collaborator') and ea.id <> new.id) then
          raise exception 'Someone working on an Element cannot become its reviewer' using errcode = '42501';
        end if;
        if tg_op = 'UPDATE' and old.role in ('assignee', 'collaborator') and new.role = 'reviewer'
           and exists (select 1 from public.workers w where w.id = new.worker_id and w.user_id = auth.uid()) then
          raise exception 'Someone working on an Element cannot become its reviewer' using errcode = '42501';
        end if;
        if new.role = 'reviewer' and not public.user_can_manage_approval(new.element_id) then
          raise exception 'Only an owner or admin of its Object can name or change reviewers' using errcode = '42501';
        end if;
        if tg_op = 'UPDATE' and old.role = 'reviewer'
           and (new.role <> 'reviewer' or new.worker_id is distinct from old.worker_id or new.element_id is distinct from old.element_id)
           and not public.user_can_manage_approval(old.element_id) then
          raise exception 'Only an owner or admin of its Object can name or change reviewers' using errcode = '42501';
        end if;
        return new;
      end $fn$
  $sql$;
  execute $sql$
    create or replace function public.elements_guard_approval()
     RETURNS trigger
     LANGUAGE plpgsql
     SECURITY DEFINER
     SET search_path TO 'public'
    AS $fn$
      begin
        if auth.uid() is null or public.alcon_restoring() then return new; end if;
        if tg_op = 'INSERT' then
          new.approval_state := case when new.is_approval then 'pending' end;
          return new;
        end if;
        if coalesce(new.is_approval, false) and not coalesce(old.is_approval, false) then
          new.approval_state := 'pending';
        elsif not coalesce(new.is_approval, false) then
          if coalesce(old.is_approval, false) and not public.user_can_manage_approval(new.id) then
            raise exception 'Only an owner or admin of its Object can take the approval step off' using errcode = '42501';
          end if;
          new.approval_state := null;
        elsif new.approval_state is distinct from old.approval_state and coalesce(new.approval_state, 'pending') <> 'pending'
              and not public.user_can_decide_approval(new.id) then
          raise exception 'Only a reviewer, or an owner or admin of its Object who is not working on it, can decide this approval'
            using errcode = '42501';
        end if;
        if coalesce(old.is_approval, false)
           and (new.object_id is distinct from old.object_id or new.owner_id is distinct from old.owner_id)
           and not public.user_can_manage_approval(old.id) then
          raise exception 'Only an owner or admin of its Object can move an Element that needs approval' using errcode = '42501';
        end if;
        if new.status = 'done' and old.status is distinct from 'done'
           and coalesce(new.is_approval, false) and new.approval_state is distinct from 'approved' then
          raise exception 'This Element needs approval before it can be marked done.' using errcode = '22023';
        end if;
        return new;
      end $fn$
  $sql$;
  execute $sql$
    create or replace function public.archive_object(p_object uuid)
     RETURNS timestamp with time zone
     LANGUAGE plpgsql
     SECURITY DEFINER
     SET search_path TO ''
    AS $fn$
        declare
          v_at timestamptz;
        begin
          if auth.uid() is null then
            raise exception 'Sign in to archive an Object' using errcode = '42501';
          end if;
          if not public.user_can_see_object(p_object) then
            raise exception 'Object not found' using errcode = 'P0002';
          end if;
          if not alcon_internal.user_manages_object(p_object) then
            raise exception 'Only owners or admins of this Object, or the owner of its Space, can archive or restore it'
              using errcode = '42501';
          end if;
          update public.objects set archived_at = coalesce(archived_at, now())
           where id = p_object
          returning archived_at into v_at;
          return v_at;
        end
        $fn$
  $sql$;
  execute $sql$
    create or replace function public.restore_object(p_object uuid)
     RETURNS void
     LANGUAGE plpgsql
     SECURITY DEFINER
     SET search_path TO ''
    AS $fn$
        begin
          if auth.uid() is null then
            raise exception 'Sign in to restore an Object' using errcode = '42501';
          end if;
          if not public.user_can_see_object(p_object) then
            raise exception 'Object not found' using errcode = 'P0002';
          end if;
          if not alcon_internal.user_manages_object(p_object) then
            raise exception 'Only owners or admins of this Object, or the owner of its Space, can archive or restore it'
              using errcode = '42501';
          end if;
          update public.objects set archived_at = null where id = p_object;
        end
        $fn$
  $sql$;
  execute $sql$
    create or replace function alcon_internal.objects_archive_guard()
     RETURNS trigger
     LANGUAGE plpgsql
     SECURITY DEFINER
     SET search_path TO ''
    AS $fn$
        begin
          if auth.uid() is null then
            return new;
          end if;
          if new.archived_at is not distinct from old.archived_at then
            new.archived_by := old.archived_by;
            return new;
          end if;
          if not alcon_internal.user_manages_object(old.id) then
            raise exception 'Only owners or admins of this Object, or the owner of its Space, can archive or restore it'
              using errcode = '42501';
          end if;
          if new.archived_at is null then
            new.archived_by := null;
          elsif old.archived_at is null then
            new.archived_at := now();
            new.archived_by := auth.uid();
          else
            new.archived_at := old.archived_at;
            new.archived_by := old.archived_by;
          end if;
          return new;
        end
        $fn$
  $sql$;
  execute $sql$
    create or replace function public.notify_element_comment()
     RETURNS trigger
     LANGUAGE plpgsql
     SECURITY DEFINER
     SET search_path TO 'public'
    AS $fn$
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
          -- owner, who looks after its Object, and everyone already in the thread — minus the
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
        $fn$
  $sql$;
  execute $sql$
    create or replace function public.sync_element_primary_object()
     RETURNS trigger
     LANGUAGE plpgsql
     SECURITY DEFINER
     SET search_path TO 'public'
    AS $fn$
        begin
          -- object_id cleared: the Element has left its Object.
          -- The row that recorded the old primary home goes; homes it was given
          -- besides (is_primary false) stay, the junction being their record.
          if new.object_id is null then
            if tg_op = 'UPDATE' and old.object_id is not null then
              delete from element_objects
               where element_id = new.id and object_id = old.object_id and is_primary;
            end if;
            return new;
          end if;
          -- A changed object_id is a move: the Element leaves the Object that was
          -- its primary home. Homes it was deliberately given besides stay.
          if tg_op = 'UPDATE' and old.object_id is distinct from new.object_id and old.object_id is not null then
            delete from element_objects
             where element_id = new.id and object_id = old.object_id and is_primary;
          end if;
          -- Exactly one primary: whatever else was marked primary steps down.
          update element_objects set is_primary = false
           where element_id = new.id and object_id <> new.object_id and is_primary;
          insert into element_objects (element_id, object_id, is_primary)
          values (new.id, new.object_id, true)
          on conflict (element_id, object_id) do update set is_primary = true;
          return new;
        end
        $fn$
  $sql$;
  -- 7. The columns, with the rules that name them.
  execute 'alter table public.boards drop constraint boards_subject_kind_check';
  execute $sql$
    alter table public.boards add constraint boards_subject_kind_check check (subject_kind in ('me', 'object', 'element', 'initiative'))
  $sql$;
  execute 'alter table public.widgets drop constraint widgets_origin_kind_check';
  execute $sql$
    alter table public.widgets add constraint widgets_origin_kind_check check (origin_kind in ('me', 'object', 'element', 'initiative'))
  $sql$;
  execute 'alter table public.home_pins drop constraint home_pins_entity_type_check';
  execute $sql$
    alter table public.home_pins add constraint home_pins_entity_type_check check (entity_type in ('vision', 'object', 'element', 'note_folder', 'strategy', 'diagram', 'chat', 'talk'))
  $sql$;
  execute 'alter table public.intent_bindings drop constraint intent_bindings_target_type_check';
  execute $sql$
    alter table public.intent_bindings add constraint intent_bindings_target_type_check check (target_type in ('object', 'element', 'phase', 'worker'))
  $sql$;
  execute 'alter table public.artifact_links drop constraint artifact_links_one_subject';
  execute 'alter table public.artifact_links add constraint artifact_links_one_subject check (num_nonnulls(vision_id, strategy_id, object_id, element_id) = 1)';
  execute 'alter table public.custom_columns drop constraint custom_columns_scope_check';
  execute 'alter table public.custom_columns add constraint custom_columns_scope_check check (num_nonnulls(object_id, activity_space_id, owner_user_id) = 1)';
  execute 'alter table public.element_reactions drop constraint element_reactions_check';
  execute 'alter table public.element_reactions add constraint element_reactions_check check (num_nonnulls(element_id, comment_id, strategy_id, object_id, vision_id) = 1)';
  execute 'alter table public.element_templates drop constraint element_templates_one_home';
  execute 'alter table public.element_templates add constraint element_templates_one_home check (activity_space_id is not null)';
  execute 'alter table public.membership_invitations drop constraint membership_invitations_one_scope';
  execute 'alter table public.membership_invitations add constraint membership_invitations_one_scope check (num_nonnulls(activity_space_id, object_id) = 1)';
  execute 'alter table public.folders drop constraint folders_scope_check';
  execute $sql$
    alter table public.folders add constraint folders_scope_check check (scope in ('space', 'object', 'my') and (app <> 'files'
        or (scope = 'space' and object_id is null and owner_id is null)
        or (scope = 'object' and object_id is not null and owner_id is null)
        or (scope = 'my' and owner_id is not null and object_id is null)))
  $sql$;
  execute 'drop index public.artifact_links_unique, public.folders_one_root_idx, public.membership_invitations_one_pending';
  execute 'alter table public.agent_runs drop column domain_id';
  execute 'alter table public.artifact_links drop column domain_id';
  execute 'alter table public.custom_columns drop column domain_id';
  execute 'alter table public.dev_control drop column domain_id';
  execute 'alter table public.element_reactions drop column domain_id';
  execute 'alter table public.element_templates drop column domain_id';
  execute 'alter table public.folders drop column domain_id';
  execute 'alter table public.membership_invitations drop column domain_id';
  execute 'alter table public.memories drop column domain_id';
  execute 'alter table public.objects drop column domain_id';
  execute 'alter table public.phases drop column domain_id';
  execute 'alter table public.tables drop column domain_id';
  execute 'alter table public.workflow_deployments drop column domain_id';
  execute 'create unique index artifact_links_unique on public.artifact_links (coalesce(vision_id, strategy_id, object_id, element_id), coalesce(file_id::text, note_id::text, deck_id))';
  execute $sql$
    create unique index folders_one_root_idx on public.folders (activity_space_id, scope, coalesce(object_id, owner_id, '00000000-0000-0000-0000-000000000000'::uuid))
      where is_root and deleted_at is null
  $sql$;
  execute $sql$
    create unique index membership_invitations_one_pending on public.membership_invitations (coalesce(activity_space_id, object_id), invitee_id) where status = 'pending'
  $sql$;
  execute 'alter table public.phases alter column activity_space_id set not null';
  execute 'create index if not exists phases_space_status_idx on public.phases (activity_space_id, status, order_index)';
  execute 'create index if not exists objects_active_space_idx on public.objects (activity_space_id) where archived_at is null';
  -- 8. The tables, and the functions that were only theirs.
  execute 'drop table public.approach_assessments, public.approach_reviews, public.approach_contributions, public.approach_conditions, public.domain_approaches';
  execute 'drop table public.object_domains, public.strategy_domains, public.domain_members, public.domains';
  execute 'drop function alcon_internal.no_domains()';
  execute 'drop function alcon_internal.domains_carry_objects_space()';
  execute 'drop function alcon_internal.domains_delete_guard()';
  execute 'drop function alcon_internal.domains_space_move_guard()';
  execute 'drop function alcon_internal.objects_domain_move_guard()';
  execute 'drop function public.domain_within_plan()';
  execute 'drop function alcon_approach_internal.version_after_contribution_delete()';
  execute 'drop function alcon_approach_internal.version_after_object_membership()';
  execute 'drop function public.stamp_approach_child()';
  execute 'drop function public.stamp_domain_approach()';
  execute 'drop function public.can_edit_domain_approaches(uuid)';
  execute 'drop function public.edit_approach_plan_item(text, uuid, integer, jsonb)';
  execute 'drop function public.merge_domain_label_colors(uuid, jsonb, text[])';
  execute 'drop function public.set_domain_member_role(uuid, uuid, text)';
  execute 'drop function public.get_space_guest_domain_members(uuid)';
  execute 'drop function alcon_internal.user_can_link_object_domain(uuid, uuid)';
  execute 'drop function alcon_internal.user_can_unlink_object_domain(uuid, uuid)';
  execute 'drop function alcon_internal.my_readable_domain_ids()';
  execute 'drop function alcon_internal.visible_domain_ids()';
  execute 'drop function alcon_internal.user_can_read_domain_as(uuid, uuid)';
  execute 'drop function alcon_internal.user_can_see_domain_as(uuid, uuid)';
  execute 'drop function alcon_internal.user_is_domain_member_as(uuid, uuid)';
  execute 'drop function public.user_can_read_domain(uuid)';
  execute 'drop function public.user_can_see_domain(uuid)';
  execute 'drop function public.user_has_domain_role(uuid, text[])';
  execute 'drop function public.user_is_domain_member(uuid)';
  execute 'drop schema if exists alcon_approach_internal';
end
$mig$;
