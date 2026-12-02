-- An invitation to an Object is enough to work in it or to look on, and the
-- people who manage an Object are the same wherever it is asked.
--
-- 1. An Object has viewers: object_members.role gains 'viewer', for someone
--    outside its Space (or the private Domain it is in), who reads everything
--    in it and changes nothing. As with a Domain's viewers there are two
--    questions. Read (user_can_read_object) is answered by any membership;
--    work (user_can_see_object, and every write built on it) is not answered
--    by a viewer's. Someone who works in the Object through its Space or
--    Domain is never made a viewer of it: that would read as a restriction
--    it is not.
-- 2. invite_member invites to an Object as a viewer too; respond_to_invite
--    enrols with the invitation's role.
-- 3. set_object_member_role: whoever manages the Object changes a member's
--    role; ownership is granted and taken by its owners, its Space's owners
--    (in no Domain) or its Domain's. Its last owner stays one.
-- 4. get_space_guest_object_members: who reaches an Object of the Space
--    without being a member of it.
-- 5. An Object in no Domain is managed, beside its owners and admins and its
--    Space's owners, by its lead and by who made it, as long as they work in
--    it. Anyone who works in an Object can set its lead, so making oneself
--    the lead is for who manages it already.
-- 6. list_object_workers: the Workers an Object's work can go to. Asking the
--    Space (list_assignable_workers) also names the guests of its other
--    Objects and Domains, who do not see this one.
--
-- Guarded: preview branches replay this on an empty database.

