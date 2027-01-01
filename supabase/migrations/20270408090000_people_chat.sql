-- Chat between people: one conversation per pair in a Space, and groups.
--
--   chat_threads   a conversation in one Space: `direct` (two people, one
--                  per pair, held by direct_key) or `group` (a name)
--   chat_members   who is in it, their role (admin | member, groups only)
--                  and how far they have read
--   chat_messages  what was said; an edit stamps edited_at, a deleted one
--                  keeps its row and loses its words
--
-- Who may read: a person in the thread who is still a member of its Space,
-- and never an AI acting for them (is_delegated_request). Every check runs in
-- a security definer function, so no policy reads the table it guards.
-- Rows other than messages are written only by the functions below, which
-- take the caller from auth.uid() and never from an argument.
--
-- Changes reach people as the ping `ch` (ids are threads) on the channel
-- they already hold (20270312090000_realtime_user_pings.sql).
--
-- Guarded: preview branches replay this on an empty database.

do $mig$
begin
  if to_regclass('auth.users') is null
     or to_regclass('public.activity_spaces') is null
     or to_regclass('public.activity_space_members') is null
     or to_regclass('public.workers') is null
     or to_regprocedure('alcon_internal.is_activity_space_member_as(uuid,uuid)') is null
     or to_regprocedure('public.is_delegated_request()') is null then
    raise notice 'people chat skipped: the Space tables are not present';
    return;
  end if;

  execute $ddl$
    create table if not exists public.chat_threads (
      id uuid primary key default gen_random_uuid(),
      activity_space_id uuid not null references public.activity_spaces(id) on delete cascade,
      kind text not null check (kind in ('direct', 'group')),
      name text check (name is null or char_length(btrim(name)) between 1 and 80),
      direct_key text,
      created_by uuid references auth.users(id) on delete set null,
      created_at timestamptz not null default now(),
      check ((kind = 'direct') = (direct_key is not null)),
      check ((kind = 'group') = (name is not null)),
      unique (activity_space_id, direct_key)
    )
  $ddl$;
  execute $ddl$
    create table if not exists public.chat_members (
      thread_id uuid not null references public.chat_threads(id) on delete cascade,
      user_id uuid not null references auth.users(id) on delete cascade,
      role text not null default 'member' check (role in ('admin', 'member')),
      joined_at timestamptz not null default now(),
      last_read_at timestamptz not null default now(),
      primary key (thread_id, user_id)
    )
  $ddl$;
  execute $ddl$
    create table if not exists public.chat_messages (
      id uuid primary key default gen_random_uuid(),
      thread_id uuid not null references public.chat_threads(id) on delete cascade,
      sender_id uuid default auth.uid() references auth.users(id) on delete set null,
      body text not null check (char_length(body) <= 8000),
      created_at timestamptz not null default clock_timestamp(),
      edited_at timestamptz,
      deleted_at timestamptz,
      check (deleted_at is not null or char_length(btrim(body)) > 0)
    )
  $ddl$;
  execute 'create index if not exists chat_members_user on public.chat_members (user_id)';
  execute 'create index if not exists chat_messages_thread on public.chat_messages (thread_id, created_at desc)';
  execute 'create index if not exists chat_messages_sender on public.chat_messages (sender_id)';
  execute 'create index if not exists chat_threads_created_by on public.chat_threads (created_by)';

  execute 'alter table public.chat_threads enable row level security';
  execute 'alter table public.chat_members enable row level security';
  execute 'alter table public.chat_messages enable row level security';
  execute 'revoke all on public.chat_threads, public.chat_members, public.chat_messages from public, anon, authenticated';
  execute 'grant select on public.chat_threads, public.chat_members, public.chat_messages to authenticated';
  execute 'grant insert (id, thread_id, body), update (body) on public.chat_messages to authenticated';

  -- ---------- who ----------
  execute $f$
    create or replace function alcon_internal.in_chat(p_thread uuid)
    returns boolean language sql stable security definer set search_path = '' as $b$
      select not public.is_delegated_request() and exists (
        select 1 from public.chat_members m join public.chat_threads t on t.id = m.thread_id
         where m.thread_id = p_thread and m.user_id = auth.uid()
           and alcon_internal.is_activity_space_member_as(t.activity_space_id, auth.uid()))
    $b$
  $f$;
  -- A group whose admins have all left its Space is run by whoever is left.
  execute $f$
    create or replace function alcon_internal.runs_chat(p_thread uuid)
    returns boolean language sql stable security definer set search_path = '' as $b$
      select alcon_internal.in_chat(p_thread) and exists (
        select 1 from public.chat_threads t where t.id = p_thread and t.kind = 'group' and (
          exists (select 1 from public.chat_members m
                   where m.thread_id = t.id and m.user_id = auth.uid() and m.role = 'admin')
          or not exists (select 1 from public.chat_members m
                          where m.thread_id = t.id and m.role = 'admin'
                            and alcon_internal.is_activity_space_member_as(t.activity_space_id, m.user_id))))
    $b$
  $f$;
  execute 'revoke all on function alcon_internal.in_chat(uuid) from public, anon';
  execute 'revoke all on function alcon_internal.runs_chat(uuid) from public, anon, authenticated';
  execute 'grant execute on function alcon_internal.in_chat(uuid) to authenticated';

  execute 'drop policy if exists chat_threads_read on public.chat_threads';
  execute 'create policy chat_threads_read on public.chat_threads for select to authenticated using (alcon_internal.in_chat(id))';
  execute 'drop policy if exists chat_members_read on public.chat_members';
  execute 'create policy chat_members_read on public.chat_members for select to authenticated using (alcon_internal.in_chat(thread_id))';
  execute 'drop policy if exists chat_messages_read on public.chat_messages';
  execute 'create policy chat_messages_read on public.chat_messages for select to authenticated using (alcon_internal.in_chat(thread_id))';
  execute 'drop policy if exists chat_messages_send on public.chat_messages';
  execute $p$
    create policy chat_messages_send on public.chat_messages for insert to authenticated
      with check (sender_id = (select auth.uid()) and deleted_at is null and alcon_internal.in_chat(thread_id))
  $p$;
  execute 'drop policy if exists chat_messages_edit on public.chat_messages';
  execute $p$
    create policy chat_messages_edit on public.chat_messages for update to authenticated
      using (sender_id = (select auth.uid()) and deleted_at is null and alcon_internal.in_chat(thread_id))
      with check (sender_id = (select auth.uid()) and deleted_at is null and alcon_internal.in_chat(thread_id))
  $p$;

  -- ---------- pings ----------
  -- To everyone in these threads still in the Space, and to p_also (who was
  -- just taken out and has to hear it). Never fails the write.
  execute $f$
    create or replace function alcon_internal.ping_chat(p_threads uuid[], p_also uuid[] default '{}')
    returns void language plpgsql volatile security definer set search_path = '' as $b$
    declare
      v_ids uuid[];
      v_users uuid[];
    begin
      if to_regprocedure('alcon_internal.rt_send(text,text,uuid[],uuid[])') is null then return; end if;
      select array_agg(x.thread_id), array_agg(x.user_id) into v_ids, v_users from (
        select m.thread_id, m.user_id
          from public.chat_members m join public.chat_threads t on t.id = m.thread_id
         where m.thread_id = any(p_threads)
           and alcon_internal.is_activity_space_member_as(t.activity_space_id, m.user_id)
        union
        select i, u from unnest(p_threads) i cross join unnest(p_also) u) x;
      perform alcon_internal.rt_send('ch', 'U', v_ids, v_users);
    end
    $b$
  $f$;
  execute 'revoke all on function alcon_internal.ping_chat(uuid[], uuid[]) from public, anon, authenticated';

  execute $f$
    create or replace function alcon_internal.chat_messages_changed()
    returns trigger language plpgsql security definer set search_path = '' as $b$
    begin
      perform alcon_internal.ping_chat(array(select distinct thread_id from new_rows));
      return null;
    end
    $b$
  $f$;
  execute $f$
    create or replace function alcon_internal.chat_message_edited()
    returns trigger language plpgsql set search_path = '' as $b$
    begin
      if new.body is distinct from old.body and new.deleted_at is null then new.edited_at := now(); end if;
      return new;
    end
    $b$
  $f$;
  execute 'revoke all on function alcon_internal.chat_messages_changed() from public, anon, authenticated';
  execute 'revoke all on function alcon_internal.chat_message_edited() from public, anon, authenticated';
  execute 'drop trigger if exists chat_messages_sent on public.chat_messages';
  execute 'create trigger chat_messages_sent after insert on public.chat_messages referencing new table as new_rows for each statement execute function alcon_internal.chat_messages_changed()';
  execute 'drop trigger if exists chat_messages_rewritten on public.chat_messages';
  execute 'create trigger chat_messages_rewritten after update on public.chat_messages referencing new table as new_rows for each statement execute function alcon_internal.chat_messages_changed()';
  execute 'drop trigger if exists chat_message_edited on public.chat_messages';
  execute 'create trigger chat_message_edited before update on public.chat_messages for each row execute function alcon_internal.chat_message_edited()';

  -- ---------- what the app reads ----------
  -- The people of a Space one may talk to, by the name their Worker carries.
  execute $f$
    create or replace function public.list_chat_people(p_space uuid)
    returns table(user_id uuid, name text, avatar_url text)
    language sql stable security definer set search_path = '' as $b$
      select m.user_id, w.name, w.avatar_url
        from public.activity_space_members m
        left join lateral (select w.name, w.avatar_url from public.workers w
                            where w.user_id = m.user_id order by w.created_at limit 1) w on true
       where m.activity_space_id = p_space
         and not public.is_delegated_request()
         and alcon_internal.is_activity_space_member_as(p_space, auth.uid())
       order by w.name nulls last, m.user_id
    $b$
  $f$;
  -- One's threads in a Space: who is in each, the last message, how many unread.
  execute $f$
    create or replace function public.list_chat_threads(p_space uuid)
    returns table(id uuid, kind text, name text, created_at timestamptz, members jsonb,
                  last_body text, last_sender uuid, last_at timestamptz, last_deleted boolean, unread integer)
    language sql stable security definer set search_path = '' as $b$
      select t.id, t.kind, t.name, t.created_at, mm.members,
             l.body, l.sender_id, l.created_at, l.deleted_at is not null,
             (select count(*)::integer from (
                select 1 from public.chat_messages u
                 where u.thread_id = t.id and u.created_at > me.last_read_at
                   and u.sender_id is distinct from me.user_id and u.deleted_at is null
                 limit 100) n)
        from public.chat_members me
        join public.chat_threads t on t.id = me.thread_id
        cross join lateral (
          select jsonb_agg(jsonb_build_object('user_id', m.user_id, 'role', m.role, 'name', w.name, 'avatar_url', w.avatar_url)
                           order by m.joined_at, m.user_id) as members
            from public.chat_members m
            left join lateral (select w.name, w.avatar_url from public.workers w
                                where w.user_id = m.user_id order by w.created_at limit 1) w on true
           where m.thread_id = t.id) mm
        left join lateral (select x.body, x.sender_id, x.created_at, x.deleted_at from public.chat_messages x
                            where x.thread_id = t.id order by x.created_at desc limit 1) l on true
       where me.user_id = auth.uid() and t.activity_space_id = p_space
         and not public.is_delegated_request()
         and alcon_internal.is_activity_space_member_as(p_space, auth.uid())
       order by coalesce(l.created_at, t.created_at) desc
    $b$
  $f$;

  -- ---------- what the app does ----------
  -- The people among p_users who are in the Space and have an account.
  execute $f$
    create or replace function alcon_internal.chat_people_in(p_space uuid, p_users uuid[])
    returns uuid[] language sql stable security definer set search_path = '' as $b$
      select coalesce(array_agg(distinct u), '{}') from unnest(p_users) u
       where u is not null and alcon_internal.is_activity_space_member_as(p_space, u)
    $b$
  $f$;
  execute 'revoke all on function alcon_internal.chat_people_in(uuid, uuid[]) from public, anon, authenticated';

  -- The one conversation with that person, made on its first open.
  execute $f$
    create or replace function public.open_direct_chat(p_space uuid, p_user uuid)
    returns uuid language plpgsql security definer set search_path = '' as $b$
    declare
      v_me uuid := auth.uid();
      v_key text;
      v_id uuid;
    begin
      if v_me is null or public.is_delegated_request() or p_user is null or p_user = v_me
         or cardinality(alcon_internal.chat_people_in(p_space, array[v_me, p_user])) <> 2 then
        raise exception 'Both people must be members of this Space' using errcode = '42501';
      end if;
      v_key := least(v_me, p_user)::text || ':' || greatest(v_me, p_user)::text;
      insert into public.chat_threads (activity_space_id, kind, direct_key, created_by)
        values (p_space, 'direct', v_key, v_me)
        on conflict (activity_space_id, direct_key) do nothing returning chat_threads.id into v_id;
      if v_id is null then
        select t.id into v_id from public.chat_threads t where t.activity_space_id = p_space and t.direct_key = v_key;
      end if;
      insert into public.chat_members (thread_id, user_id) values (v_id, v_me), (v_id, p_user) on conflict do nothing;
      return v_id;
    end
    $b$
  $f$;
  execute $f$
    create or replace function public.create_group_chat(p_space uuid, p_name text, p_users uuid[])
    returns uuid language plpgsql security definer set search_path = '' as $b$
    declare
      v_me uuid := auth.uid();
      v_others uuid[];
      v_id uuid;
    begin
      if v_me is null or public.is_delegated_request()
         or not alcon_internal.is_activity_space_member_as(p_space, v_me) then
        raise exception 'Only a member of this Space can make a group' using errcode = '42501';
      end if;
      v_others := array_remove(alcon_internal.chat_people_in(p_space, p_users), v_me);
      if cardinality(v_others) = 0 then
        raise exception 'A group needs someone else from this Space' using errcode = '22023';
      end if;
      insert into public.chat_threads (activity_space_id, kind, name, created_by)
        values (p_space, 'group', btrim(p_name), v_me) returning chat_threads.id into v_id;
      insert into public.chat_members (thread_id, user_id, role) values (v_id, v_me, 'admin');
      insert into public.chat_members (thread_id, user_id) select v_id, u from unnest(v_others) u;
      perform alcon_internal.ping_chat(array[v_id]);
      return v_id;
    end
    $b$
  $f$;
  execute $f$
    create or replace function public.rename_group_chat(p_thread uuid, p_name text)
    returns void language plpgsql security definer set search_path = '' as $b$
    begin
      if not alcon_internal.runs_chat(p_thread) then
        raise exception 'Only an admin of this group can rename it' using errcode = '42501';
      end if;
      update public.chat_threads set name = btrim(p_name) where id = p_thread;
      perform alcon_internal.ping_chat(array[p_thread]);
    end
    $b$
  $f$;
  execute $f$
    create or replace function public.add_group_chat_members(p_thread uuid, p_users uuid[])
    returns void language plpgsql security definer set search_path = '' as $b$
    declare
      v_space uuid;
    begin
      if not alcon_internal.runs_chat(p_thread) then
        raise exception 'Only an admin of this group can add people' using errcode = '42501';
      end if;
      select activity_space_id into v_space from public.chat_threads where id = p_thread;
      insert into public.chat_members (thread_id, user_id)
        select p_thread, u from unnest(alcon_internal.chat_people_in(v_space, p_users)) u
        on conflict do nothing;
      perform alcon_internal.ping_chat(array[p_thread]);
    end
    $b$
  $f$;
  -- An admin takes someone out, or a person leaves. The last admin out hands
  -- the group to whoever joined first; the last person out ends it.
  execute $f$
    create or replace function public.remove_group_chat_member(p_thread uuid, p_user uuid)
    returns void language plpgsql security definer set search_path = '' as $b$
    begin
      -- One change of a group's people at a time, so two admins leaving
      -- together cannot each count on the other.
      perform 1 from public.chat_threads where id = p_thread and kind = 'group' for update;
      if not found or not alcon_internal.in_chat(p_thread)
         or not (p_user = auth.uid() or alcon_internal.runs_chat(p_thread)) then
        raise exception 'Only an admin of this group can remove people' using errcode = '42501';
      end if;
      delete from public.chat_members where thread_id = p_thread and user_id = p_user;
      if not exists (select 1 from public.chat_members where thread_id = p_thread) then
        delete from public.chat_threads where id = p_thread;
        return;
      end if;
      if not exists (select 1 from public.chat_members where thread_id = p_thread and role = 'admin') then
        update public.chat_members set role = 'admin'
         where thread_id = p_thread and user_id = (
           select m.user_id from public.chat_members m where m.thread_id = p_thread
            order by m.joined_at, m.user_id limit 1);
      end if;
      perform alcon_internal.ping_chat(array[p_thread], array[p_user]);
    end
    $b$
  $f$;
  execute $f$
    create or replace function public.delete_chat_message(p_message uuid)
    returns void language plpgsql security definer set search_path = '' as $b$
    begin
      update public.chat_messages set body = '', deleted_at = now()
       where id = p_message and sender_id = auth.uid() and deleted_at is null
         and alcon_internal.in_chat(thread_id);
      if not found then
        raise exception 'Only the person who sent a message can delete it' using errcode = '42501';
      end if;
    end
    $b$
  $f$;
  -- Read up to the message that was on screen, never past it.
  execute $f$
    create or replace function public.mark_chat_read(p_thread uuid, p_until timestamptz)
    returns void language plpgsql security definer set search_path = '' as $b$
    begin
      if not alcon_internal.in_chat(p_thread) then return; end if;
      update public.chat_members set last_read_at = least(p_until, clock_timestamp())
       where thread_id = p_thread and user_id = auth.uid() and last_read_at < least(p_until, clock_timestamp());
    end
    $b$
  $f$;

  execute 'revoke all on function public.list_chat_people(uuid), public.list_chat_threads(uuid), public.open_direct_chat(uuid, uuid), public.create_group_chat(uuid, text, uuid[]), public.rename_group_chat(uuid, text), public.add_group_chat_members(uuid, uuid[]), public.remove_group_chat_member(uuid, uuid), public.delete_chat_message(uuid), public.mark_chat_read(uuid, timestamptz) from public, anon';
  execute 'grant execute on function public.list_chat_people(uuid), public.list_chat_threads(uuid), public.open_direct_chat(uuid, uuid), public.create_group_chat(uuid, text, uuid[]), public.rename_group_chat(uuid, text), public.add_group_chat_members(uuid, uuid[]), public.remove_group_chat_member(uuid, uuid), public.delete_chat_message(uuid), public.mark_chat_read(uuid, timestamptz) to authenticated';
end
$mig$;
