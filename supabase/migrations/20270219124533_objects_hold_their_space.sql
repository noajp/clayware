-- An Object says which Space it belongs to, itself.
--
-- The Space of an Object was read through its Domain
-- (domains.activity_space_id), and Elements, runs, Notes, files and code
-- changes took theirs from the Object. objects.activity_space_id holds it on
-- the Object (activity_space_id is the Space, as in every other table).
-- Nothing reads it yet: who sees and manages an Object is as it was.
--
-- 1. The column, with its index. Deleting the Space clears it, as it clears
--    domains.activity_space_id. Not "not null": a Domain may have no Space.
-- 2. objects_set_space. An Object in a Domain is in the Domain's Space,
--    whatever the writer sent: clients can write any column of objects. In
--    no Domain, the Object says its Space when it is made, and only someone
--    who owns both Spaces moves it. Runs after the guard on moving between
--    Domains and before the prefix is counted (triggers run in name order).
-- 3. domains_carry_objects_space. A Domain moved to another Space takes its
--    Objects along.
-- 4. The Objects there are get their Domain's Space (or, in no Domain, the
--    Space of a Domain they are linked to), and the migration fails if one
--    then differs from its Domain.
--
-- Guarded: preview branches replay this on an empty database.

do $mig$
declare
  v_count integer;
begin
  if to_regclass('public.objects') is null or to_regclass('public.domains') is null
     or to_regclass('public.activity_spaces') is null or to_regclass('public.object_domains') is null
     or to_regclass('public.activity_space_members') is null then
    raise notice 'objects_hold_their_space skipped: base schema not present'; return;
  end if;
  -- The loops write Objects and Elements all day: give up rather than queue
  -- every reader behind the lock. The next run of the deploy tries again.
  set local lock_timeout = '5s';

  -- 1.
  execute 'alter table public.objects add column if not exists activity_space_id uuid
    references public.activity_spaces(id) on delete set null';
  execute 'create index if not exists objects_activity_space_id_idx on public.objects (activity_space_id)';

  -- 2.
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
        return new;
      end if;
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
  execute 'revoke all on function alcon_internal.objects_set_space() from public';
  execute 'drop trigger if exists objects_set_space on public.objects';
  execute 'create trigger objects_set_space before insert or update of domain_id, activity_space_id on public.objects
    for each row execute function alcon_internal.objects_set_space()';

  -- 3.
  execute $sql$
    create or replace function alcon_internal.domains_carry_objects_space()
    returns trigger language plpgsql security definer set search_path = '' as $f$
    begin
      if new.activity_space_id is distinct from old.activity_space_id then
        update public.objects set activity_space_id = new.activity_space_id
         where domain_id = new.id and activity_space_id is distinct from new.activity_space_id;
      end if;
      return null;
    end
    $f$
  $sql$;
  execute 'revoke all on function alcon_internal.domains_carry_objects_space() from public';
  execute 'drop trigger if exists domains_carry_objects_space on public.domains';
  execute 'create trigger domains_carry_objects_space after update of activity_space_id on public.domains
    for each row execute function alcon_internal.domains_carry_objects_space()';

  -- 4.
  execute 'update public.objects o set activity_space_id = d.activity_space_id
    from public.domains d
   where d.id = o.domain_id and o.activity_space_id is distinct from d.activity_space_id';
  execute 'update public.objects o set activity_space_id = (
      select d.activity_space_id from public.object_domains od join public.domains d on d.id = od.domain_id
       where od.object_id = o.id and d.activity_space_id is not null
       order by od.is_primary desc limit 1)
   where o.domain_id is null and o.activity_space_id is null';
  execute 'select count(*) from public.objects o join public.domains d on d.id = o.domain_id
   where o.activity_space_id is distinct from d.activity_space_id' into v_count;
  if v_count > 0 then
    raise exception '% Objects are not in their Domain''s Space', v_count;
  end if;
end $mig$;