do $mig$
begin
  if to_regclass('public.objects') is null or to_regclass('public.object_members') is null
     or to_regclass('public.domains') is null or to_regclass('public.domain_members') is null
     or to_regclass('public.object_domains') is null or to_regclass('public.activity_space_members') is null
     or to_regclass('public.membership_invitations') is null or to_regclass('public.notifications') is null
     or to_regclass('public.workers') is null or to_regclass('public.profiles') is null
     or to_regprocedure('alcon_internal.my_space_ids()') is null
     or to_regprocedure('alcon_internal.user_manages_scope_as(uuid, text, uuid)') is null
     or to_regprocedure('alcon_internal.user_can_list_worker(uuid)') is null
     or to_regprocedure('alcon_internal.worker_in_space(uuid, uuid)') is null
     or to_regprocedure('alcon_internal.user_is_object_member_as(uuid, uuid)') is null then
    raise notice 'object_guests skipped: base schema not present'; return;
  end if;
  set local lock_timeout = '5s';

  -- 1.
  execute 'alter table public.object_members drop constraint if exists object_members_role_check';
  execute $q$alter table public.object_members add constraint object_members_role_check
    check (role in ('owner', 'admin', 'member', 'viewer'))$q$;

  execute $sql$
    create or replace function public.user_is_object_member(_object_id uuid)
    returns boolean language sql stable security definer set search_path = public as $f$
      select exists (select 1 from object_members
                      where object_id = _object_id and user_id = auth.uid() and role <> 'viewer');
    $f$
  $sql$;
  execute $sql$
    create or replace function alcon_internal.user_is_object_member_as(p_object uuid, p_user uuid)
    returns boolean language sql stable security definer set search_path = public as $f$
      select exists (select 1 from public.object_members
                      where object_id = p_object and user_id = p_user and role <> 'viewer');
    $f$
  $sql$;
  execute $sql$
    create or replace function alcon_internal.user_is_on_object_as(p_object uuid, p_user uuid)
    returns boolean language sql stable security definer set search_path = public as $f$
      select exists (select 1 from public.object_members where object_id = p_object and user_id = p_user);
    $f$
  $sql$;
  execute 'revoke all on function alcon_internal.user_is_on_object_as(uuid, uuid) from public, anon';
  execute 'grant execute on function alcon_internal.user_is_on_object_as(uuid, uuid) to authenticated, service_role';

  execute $sql$
    create or replace function public.user_can_read_object(_object_id uuid)
    returns boolean language sql stable security definer set search_path = public as $f$
      select
        alcon_internal.user_is_on_object_as(_object_id, auth.uid())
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
    create or replace function alcon_internal.user_can_read_object_as(p_object uuid, p_user uuid)
    returns boolean language sql stable security definer set search_path = public as $f$
      select
        alcon_internal.user_is_on_object_as(p_object, p_user)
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
    create or replace function alcon_internal.visible_object_ids()
    returns setof uuid language sql stable security definer set search_path = public as $f$
      with vd as (select alcon_internal.visible_domain_ids() as id)
      select om.object_id from public.object_members om where om.user_id = auth.uid() and om.role <> 'viewer'
      union
      select o.id from public.objects o where o.domain_id in (select id from vd)
      union
      select od.object_id from public.object_domains od where od.domain_id in (select id from vd)
      union
      select o.id from public.objects o
       where o.domain_id is null and o.activity_space_id in (select alcon_internal.my_space_ids());
    $f$
  $sql$;

  execute 'drop policy if exists object_members_select on public.object_members';
  execute $p$create policy object_members_select on public.object_members for select
    using (user_id = (select auth.uid())
           or (pg_has_role('authenticated', 'usage')
               and (alcon_internal.user_is_on_object_as(object_id, (select auth.uid()))
                    or alcon_internal.user_manages_scope_as((select auth.uid()), 'object', object_id))))$p$;

  -- Whether someone works in the Object without being a member of it.
  execute $sql$
    create or replace function alcon_internal.user_reaches_object_as(p_object uuid, p_user uuid)
    returns boolean language sql stable security definer set search_path = '' as $f$
      select exists (select 1 from public.objects o
                      where o.id = p_object
                        and ((o.domain_id is not null and alcon_internal.user_can_see_domain_as(o.domain_id, p_user))
                             or (o.domain_id is null and o.activity_space_id is not null
                                 and alcon_internal.is_activity_space_member_as(o.activity_space_id, p_user))))
          or exists (select 1 from public.object_domains od
                      where od.object_id = p_object and alcon_internal.user_can_see_domain_as(od.domain_id, p_user))
    $f$
  $sql$;
  execute 'revoke all on function alcon_internal.user_reaches_object_as(uuid, uuid) from public, anon, authenticated';
  execute 'grant execute on function alcon_internal.user_reaches_object_as(uuid, uuid) to service_role';

  -- 2.
  execute 'alter table public.membership_invitations drop constraint if exists membership_invitations_role_check';
  execute $q$alter table public.membership_invitations add constraint membership_invitations_role_check
    check (role in ('member', 'viewer') and (role = 'member' or activity_space_id is null))$q$;

  execute $sql$
    create or replace function public.invite_member(p_scope text, p_scope_id uuid, p_user uuid, p_role text default 'member')
    returns uuid language plpgsql security definer set search_path = '' as $f$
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
        if p_scope is null or p_scope not in ('space', 'domain', 'object') or p_scope_id is null or p_user is null then
          raise exception 'Choose a Space, Domain or Object and a person to invite' using errcode = '22023';
        end if;
        if v_role not in ('member', 'viewer') or (v_role = 'viewer' and p_scope = 'space') then
          raise exception 'Invite to a Domain or an Object as a member or a viewer, and to a Space as a member'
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
        elsif p_scope = 'domain' then
          select d.name into v_scope_name from public.domains d where d.id = p_scope_id;
          select exists (select 1 from public.domain_members
                          where domain_id = p_scope_id and user_id = p_user) into v_is_member;
          v_label := 'Domain';
        else
          select o.name into v_scope_name from public.objects o where o.id = p_scope_id;
          select exists (select 1 from public.object_members
                          where object_id = p_scope_id and user_id = p_user) into v_is_member;
          v_label := 'Object';
        end if;
        if v_is_member then
          raise exception 'This person is already a member' using errcode = '23505';
        end if;
        -- A Space member already works in the Space's workspace Domains; a
        -- viewer invitation would read as a restriction it is not.
        if v_role = 'viewer' and (exists (
             select 1 from public.domains d
               join public.activity_space_members m on m.activity_space_id = d.activity_space_id
              where d.id = p_scope_id and d.privacy = 'workspace' and m.user_id = p_user)
             or (p_scope = 'object' and alcon_internal.user_reaches_object_as(p_scope_id, p_user))) then
          raise exception 'This person already works in this % as a member of its Space. Invite them as a member, or change their role in its member list.', v_label
            using errcode = '22023', hint = 'alcon:viewer_reaches_through_space';
        end if;
        if exists (select 1 from public.membership_invitations
                    where status = 'pending' and invitee_id = p_user
                      and coalesce(activity_space_id, domain_id, object_id) = p_scope_id) then
          raise exception 'This person already has a pending invitation' using errcode = '23505';
        end if;
        if exists (select 1 from public.membership_invitations
                    where status = 'declined' and invitee_id = p_user
                      and coalesce(activity_space_id, domain_id, object_id) = p_scope_id
                      and responded_at > now() - interval '7 days') then
          raise exception 'This person declined an invitation here in the last 7 days' using errcode = '22023';
        end if;

        select nullif(btrim(p.display_name), '') into v_inviter_name from public.profiles p where p.id = v_actor;

        insert into public.membership_invitations
          (activity_space_id, domain_id, object_id, invitee_id, invited_by, role, scope_name, inviter_name)
        values (
          case when p_scope = 'space' then p_scope_id end,
          case when p_scope = 'domain' then p_scope_id end,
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
    $f$
  $sql$;

  execute $sql$
    create or replace function public.respond_to_invite(p_invitation uuid, p_accept boolean)
    returns text language plpgsql security definer set search_path = '' as $f$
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

        v_scope := case when v.activity_space_id is not null then 'space'
                        when v.domain_id is not null then 'domain' else 'object' end;
        v_scope_id := coalesce(v.activity_space_id, v.domain_id, v.object_id);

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
          elsif v_scope = 'domain' then
            insert into public.domain_members (domain_id, user_id, role)
            values (v.domain_id, v.invitee_id,
                    case when v.role = 'viewer' then 'viewer' else 'member' end)
            on conflict do nothing;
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
    $f$
  $sql$;

  -- 3.
  execute $sql$
    create or replace function public.set_object_member_role(p_object uuid, p_user uuid, p_role text)
    returns text language plpgsql security definer set search_path = '' as $f$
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
                and case when o.domain_id is not null
                      then exists (select 1 from public.domain_members dm
                                    where dm.domain_id = o.domain_id and dm.user_id = v_actor and dm.role = 'owner')
                      else exists (select 1 from public.activity_space_members m
                                    where m.activity_space_id = o.activity_space_id and m.user_id = v_actor and m.role = 'owner')
                    end) then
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
    $f$
  $sql$;
  execute 'revoke all on function public.set_object_member_role(uuid, uuid, text) from public, anon';
  execute 'grant execute on function public.set_object_member_role(uuid, uuid, text) to authenticated, service_role';

  -- 4.
  execute $sql$
    create or replace function public.get_space_guest_object_members(p_space_id uuid)
    returns table (user_id uuid, object_id uuid, object_name text, object_role text)
    language sql stable security definer set search_path = public, pg_catalog as $f$
      select om.user_id, o.id, o.name::text, om.role
      from objects o
      join object_members om on om.object_id = o.id
      where o.activity_space_id = p_space_id
        and is_activity_space_member(p_space_id)
        and o.id in (select alcon_internal.my_readable_object_ids())
        and not exists (
          select 1 from activity_space_members asm
          where asm.activity_space_id = p_space_id and asm.user_id = om.user_id
        );
    $f$
  $sql$;
  execute 'revoke all on function public.get_space_guest_object_members(uuid) from public, anon';
  execute 'grant execute on function public.get_space_guest_object_members(uuid) to authenticated, service_role';

  -- 6.
  execute $sql$
    create or replace function public.list_object_workers(p_object_id uuid)
    returns setof public.workers language plpgsql stable security definer set search_path = public as $f$
    declare
      v_space uuid;
    begin
      if auth.uid() is null or not public.user_can_read_object(p_object_id) then return; end if;
      select o.activity_space_id into v_space from public.objects o where o.id = p_object_id;
      return query
        select w.* from public.workers w
         where alcon_internal.user_can_list_worker(w.id)
           and (v_space is null or alcon_internal.worker_in_space(w.id, v_space))
           and (w.user_id is null or alcon_internal.user_can_see_object_as(p_object_id, w.user_id))
           and (w.status is distinct from 'inactive' or w.user_id = auth.uid())
         order by w.type, w.name;
    end
    $f$
  $sql$;
  execute 'revoke all on function public.list_object_workers(uuid) from public, anon';
  execute 'grant execute on function public.list_object_workers(uuid) to authenticated, service_role';

  -- 5.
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
                              where m.activity_space_id = o.activity_space_id and m.user_id = p_user and m.role = 'owner')
                  or ((o.user_id = p_user
                       or exists (select 1 from public.workers w where w.id = o.lead_id and w.user_id = p_user))
                      and alcon_internal.user_can_see_object_as(o.id, p_user))))
        else false
      end
    $f$
  $sql$;

  execute $sql$
    create or replace function alcon_internal.objects_lead_guard()
    returns trigger language plpgsql security definer set search_path = '' as $f$
    begin
      if new.domain_id is null and auth.uid() is not null
         and new.lead_id is distinct from old.lead_id
         and exists (select 1 from public.workers w where w.id = new.lead_id and w.user_id = auth.uid())
         and not alcon_internal.user_manages_scope_as(auth.uid(), 'object', old.id) then
        raise exception 'Only people who manage this Object can make themselves its lead' using errcode = '42501';
      end if;
      return new;
    end
    $f$
  $sql$;
  execute 'revoke all on function alcon_internal.objects_lead_guard() from public';
  execute 'drop trigger if exists objects_lead_guard on public.objects';
  execute 'create trigger objects_lead_guard before update of lead_id on public.objects
    for each row execute function alcon_internal.objects_lead_guard()';
end $mig$;
