-- An invitation to an Object is enough to work in it or to look on, and the
-- who only looks on changes nothing.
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
-- 5. The lead of an Object in no Domain decides its approvals and is told of
--    its work, as a member of its Space. Its members, archive and deletion
--    stay with its owners and admins and the Space's owners: anyone who works
--    in an Object can set its lead.
-- 6. list_object_workers: the Workers an Object's work can go to. Asking the
--    Space (list_assignable_workers) also names the guests of its other
--    Objects and Domains, who do not see this one.
-- 7. What was written by whoever could read is written by whoever works
--    there, for an Object's viewers and a Domain's alike: files on an Object,
--    an Element or a Portfolio, with their words and their bytes; a
--    Portfolio's runs, comments and boards. user_can_see_strategy, which only
--    writes ask, answers that for a Portfolio: the members of its Space, and
--    who works in an Object of it.
--
-- Guarded: preview branches replay this on an empty database.

do $mig$
begin
  if to_regclass('public.objects') is null or to_regclass('public.object_members') is null
     or to_regclass('public.domains') is null or to_regclass('public.domain_members') is null
     or to_regclass('public.object_domains') is null or to_regclass('public.activity_space_members') is null
     or to_regclass('public.membership_invitations') is null or to_regclass('public.notifications') is null
     or to_regclass('public.workers') is null or to_regclass('public.profiles') is null
     or to_regclass('public.attachments') is null or to_regclass('public.attachment_texts') is null
     or to_regclass('public.agent_runs') is null or to_regclass('public.strategies') is null
     or to_regclass('public.strategy_objects') is null or to_regclass('public.element_objects') is null
     or to_regprocedure('public.attachment_version_prunable(uuid)') is null
     or to_regprocedure('public.user_can_see_artifact_folder(uuid)') is null
     or to_regprocedure('alcon_internal.object_owners_to_notify(uuid)') is null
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

  -- 5. Every branch but the lead's as it was.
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
    -- In no Domain: the Object's own managers, and its lead.
    free as (
      select o.id as object_id, o.lead_id, o.activity_space_id
        from home h join public.objects o on o.id = h.object_id where o.domain_id is null
    )
    select auth.uid() is not null and public.user_can_see_element(p_element) and case
      when exists (select 1 from free f where alcon_internal.user_manages_scope_as(auth.uid(), 'object', f.object_id))
        then true
      when exists (select 1 from free f
                     join public.workers w on w.id = f.lead_id and w.user_id = auth.uid()
                     join public.activity_space_members m on m.activity_space_id = f.activity_space_id and m.user_id = auth.uid())
        then true
      when exists (select 1 from domains)
        then exists (select 1 from domains d where public.user_has_domain_role(d.domain_id, array['owner', 'admin']))
      when exists (select 1 from home)
        then exists (select 1 from home h join public.objects o on o.id = h.object_id where o.user_id = auth.uid())
      else exists (select 1 from public.elements e where e.id = p_element and e.owner_id = auth.uid())
    end;
    $f$
  $sql$;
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
          join public.activity_space_members m on m.activity_space_id = o.activity_space_id and m.user_id = w.user_id
         where o.domain_id is null
      )
      select d.user_id from o join public.domains d on d.id = o.domain_id where d.user_id is not null
      union
      select user_id from own
      union
      select m.user_id from o join public.activity_space_members m on m.activity_space_id = o.activity_space_id
       where o.domain_id is null and m.role = 'owner' and not exists (select 1 from own)
    $f$
  $sql$;

  -- 7.
  execute $sql$
    create or replace function public.user_can_see_strategy(_strategy_id uuid)
    returns boolean language sql stable security definer set search_path = public as $f$
      select
        exists (select 1 from public.strategies s
                 where s.id = _strategy_id
                   and (s.created_by = auth.uid()
                        or (s.activity_space_id is not null
                            and public.is_activity_space_member(s.activity_space_id))))
        or exists (select 1 from public.strategy_objects so
                    where so.strategy_id = _strategy_id
                      and public.user_can_see_object(so.object_id));
    $f$
  $sql$;
  -- Whether a file's holder is one the caller works in. A folder is read and
  -- changed by the same people (folders_visible).
  execute $sql$
    create or replace function alcon_internal.user_works_on_file_of(p_element uuid, p_object uuid, p_strategy uuid, p_folder uuid)
    returns boolean language sql stable security definer set search_path = '' as $f$
      select auth.uid() is not null and (
        (p_element is not null and public.user_can_see_element(p_element))
        or (p_object is not null and public.user_can_see_object(p_object))
        or (p_strategy is not null and public.user_can_see_strategy(p_strategy))
        or (p_folder is not null and public.user_can_see_artifact_folder(p_folder)))
    $f$
  $sql$;
  execute $sql$
    create or replace function alcon_internal.user_works_on_file(p_attachment uuid)
    returns boolean language sql stable security definer set search_path = '' as $f$
      select exists (select 1 from public.attachments a
                      where a.id = p_attachment
                        and alcon_internal.user_works_on_file_of(a.element_id, a.object_id, a.strategy_id, a.folder_id))
    $f$
  $sql$;
  -- The holder in a stored file's path ("<kind>/<id>/…"), as text.
  execute $sql$
    create or replace function alcon_internal.user_works_on_file_at(p_kind text, p_owner text)
    returns boolean language sql stable security definer set search_path = '' as $f$
      select auth.uid() is not null and coalesce(case p_kind
        when 'element' then exists (select 1 from public.elements x where x.id::text = p_owner and public.user_can_see_element(x.id))
        when 'object' then exists (select 1 from public.objects x where x.id::text = p_owner and public.user_can_see_object(x.id))
        when 'strategy' then exists (select 1 from public.strategies x where x.id::text = p_owner and public.user_can_see_strategy(x.id))
        else true
      end, false)
    $f$
  $sql$;
  execute 'revoke all on function alcon_internal.user_works_on_file_of(uuid, uuid, uuid, uuid) from public, anon';
  execute 'revoke all on function alcon_internal.user_works_on_file(uuid) from public, anon';
  execute 'revoke all on function alcon_internal.user_works_on_file_at(text, text) from public, anon';
  execute 'grant execute on function alcon_internal.user_works_on_file_of(uuid, uuid, uuid, uuid) to authenticated, service_role';
  execute 'grant execute on function alcon_internal.user_works_on_file(uuid) to authenticated, service_role';
  execute 'grant execute on function alcon_internal.user_works_on_file_at(text, text) to authenticated, service_role';

  execute 'drop policy if exists attachments_insert on public.attachments';
  execute 'create policy attachments_insert on public.attachments for insert to authenticated
    with check (uploaded_by = (select auth.uid())
                and alcon_internal.user_works_on_file_of(element_id, object_id, strategy_id, folder_id))';
  execute 'drop policy if exists attachments_update on public.attachments';
  execute 'create policy attachments_update on public.attachments for update to authenticated
    using (alcon_internal.user_works_on_file_of(element_id, object_id, strategy_id, folder_id))
    with check (alcon_internal.user_works_on_file_of(element_id, object_id, strategy_id, folder_id)
                and (deleted_by is null or deleted_by = (select auth.uid())))';
  execute 'drop policy if exists attachments_delete on public.attachments';
  execute $p$create policy attachments_delete on public.attachments for delete to authenticated
    using (alcon_internal.user_works_on_file_of(element_id, object_id, strategy_id, folder_id)
           and (deleted_at < now() - interval '30 days' or public.attachment_version_prunable(id)))$p$;

  execute 'drop policy if exists "attachment texts visible" on public.attachment_texts';
  execute 'drop policy if exists attachment_texts_select on public.attachment_texts';
  execute 'create policy attachment_texts_select on public.attachment_texts for select to authenticated
    using (exists (select 1 from public.attachments a where a.id = attachment_texts.attachment_id))';
  execute 'drop policy if exists attachment_texts_insert on public.attachment_texts';
  execute 'create policy attachment_texts_insert on public.attachment_texts for insert to authenticated
    with check (alcon_internal.user_works_on_file(attachment_id))';
  execute 'drop policy if exists attachment_texts_update on public.attachment_texts';
  execute 'create policy attachment_texts_update on public.attachment_texts for update to authenticated
    using (alcon_internal.user_works_on_file(attachment_id)) with check (alcon_internal.user_works_on_file(attachment_id))';
  execute 'drop policy if exists attachment_texts_delete on public.attachment_texts';
  execute 'create policy attachment_texts_delete on public.attachment_texts for delete to authenticated
    using (alcon_internal.user_works_on_file(attachment_id))';

  if to_regclass('storage.objects') is not null then
    execute 'drop policy if exists "attachments storage insert" on storage.objects';
    execute $p$create policy "attachments storage insert" on storage.objects for insert to authenticated
      with check (bucket_id = 'element-files' and owner = (select auth.uid())
        and public.attachment_owner_visible((storage.foldername(name))[1], (storage.foldername(name))[2])
        and alcon_internal.user_works_on_file_at((storage.foldername(name))[1], (storage.foldername(name))[2]))$p$;
    execute 'drop policy if exists "attachments storage delete" on storage.objects';
    execute $p$create policy "attachments storage delete" on storage.objects for delete to authenticated
      using (bucket_id = 'element-files' and (owner = (select auth.uid())
        or exists (select 1 from public.attachments a where a.path = objects.name
          and alcon_internal.user_works_on_file_of(a.element_id, a.object_id, a.strategy_id, a.folder_id)
          and (a.deleted_at < now() - interval '30 days' or public.attachment_version_prunable(a.id)))))$p$;
  end if;

  -- A Portfolio's run: whoever works on it. The rest as it was.
  execute 'drop policy if exists agent_runs_insert on public.agent_runs';
  execute $p$create policy agent_runs_insert on public.agent_runs for insert
    with check (triggered_by = (select auth.uid()) and (
      (element_id is not null and public.user_can_see_element(element_id)
        and (worker_id is null or public.worker_assignable(worker_id, element_id)))
      or (element_id is null and strategy_id is not null and worker_id is null
        and public.user_can_see_strategy(strategy_id))
      or (element_id is null and strategy_id is null and ai_session_id is not null and worker_id is null
        and exists (select 1 from public.ai_sessions s where s.id = agent_runs.ai_session_id and s.user_id = (select auth.uid())))
      or (element_id is null and strategy_id is null and ai_session_id is null and integration_draft_id is not null and worker_id is null
        and exists (select 1 from public.integration_drafts d where d.id = agent_runs.integration_draft_id and d.created_by = (select auth.uid())))
      or (element_id is null and strategy_id is null and ai_session_id is null and integration_draft_id is null and promotion_draft_id is not null and worker_id is null
        and exists (select 1 from public.promotion_drafts d where d.id = agent_runs.promotion_draft_id and d.created_by = (select auth.uid())))))$p$;
end $mig$;
