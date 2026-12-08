-- A Portfolio has members, and they reach everything in it.
--
-- 1. strategy_members (a Portfolio's members; the data keeps the name
--    `strategies`): owner / admin / member / viewer, as an Object's. Whoever
--    creates a Portfolio is its owner; the creators of the Portfolios that
--    exist are made theirs.
-- 2. A membership reaches down: a Portfolio's members are on every Object in
--    it and in the Portfolios nested in it, with the same role, for as long
--    as the Object is there. Someone on an Object both directly and through
--    Portfolios holds the strongest of those roles. An Object's own members
--    stay as they are.
-- 3. Membership adds, never hides: the members of a Space still read and work
--    in all of it. A Portfolio's members are the people who edit and manage it
--    (member and up) and the guests from outside the Space; a member of its
--    Space is never made a viewer of it.
-- 4. Who manages a Portfolio (invites, changes roles, takes people off): its
--    owners and admins, those of a Portfolio it is in, the owners and admins
--    of its Vision, and the owners of its Space. Its owners and admins manage
--    its Objects too. Ownership is granted by an owner of it (or of a
--    Portfolio it is in), of its Vision or of its Space.
-- 5. Who edits a Portfolio: its creator, its members and up (through the
--    Portfolios it is in too), the owners and admins of its Vision, and the
--    owners of its Space. Who deletes it: its creator and who manages it.
-- 6. invite_member invites to a Portfolio ('strategy'); respond_to_invite
--    enrols with the invitation's role; set_strategy_member_role changes one.
-- 7. A Portfolio's guests are Workers of its Space, so its work can go to them.
-- 8. my_strategy_roles / my_inherited_object_roles: the viewer's roles through
--    Portfolios, for the UI to give the answer the policies give.
--
-- Guarded: preview branches replay this on an empty database.

