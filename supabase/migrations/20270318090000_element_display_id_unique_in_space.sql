-- An Element's display id (ELE_<prefix>-NNN) is unique within its Space.
--
-- Two ways let one Space hold the same id twice:
--
-- 1. Two Objects of one Space with the same prefix. set_object_display_id
--    checked only a prefix it generated itself; a prefix given with the row
--    (the web suggests one, createObject takes one from the AI) or set later
--    by updateObject, and an Object moved from another Space, went in as
--    given. Each Object then numbered its Elements from 001.
-- 2. Numbers counted per Object. An Element moved to another Object keeps its
--    id, and a deleted one leaves the list, so the next Element of the first
--    Object could take a number still quoted elsewhere. Two inserts at once
--    could also read the same maximum.
--
-- Now:
-- - An Object's prefix is checked against the other Objects of its Space
--   whenever it is set: on insert, when it changes and when the Object moves
--   Space. A given prefix that is taken gets the next free suffix (HIRE ->
--   HIRE2), as a generated one does; a rename to a taken prefix is refused,
--   as rename_object_prefix already does.
-- - An Element's number is the next after every number already used with its
--   prefix in its Space: by live Elements of any Object, and by deleted ones
--   (so a restored Element gets its own number back). A number given with the
--   row (restore_element) that another live Element of the Space already
--   shows is replaced.
-- - Both take a transaction lock per Space (and prefix), so two inserts at
--   once cannot read the same state, and both read as the definer: a writer
--   who cannot see every Object or Element of the Space still gets a free id.
--
-- The duplicates already written stay as they are here.
--
-- Guarded: preview branches replay this folder on an EMPTY database.
do $migration$
begin
  if to_regclass('public.objects') is null or to_regclass('public.elements') is null
     or to_regclass('public.element_deletions') is null
     or to_regnamespace('alcon_internal') is null
     or to_regprocedure('public.generate_prefix(text)') is null then
    raise notice 'element display id uniqueness skipped: base schema not present';
    return;
  end if;
  set local lock_timeout = '5s';

  -- The number a display id carries under a prefix (ELE_MED-012 or the legacy
  -- el_MED-012 -> 12 for MED), or null when it is not one of that prefix's.
  execute $sql$
    create or replace function alcon_internal.element_display_number(p_display_id text, p_prefix text)
    returns integer
    language sql
    immutable
    set search_path = pg_catalog
    as $fn$
      select case when s ~ '^[0-9]{1,9}$' then s::integer end
      from (
        select case when upper(left(q, length(p_prefix) + 1)) = upper(p_prefix) || '-'
                    then substr(q, length(p_prefix) + 2) end as s
        from (select regexp_replace(p_display_id, '^(ELE|el)_', '') as q) a
      ) b
    $fn$
  $sql$;
  execute 'revoke all on function alcon_internal.element_display_number(text, text) from public, anon';

  execute $sql$
    create or replace function public.set_object_display_id()
    returns trigger
    language plpgsql
    security definer
    set search_path to 'public', 'pg_temp'
    as $fn$
    declare
      v_space uuid := new.activity_space_id;
      v_generated boolean := new.prefix is null or btrim(new.prefix) = '';
      v_renamed boolean := false;
      taken text[];
      base text;
      candidate text;
      n int;
    begin
      if tg_op = 'UPDATE' and not v_generated
         and new.prefix is not distinct from old.prefix
         and new.activity_space_id is not distinct from old.activity_space_id then
        -- Only the name changed: the prefix stays as it is.
        new.display_id := 'OBJ_' || new.prefix;
        return new;
      end if;

      if tg_op = 'UPDATE' and not v_generated
         and new.activity_space_id is not distinct from old.activity_space_id then
        v_renamed := true;
      end if;

      if v_space is not null then
        perform pg_advisory_xact_lock(hashtext('object_prefix'), hashtext(v_space::text));
      end if;

      select array_agg(upper(o.prefix)) into taken
      from public.objects o
      where o.id is distinct from new.id
        and o.prefix is not null
        and o.prefix <> ''
        and o.activity_space_id is not distinct from v_space;

      if v_generated then
        base := upper(public.generate_prefix(new.name));
      else
        base := upper(btrim(new.prefix));
      end if;

      candidate := base;
      if taken is not null and candidate = any(taken) then
        if v_renamed then
          raise exception 'Prefix "%" is already used by another Object in this Space', base
            using errcode = '23505';
        end if;
        n := 2;
        loop
          candidate := base || n::text;
          exit when not (candidate = any(taken));
          n := n + 1;
        end loop;
      end if;

      new.prefix := candidate;
      new.display_id := 'OBJ_' || new.prefix;
      return new;
    end;
    $fn$
  $sql$;

  execute 'drop trigger if exists trg_object_display_id on public.objects';
  execute 'create trigger trg_object_display_id before insert or update of name, prefix, activity_space_id on public.objects for each row execute function public.set_object_display_id()';

  execute $sql$
    create or replace function public.set_element_display_id()
    returns trigger
    language plpgsql
    security definer
    set search_path to 'public', 'pg_temp'
    as $fn$
    declare
      v_prefix text;
      v_space uuid;
      v_used int;
    begin
      if new.object_id is not null then
        select nullif(o.prefix, ''), o.activity_space_id into v_prefix, v_space
        from public.objects o where o.id = new.object_id;
      end if;
      v_prefix := coalesce(v_prefix, 'GEN');

      perform pg_advisory_xact_lock(hashtext('element_display_id'),
                                    hashtext(coalesce(v_space::text, '') || ':' || upper(v_prefix)));

      -- A number given with the row keeps it unless a live Element of the
      -- Space already shows it.
      if new.seq_number is not null and exists (
        select 1
        from public.elements e
        left join public.objects o on o.id = e.object_id
        where e.id is distinct from new.id
          and o.activity_space_id is not distinct from v_space
          and alcon_internal.element_display_number(e.display_id, v_prefix) = new.seq_number
      ) then
        new.seq_number := null;
      end if;

      if new.seq_number is null then
        select coalesce(max(t.n), 0) into v_used
        from (
          select alcon_internal.element_display_number(e.display_id, v_prefix) as n
          from public.elements e
          left join public.objects o on o.id = e.object_id
          where e.id is distinct from new.id
            and o.activity_space_id is not distinct from v_space
          union all
          select alcon_internal.element_display_number(d.display_id, v_prefix)
          from public.element_deletions d
          left join public.objects o on o.id = d.object_id
          where d.element_id is distinct from new.id
            and o.activity_space_id is not distinct from v_space
        ) t;

        new.seq_number := v_used + 1;
      end if;

      new.display_id := 'ELE_' || v_prefix || '-' || lpad(new.seq_number::text, 3, '0');
      return new;
    end;
    $fn$
  $sql$;
end
$migration$;