do $mig$
begin
  if to_regclass('public.strategies') is null or to_regclass('public.strategy_children') is null
     or to_regclass('public.strategy_objects') is null or to_regclass('public.objects') is null
     or to_regclass('public.object_members') is null or to_regclass('public.visions') is null
     or to_regclass('public.vision_members') is null or to_regclass('public.activity_space_members') is null
     or to_regclass('public.membership_invitations') is null or to_regclass('public.notifications') is null
     or to_regclass('public.workers') is null or to_regclass('public.profiles') is null
     or to_regprocedure('public.is_activity_space_member(uuid)') is null
     or to_regprocedure('alcon_internal.is_activity_space_member_as(uuid, uuid)') is null
     or to_regprocedure('alcon_internal.my_space_ids()') is null
     or to_regprocedure('alcon_internal.object_in_space(uuid, uuid)') is null
     or to_regprocedure('alcon_internal.user_reaches_object_as(uuid, uuid)') is null
     or to_regprocedure('alcon_internal.user_can_see_invitation(uuid, uuid, uuid, uuid)') is null
     or to_regprocedure('alcon_internal.guard_last_scope_owner()') is null
     or to_regprocedure('alcon_internal.membership_keys_are_fixed()') is null
     or to_regprocedure('alcon_internal.settle_invitations_on_join()') is null
     or to_regprocedure('alcon_internal.ensure_member_worker()') is null then
    raise notice 'portfolio_members skipped: base schema not present'; return;
  end if;
  set local lock_timeout = '5s';

  -- 1.
  execute $q$
    create table if not exists public.strategy_members (
      strategy_id uuid not null references public.strategies(id) on delete cascade,
      user_id uuid not null references auth.users(id) on delete cascade,
      role text not null default 'member' check (role in ('owner', 'admin', 'member', 'viewer')),
      created_at timestamptz not null default now(),
      primary key (strategy_id, user_id)
    )
  $q$;
  execute 'create index if not exists strategy_members_user_idx on public.strategy_members (user_id)';
  execute 'alter table public.strategy_members enable row level security';
  execute 'grant select, delete on public.strategy_members to authenticated';
  execute 'grant all on public.strategy_members to service_role';

  execute 'alter table public.membership_invitations add column if not exists strategy_id uuid references public.strategies(id) on delete cascade';
  execute 'create index if not exists membership_invitations_strategy_idx on public.membership_invitations (strategy_id) where strategy_id is not null';
  execute 'alter table public.membership_invitations drop constraint if exists membership_invitations_one_scope';
  execute $q$alter table public.membership_invitations add constraint membership_invitations_one_scope
    check (num_nonnulls(activity_space_id, object_id, strategy_id) = 1)$q$;

  -- 2. Helpers.
  execute $sql$
    create or replace function alcon_internal.member_role_rank(p_role text)
    returns integer language sql immutable set search_path = '' as $f$
      select case p_role when 'owner' then 4 when 'admin' then 3 when 'member' then 2 when 'viewer' then 1 else 0 end
    $f$
  $sql$;

  -- A Portfolio and every Portfolio it is nested in.
  execute $sql$
    create or replace function alcon_internal.strategy_and_ancestors(p_strategy uuid)
    returns setof uuid language sql stable security definer set search_path = '' as $f$
      with recursive up(id) as (
        select p_strategy
        union
        select sc.parent_strategy_id from public.strategy_children sc join up on sc.child_strategy_id = up.id
      )
      select id from up
    $f$
  $sql$;

  -- The strongest role someone holds over a Portfolio, through it or a Portfolio it is in.
  execute $sql$
    create or replace function alcon_internal.strategy_role_as(p_strategy uuid, p_user uuid)
    returns text language sql stable security definer set search_path = '' as $f$
      select sm.role from public.strategy_members sm
       where p_user is not null and sm.user_id = p_user
         and sm.strategy_id in (select alcon_internal.strategy_and_ancestors(p_strategy))
       order by alcon_internal.member_role_rank(sm.role) desc
       limit 1
    $f$
  $sql$;

  -- The strongest role someone holds over an Object through the Portfolios it is in.
  execute $sql$
    create or replace function alcon_internal.object_role_via_strategies_as(p_object uuid, p_user uuid)
    returns text language sql stable security definer set search_path = '' as $f$
      with recursive up(id) as (
        select so.strategy_id from public.strategy_objects so
         where so.object_id = p_object
           and exists (select 1 from public.strategy_members mine where mine.user_id = p_user)
        union
        select sc.parent_strategy_id from public.strategy_children sc join up on sc.child_strategy_id = up.id
      )
      select sm.role from public.strategy_members sm
       where p_user is not null and sm.user_id = p_user and sm.strategy_id in (select id from up)
       order by alcon_internal.member_role_rank(sm.role) desc
       limit 1
    $f$
  $sql$;

  -- The Portfolios the viewer's memberships reach: theirs and every one nested below.
  execute $sql$
    create or replace function alcon_internal.my_reached_strategy_ids(p_with_viewers boolean)
    returns setof uuid language sql stable security definer set search_path = '' as $f$
      with recursive down(id) as (
        select sm.strategy_id from public.strategy_members sm
         where sm.user_id = auth.uid() and (p_with_viewers or sm.role <> 'viewer')
        union
        select sc.child_strategy_id from public.strategy_children sc join down on sc.parent_strategy_id = down.id
      )
      select id from down
    $f$
  $sql$;

  -- Whether someone works in a Portfolio without being a member of it: a member of its Space.
  execute $sql$
    create or replace function alcon_internal.user_reaches_strategy_as(p_strategy uuid, p_user uuid)
    returns boolean language sql stable security definer set search_path = '' as $f$
      select exists (select 1 from public.strategies s
                      where s.id = p_strategy and s.activity_space_id is not null
                        and alcon_internal.is_activity_space_member_as(s.activity_space_id, p_user))
    $f$
  $sql$;

  execute 'revoke all on function alcon_internal.member_role_rank(text) from public, anon';
  execute 'revoke all on function alcon_internal.strategy_and_ancestors(uuid) from public, anon';
  execute 'revoke all on function alcon_internal.strategy_role_as(uuid, uuid) from public, anon';
  execute 'revoke all on function alcon_internal.object_role_via_strategies_as(uuid, uuid) from public, anon';
  execute 'revoke all on function alcon_internal.my_reached_strategy_ids(boolean) from public, anon';
  execute 'revoke all on function alcon_internal.user_reaches_strategy_as(uuid, uuid) from public, anon, authenticated';
  execute 'grant execute on function alcon_internal.member_role_rank(text) to authenticated, service_role';
  execute 'grant execute on function alcon_internal.strategy_and_ancestors(uuid) to authenticated, service_role';
  execute 'grant execute on function alcon_internal.strategy_role_as(uuid, uuid) to authenticated, service_role';
  execute 'grant execute on function alcon_internal.object_role_via_strategies_as(uuid, uuid) to authenticated, service_role';
  execute 'grant execute on function alcon_internal.my_reached_strategy_ids(boolean) to authenticated, service_role';
  execute 'grant execute on function alcon_internal.user_reaches_strategy_as(uuid, uuid) to service_role';

  -- 2. An Object's membership, through the Portfolios it is in.
  execute $sql$
    create or replace function public.user_is_object_member(_object_id uuid)
    returns boolean language sql stable security definer set search_path = public as $f$
      select exists (select 1 from object_members
                      where object_id = _object_id and user_id = auth.uid() and role <> 'viewer')
          or alcon_internal.member_role_rank(alcon_internal.object_role_via_strategies_as(_object_id, auth.uid())) >= 2;
    $f$
  $sql$;
  execute $sql$
    create or replace function alcon_internal.user_is_object_member_as(p_object uuid, p_user uuid)
    returns boolean language sql stable security definer set search_path = public as $f$
      select exists (select 1 from public.object_members
                      where object_id = p_object and user_id = p_user and role <> 'viewer')
          or alcon_internal.member_role_rank(alcon_internal.object_role_via_strategies_as(p_object, p_user)) >= 2;
    $f$
  $sql$;
  execute $sql$
    create or replace function alcon_internal.user_is_on_object_as(p_object uuid, p_user uuid)
    returns boolean language sql stable security definer set search_path = public as $f$
      select exists (select 1 from public.object_members where object_id = p_object and user_id = p_user)
          or alcon_internal.object_role_via_strategies_as(p_object, p_user) is not null;
    $f$
  $sql$;
  execute $sql$
    create or replace function alcon_internal.visible_object_ids()
    returns setof uuid language sql stable security definer set search_path = public as $f$
      select om.object_id from public.object_members om where om.user_id = auth.uid() and om.role <> 'viewer'
      union
      select o.id from public.objects o where o.activity_space_id in (select alcon_internal.my_space_ids())
      union
      select so.object_id from public.strategy_objects so
       where so.strategy_id in (select alcon_internal.my_reached_strategy_ids(false));
    $f$
  $sql$;
  execute $sql$
    create or replace function alcon_internal.my_readable_object_ids()
    returns setof uuid language sql stable security definer set search_path = public as $f$
      select om.object_id from public.object_members om where om.user_id = auth.uid()
      union
      select o.id from public.objects o where o.activity_space_id in (select alcon_internal.my_space_ids())
      union
      select so.object_id from public.strategy_objects so
       where so.strategy_id in (select alcon_internal.my_reached_strategy_ids(true));
    $f$
  $sql$;

  -- 4. Who manages a Space, a Portfolio or an Object.
  execute $sql$
    create or replace function alcon_internal.user_manages_scope_as(p_user uuid, p_scope text, p_scope_id uuid)
    returns boolean language sql stable security definer set search_path = '' as $f$
      select p_user is not null and p_scope_id is not null and case p_scope
        when 'space' then exists (
          select 1 from public.activity_space_members m
           where m.activity_space_id = p_scope_id and m.user_id = p_user and m.role = 'owner')
        when 'strategy' then exists (
          select 1 from public.strategies s
           where s.id = p_scope_id
             and (alcon_internal.strategy_role_as(s.id, p_user) in ('owner', 'admin')
                  or exists (select 1 from public.vision_members vm
                              where vm.vision_id = s.vision_id and vm.user_id = p_user and vm.role in ('owner', 'admin'))
                  or exists (select 1 from public.activity_space_members m
                              where m.activity_space_id = s.activity_space_id and m.user_id = p_user and m.role = 'owner')))
        when 'object' then exists (
          select 1 from public.objects o
           where o.id = p_scope_id
             and (exists (select 1 from public.object_members om
                           where om.object_id = o.id and om.user_id = p_user and om.role in ('owner', 'admin'))
                  or alcon_internal.object_role_via_strategies_as(o.id, p_user) in ('owner', 'admin')
                  or exists (select 1 from public.activity_space_members m
                              where m.activity_space_id = o.activity_space_id and m.user_id = p_user and m.role = 'owner')))
        else false
      end
    $f$
  $sql$;

  -- Who may grant or take ownership of a Portfolio.
  execute $sql$
    create or replace function alcon_internal.user_owns_strategy_as(p_strategy uuid, p_user uuid)
    returns boolean language sql stable security definer set search_path = '' as $f$
      select p_user is not null and exists (
        select 1 from public.strategies s
         where s.id = p_strategy
           and (alcon_internal.strategy_role_as(s.id, p_user) = 'owner'
                or exists (select 1 from public.vision_members vm
                            where vm.vision_id = s.vision_id and vm.user_id = p_user and vm.role = 'owner')
                or exists (select 1 from public.activity_space_members m
                            where m.activity_space_id = s.activity_space_id and m.user_id = p_user and m.role = 'owner')))
    $f$
  $sql$;
  execute 'revoke all on function alcon_internal.user_owns_strategy_as(uuid, uuid) from public, anon, authenticated';
  execute 'grant execute on function alcon_internal.user_owns_strategy_as(uuid, uuid) to service_role';

  -- 5. Reading, working in and editing a Portfolio.
  execute $sql$
    create or replace function public.user_can_read_strategy(_strategy_id uuid)
    returns boolean language sql stable security definer set search_path = public as $f$
      select
        exists (select 1 from public.strategies s
                 where s.id = _strategy_id
                   and (s.created_by = auth.uid()
                        or (s.activity_space_id is not null
                            and public.is_activity_space_member(s.activity_space_id))))
        or alcon_internal.strategy_role_as(_strategy_id, auth.uid()) is not null
        or exists (select 1 from public.strategy_objects so
                    where so.strategy_id = _strategy_id
                      and public.user_can_read_object(so.object_id));
    $f$
  $sql$;
  execute $sql$
    create or replace function public.user_can_see_strategy(_strategy_id uuid)
    returns boolean language sql stable security definer set search_path = public as $f$
      select
        exists (select 1 from public.strategies s
                 where s.id = _strategy_id
                   and (s.created_by = auth.uid()
                        or (s.activity_space_id is not null
                            and public.is_activity_space_member(s.activity_space_id))))
        or alcon_internal.member_role_rank(alcon_internal.strategy_role_as(_strategy_id, auth.uid())) >= 2
        or exists (select 1 from public.strategy_objects so
                    where so.strategy_id = _strategy_id
                      and public.user_can_see_object(so.object_id));
    $f$
  $sql$;
  execute $sql$
    create or replace function alcon_internal.user_can_edit_strategy(_strategy_id uuid)
    returns boolean language sql stable security definer set search_path = public as $f$
      select (select auth.uid()) is not null and exists (
        select 1 from public.strategies s
        where s.id = _strategy_id
          and (s.created_by = (select auth.uid())
               or (s.activity_space_id is not null and public.is_activity_space_owner(s.activity_space_id))
               or alcon_internal.member_role_rank(alcon_internal.strategy_role_as(s.id, (select auth.uid()))) >= 2
               or exists (select 1 from public.vision_members vm
                           where vm.vision_id = s.vision_id and vm.user_id = (select auth.uid())
                             and vm.role in ('owner', 'admin')))
      );
    $f$
  $sql$;

  -- Where a Portfolio is, as it was before this statement changed it.
  execute $sql$
    create or replace function alcon_internal.strategy_space(p_strategy uuid)
    returns uuid language sql stable security definer set search_path = '' as $f$
      select s.activity_space_id from public.strategies s where s.id = p_strategy
    $f$
  $sql$;
  execute 'revoke all on function alcon_internal.strategy_space(uuid) from public, anon';
  execute 'grant execute on function alcon_internal.strategy_space(uuid) to authenticated, service_role';
  -- A guest who edits a Portfolio leaves it in its Space.
  execute 'drop policy if exists strategies_update on public.strategies';
  execute $p$create policy strategies_update on public.strategies for update
    using (alcon_internal.user_can_edit_strategy(id))
    with check (activity_space_id is null or public.is_activity_space_member(activity_space_id)
                or activity_space_id = alcon_internal.strategy_space(id))$p$;

  -- Deleting a Portfolio stays with its creator and the people who manage it.
  execute 'drop policy if exists strategies_delete on public.strategies';
  execute $p$create policy strategies_delete on public.strategies for delete
    using (created_by = (select auth.uid())
           or alcon_internal.user_manages_scope_as((select auth.uid()), 'strategy', id))$p$;

  -- strategy_members: anyone who reads the Portfolio reads who is on it.
  -- Rows come only from accepted invitations and the creator's enrolment;
  -- roles change through set_strategy_member_role.
  execute 'drop policy if exists strategy_members_select on public.strategy_members';
  execute $p$create policy strategy_members_select on public.strategy_members for select
    using (user_id = (select auth.uid()) or public.user_can_read_strategy(strategy_id))$p$;
  execute 'drop policy if exists strategy_members_delete on public.strategy_members';
  execute $p$create policy strategy_members_delete on public.strategy_members for delete
    using (user_id = (select auth.uid())
           or alcon_internal.user_manages_scope_as((select auth.uid()), 'strategy', strategy_id))$p$;

  -- The last owner stays one, unless someone who manages it takes them off.
  execute $sql$
    create or replace function alcon_internal.guard_last_scope_owner()
    returns trigger language plpgsql security definer set search_path = '' as $f$
    declare
      v_scope uuid := (to_jsonb(old) ->> tg_argv[0])::uuid;
      v_exists boolean;
      v_others integer;
    begin
      if old.role <> 'owner' or (tg_op = 'UPDATE' and new.role = 'owner') then
        return coalesce(new, old);
      end if;
      execute format('select exists (select 1 from public.%I where id = $1)', tg_argv[1]) into v_exists using v_scope;
      if not v_exists or not exists (select 1 from auth.users where id = old.user_id) then
        return coalesce(new, old);
      end if;
      execute format('select 1 from public.%I where id = $1 for update', tg_argv[1]) using v_scope;
      execute format('select count(*) from public.%I where %I = $1 and role = ''owner'' and user_id <> $2',
                     tg_table_name, tg_argv[0])
        into v_others using v_scope, old.user_id;
      if v_others > 0 then
        return coalesce(new, old);
      end if;
      if tg_op = 'DELETE' and auth.uid() is not null and old.user_id <> auth.uid() then
        if tg_table_name = 'object_members'
           and alcon_internal.user_manages_scope_as(auth.uid(), 'object', v_scope) then
          insert into public.object_members (object_id, user_id, role)
          values (v_scope, auth.uid(), 'owner')
          on conflict (object_id, user_id) do update set role = 'owner';
          return old;
        elsif tg_table_name = 'strategy_members'
           and alcon_internal.user_manages_scope_as(auth.uid(), 'strategy', v_scope) then
          insert into public.strategy_members (strategy_id, user_id, role)
          values (v_scope, auth.uid(), 'owner')
          on conflict (strategy_id, user_id) do update set role = 'owner';
          return old;
        end if;
      end if;
      raise exception '% must keep at least one owner', tg_argv[2] using errcode = '23514';
    end
    $f$
  $sql$;

  execute 'drop trigger if exists strategy_members_guard_last_owner on public.strategy_members';
  execute $q$create trigger strategy_members_guard_last_owner before delete or update on public.strategy_members
    for each row execute function alcon_internal.guard_last_scope_owner('strategy_id', 'strategies', 'A Portfolio')$q$;
  execute 'drop trigger if exists strategy_members_keys_fixed on public.strategy_members';
  execute $q$create trigger strategy_members_keys_fixed before update on public.strategy_members
    for each row execute function alcon_internal.membership_keys_are_fixed('strategy_id')$q$;
  execute 'drop trigger if exists strategy_members_settle_invitations on public.strategy_members';
  execute $q$create trigger strategy_members_settle_invitations after insert on public.strategy_members
    for each row execute function alcon_internal.settle_invitations_on_join('strategy_id')$q$;
  execute 'drop trigger if exists strategy_members_ensure_worker on public.strategy_members';
  execute $q$create trigger strategy_members_ensure_worker after insert on public.strategy_members
    for each row execute function alcon_internal.ensure_member_worker()$q$;

  -- 1. Whoever creates a Portfolio is its owner.
  execute $sql$
    create or replace function alcon_internal.enrol_strategy_creator()
    returns trigger language plpgsql security definer set search_path = '' as $f$
    begin
      if new.created_by is not null and exists (select 1 from auth.users where id = new.created_by) then
        insert into public.strategy_members (strategy_id, user_id, role)
        values (new.id, new.created_by, 'owner') on conflict do nothing;
      end if;
      return new;
    end
    $f$
  $sql$;
  execute 'drop trigger if exists strategies_enrol_creator on public.strategies';
  execute $q$create trigger strategies_enrol_creator after insert on public.strategies
    for each row execute function alcon_internal.enrol_strategy_creator()$q$;
  execute $q$
    insert into public.strategy_members (strategy_id, user_id, role)
    select s.id, s.created_by, 'owner' from public.strategies s
     where s.created_by is not null and exists (select 1 from auth.users u where u.id = s.created_by)
    on conflict do nothing
  $q$;

  -- 6. Invitations.
  execute $sql$
    create or replace function alcon_internal.user_can_see_invitation(
      p_space uuid, p_object uuid, p_strategy uuid, p_invitee uuid, p_inviter uuid)
    returns boolean language sql stable security definer set search_path = '' as $f$
      select auth.uid() is not null and (
        p_invitee = auth.uid()
        or p_inviter = auth.uid()
        or (p_space is not null and public.is_activity_space_member(p_space))
        or (p_object is not null and (public.user_is_object_member(p_object)
            or alcon_internal.user_manages_scope_as(auth.uid(), 'object', p_object)))
        or (p_strategy is not null and (public.user_can_see_strategy(p_strategy)
            or alcon_internal.user_manages_scope_as(auth.uid(), 'strategy', p_strategy))))
    $f$
  $sql$;
  execute 'revoke all on function alcon_internal.user_can_see_invitation(uuid, uuid, uuid, uuid, uuid) from public, anon';
  execute 'grant execute on function alcon_internal.user_can_see_invitation(uuid, uuid, uuid, uuid, uuid) to authenticated, service_role';
  execute 'drop policy if exists membership_invitations_select on public.membership_invitations';
  execute $p$create policy membership_invitations_select on public.membership_invitations for select
    using (alcon_internal.user_can_see_invitation(activity_space_id, object_id, strategy_id, invitee_id, invited_by))$p$;
  execute 'drop function if exists alcon_internal.user_can_see_invitation(uuid, uuid, uuid, uuid)';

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
        if p_scope is null or p_scope not in ('space', 'strategy', 'object') or p_scope_id is null or p_user is null then
          raise exception 'Choose a Space, Portfolio or Object and a person to invite' using errcode = '22023';
        end if;
        if v_role not in ('member', 'viewer') or (v_role = 'viewer' and p_scope = 'space') then
          raise exception 'Invite to a Portfolio or an Object as a member or a viewer, and to a Space as a member'
            using errcode = '22023';
        end if;
        if p_user = v_actor then
          raise exception 'You cannot invite yourself' using errcode = '22023';
        end if;
        if not alcon_internal.user_manages_scope_as(v_actor, p_scope, p_scope_id) then
          raise exception 'Only people who manage this % can invite to it',
            case p_scope when 'strategy' then 'Portfolio' else p_scope end using errcode = '42501';
        end if;
        if not exists (select 1 from auth.users where id = p_user) then
          raise exception 'That person has no account' using errcode = '22023';
        end if;

        if p_scope = 'space' then
          select s.name into v_scope_name from public.activity_spaces s where s.id = p_scope_id;
          select exists (select 1 from public.activity_space_members
                          where activity_space_id = p_scope_id and user_id = p_user) into v_is_member;
          v_label := 'Space';
        elsif p_scope = 'strategy' then
          select s.name into v_scope_name from public.strategies s where s.id = p_scope_id;
          select exists (select 1 from public.strategy_members
                          where strategy_id = p_scope_id and user_id = p_user) into v_is_member;
          v_label := 'Portfolio';
        else
          select o.name into v_scope_name from public.objects o where o.id = p_scope_id;
          select exists (select 1 from public.object_members
                          where object_id = p_scope_id and user_id = p_user) into v_is_member;
          v_label := 'Object';
        end if;
        if v_is_member then
          raise exception 'This person is already a member' using errcode = '23505';
        end if;
        -- A Space member already works in the Space's Portfolios and Objects; a
        -- viewer invitation would read as a restriction it is not.
        if v_role = 'viewer' and (case p_scope
              when 'strategy' then alcon_internal.user_reaches_strategy_as(p_scope_id, p_user)
              else alcon_internal.user_reaches_object_as(p_scope_id, p_user) end) then
          raise exception 'This person already works in this % as a member of its Space. Invite them as a member, or change their role in its member list.', v_label
            using errcode = '22023', hint = 'alcon:viewer_reaches_through_space';
        end if;
        if exists (select 1 from public.membership_invitations
                    where status = 'pending' and invitee_id = p_user
                      and coalesce(activity_space_id, object_id, strategy_id) = p_scope_id) then
          raise exception 'This person already has a pending invitation' using errcode = '23505';
        end if;
        if exists (select 1 from public.membership_invitations
                    where status = 'declined' and invitee_id = p_user
                      and coalesce(activity_space_id, object_id, strategy_id) = p_scope_id
                      and responded_at > now() - interval '7 days') then
          raise exception 'This person declined an invitation here in the last 7 days' using errcode = '22023';
        end if;

        select nullif(btrim(p.display_name), '') into v_inviter_name from public.profiles p where p.id = v_actor;

        insert into public.membership_invitations
          (activity_space_id, object_id, strategy_id, invitee_id, invited_by, role, scope_name, inviter_name)
        values (
          case when p_scope = 'space' then p_scope_id end,
          case when p_scope = 'object' then p_scope_id end,
          case when p_scope = 'strategy' then p_scope_id end,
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
                        when v.strategy_id is not null then 'strategy' else 'object' end;
        v_scope_id := coalesce(v.activity_space_id, v.strategy_id, v.object_id);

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
          elsif v_scope = 'strategy' then
            -- Who came to work in its Space meanwhile is not made a viewer.
            insert into public.strategy_members (strategy_id, user_id, role)
            values (v.strategy_id, v.invitee_id,
                    case when v.role = 'viewer' and not alcon_internal.user_reaches_strategy_as(v.strategy_id, v.invitee_id)
                         then 'viewer' else 'member' end)
            on conflict do nothing;
          else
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

  execute $sql$
    create or replace function public.cancel_invite(p_invitation uuid)
    returns void language plpgsql security definer set search_path = '' as $f$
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
        v_scope := case when v.activity_space_id is not null then 'space'
                        when v.strategy_id is not null then 'strategy' else 'object' end;
        if not (v.invited_by = auth.uid()
                or alcon_internal.user_manages_scope_as(auth.uid(), v_scope,
                     coalesce(v.activity_space_id, v.strategy_id, v.object_id))) then
          raise exception 'Only the inviter or people who manage this % can cancel it',
            case v_scope when 'strategy' then 'Portfolio' else v_scope end using errcode = '42501';
        end if;
        if v.status <> 'pending' then
          return;
        end if;
        update public.membership_invitations set status = 'canceled', responded_at = now() where id = v.id;
        delete from public.notifications where invitation_id = v.id;
      end
    $f$
  $sql$;

  execute $sql$
    create or replace function public.set_strategy_member_role(p_strategy uuid, p_user uuid, p_role text)
    returns text language plpgsql security definer set search_path = '' as $f$
      declare
        v_actor uuid := auth.uid();
        v_current text;
      begin
        if v_actor is null then
          raise exception 'Sign in to change roles' using errcode = '42501';
        end if;
        if p_strategy is null or p_user is null or p_role is null
           or p_role not in ('owner', 'admin', 'member', 'viewer') then
          raise exception 'Choose a person and a role: owner, admin, member or viewer' using errcode = '22023';
        end if;
        if not alcon_internal.user_manages_scope_as(v_actor, 'strategy', p_strategy) then
          raise exception 'Only people who manage this Portfolio can change roles' using errcode = '42501';
        end if;
        select sm.role into v_current from public.strategy_members sm
         where sm.strategy_id = p_strategy and sm.user_id = p_user
         for update;
        if not found then
          raise exception 'This person is not a member of this Portfolio' using errcode = 'P0002';
        end if;
        if v_current = p_role then
          return v_current;
        end if;
        if (p_role = 'owner' or v_current = 'owner')
           and not alcon_internal.user_owns_strategy_as(p_strategy, v_actor) then
          raise exception 'Only an owner of this Portfolio can grant or change ownership' using errcode = '42501';
        end if;
        if p_role = 'viewer' and alcon_internal.user_reaches_strategy_as(p_strategy, p_user) then
          raise exception 'This person works in this Portfolio as a member of its Space'
            using errcode = '22023', hint = 'alcon:viewer_reaches_through_space';
        end if;
        -- strategy_members_guard_last_owner refuses to demote the last owner.
        update public.strategy_members set role = p_role
         where strategy_id = p_strategy and user_id = p_user;
        return p_role;
      end
    $f$
  $sql$;
  execute 'revoke all on function public.set_strategy_member_role(uuid, uuid, text) from public, anon';
  execute 'grant execute on function public.set_strategy_member_role(uuid, uuid, text) to authenticated, service_role';

  -- 7. A Portfolio's guests are Workers of its Space.
  execute $sql$
    create or replace function alcon_internal.worker_in_space(p_worker uuid, p_space uuid)
    returns boolean language sql stable security definer set search_path = public as $f$
      select exists (
        select 1 from public.workers w
        where w.id = p_worker and p_space is not null and (
          (w.object_id is not null and alcon_internal.object_in_space(w.object_id, p_space))
          or (w.object_id is null and w.user_id is not null and (
             exists (select 1 from public.activity_space_members m
                      where m.activity_space_id = p_space and m.user_id = w.user_id)
             or exists (select 1 from public.object_members om
                         where om.user_id = w.user_id and alcon_internal.object_in_space(om.object_id, p_space))
             or exists (select 1 from public.strategy_members sm join public.strategies s on s.id = sm.strategy_id
                         where sm.user_id = w.user_id and s.activity_space_id = p_space)))
          or (w.user_id is null and w.object_id is null and w.activity_space_id = p_space)));
    $f$
  $sql$;
  execute $sql$
    create or replace function alcon_internal.user_can_list_worker(p_worker uuid)
    returns boolean language sql stable security definer set search_path = public as $f$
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
                           where om.user_id = w.user_id and public.user_can_read_object(om.object_id))
               or exists (select 1 from public.strategy_members sm
                           where sm.user_id = w.user_id and public.user_can_read_strategy(sm.strategy_id))))
          or (w.user_id is null and w.object_id is null and w.activity_space_id is not null
              and public.is_activity_space_member(w.activity_space_id))));
    $f$
  $sql$;

  -- 8. The viewer's roles through Portfolios, for the UI.
  execute $sql$
    create or replace function public.my_strategy_roles()
    returns table (strategy_id uuid, role text) language sql stable security definer set search_path = '' as $f$
      with recursive down(id, role) as (
        select sm.strategy_id, sm.role from public.strategy_members sm where sm.user_id = auth.uid()
        union
        select sc.child_strategy_id, down.role from public.strategy_children sc join down on sc.parent_strategy_id = down.id
      )
      select distinct on (id) id, role from down
       order by id, alcon_internal.member_role_rank(role) desc
    $f$
  $sql$;
  execute $sql$
    create or replace function public.my_inherited_object_roles()
    returns table (object_id uuid, role text) language sql stable security definer set search_path = '' as $f$
      with recursive down(id, role) as (
        select sm.strategy_id, sm.role from public.strategy_members sm where sm.user_id = auth.uid()
        union
        select sc.child_strategy_id, down.role from public.strategy_children sc join down on sc.parent_strategy_id = down.id
      )
      select distinct on (so.object_id) so.object_id, down.role
        from down join public.strategy_objects so on so.strategy_id = down.id
       order by so.object_id, alcon_internal.member_role_rank(down.role) desc
    $f$
  $sql$;
  execute 'revoke all on function public.my_strategy_roles() from public, anon';
  execute 'revoke all on function public.my_inherited_object_roles() from public, anon';
  execute 'grant execute on function public.my_strategy_roles() to authenticated, service_role';
  execute 'grant execute on function public.my_inherited_object_roles() to authenticated, service_role';

  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables
                      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'strategy_members') then
    execute 'alter publication supabase_realtime add table public.strategy_members';
  end if;
end
$mig$;
