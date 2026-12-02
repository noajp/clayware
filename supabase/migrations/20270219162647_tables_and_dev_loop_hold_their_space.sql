-- A Table and the dev loop say which Space they are in, themselves.
--
-- 1. tables.activity_space_id. A Table was a Space's through the Domain,
--    Portfolio or Artifacts folder it is placed in; one Clay makes in a Space
--    is the Space's with no other place. It says where the Table is listed
--    and opens nothing: a Table is read and written by its maker, as before
--    (tables_owner). Empty for a person's own, which is in no Space.
--    tables_set_space: placed in a Domain, else a Portfolio, else a folder, a
--    Table is in that place's Space, whatever the writer sent; taken out of
--    all of them, it stays in the Space it was in. The place moved to another
--    Space takes its Tables along.
-- 2. dev_control.activity_space_id. The Space the dev loop works in, which the
--    ops scripts (.claude/ops/devSpace.mjs) read; it was read through
--    dev_control.domain_id.
--
-- Deleting a Space clears both. Guarded: preview branches replay this on an
-- empty database.

do $mig$
begin
  if to_regclass('public.tables') is null or to_regclass('public.domains') is null
     or to_regclass('public.strategies') is null or to_regclass('public.folders') is null
     or to_regclass('public.activity_spaces') is null
     or to_regprocedure('alcon_internal.objects_set_space()') is null then
    raise notice 'tables_hold_their_space skipped: base schema not present'; return;
  end if;
  set local lock_timeout = '5s';
  execute 'alter table public.tables add column if not exists activity_space_id uuid
    references public.activity_spaces(id) on delete set null';
  execute 'create index if not exists tables_activity_space_id_idx on public.tables (activity_space_id)
    where activity_space_id is not null';
  execute 'update public.tables t set activity_space_id = coalesce(
      (select d.activity_space_id from public.domains d where d.id = t.domain_id),
      (select s.activity_space_id from public.strategies s where s.id = t.strategy_id),
      (select f.activity_space_id from public.folders f where f.id = t.folder_id))
    where t.activity_space_id is null
      and (t.domain_id is not null or t.strategy_id is not null or t.folder_id is not null)';

  -- Joined to the Space: while one is deleted, the place can still name it.
  -- As the owner: who may not read the place any more still has a Table there.
  execute $sql$
    create or replace function alcon_internal.tables_set_space()
    returns trigger language plpgsql security definer set search_path = '' as $f$
    declare
      v_place_space uuid;
    begin
      if new.domain_id is null and new.strategy_id is null and new.folder_id is null then
        return new;
      end if;
      v_place_space := coalesce(
        (select d.activity_space_id from public.domains d where d.id = new.domain_id),
        (select s.activity_space_id from public.strategies s where s.id = new.strategy_id),
        (select f.activity_space_id from public.folders f where f.id = new.folder_id));
      new.activity_space_id := (select a.id from public.activity_spaces a where a.id = v_place_space);
      return new;
    end
    $f$
  $sql$;
  execute 'revoke all on function alcon_internal.tables_set_space() from public';
  execute 'drop trigger if exists tables_set_space on public.tables';
  execute 'create trigger tables_set_space before insert or update of domain_id, strategy_id, folder_id, activity_space_id on public.tables
    for each row execute function alcon_internal.tables_set_space()';

  execute $sql$
    create or replace function alcon_internal.place_carries_tables()
    returns trigger language plpgsql security definer set search_path = '' as $f$
    begin
      if new.activity_space_id is distinct from old.activity_space_id then
        -- tables_set_space works the Space out again.
        execute format('update public.tables set %1$I = %1$I where %1$I = $1', tg_argv[0]) using new.id;
      end if;
      return null;
    end
    $f$
  $sql$;
  execute 'revoke all on function alcon_internal.place_carries_tables() from public';
  execute 'drop trigger if exists domains_carry_tables on public.domains';
  execute 'create trigger domains_carry_tables after update of activity_space_id on public.domains
    for each row execute function alcon_internal.place_carries_tables(''domain_id'')';
  execute 'drop trigger if exists strategies_carry_tables on public.strategies';
  execute 'create trigger strategies_carry_tables after update of activity_space_id on public.strategies
    for each row execute function alcon_internal.place_carries_tables(''strategy_id'')';
  execute 'drop trigger if exists folders_carry_tables on public.folders';
  execute 'create trigger folders_carry_tables after update of activity_space_id on public.folders
    for each row execute function alcon_internal.place_carries_tables(''folder_id'')';
end $mig$;

do $mig$
begin
  if to_regclass('public.dev_control') is null or to_regclass('public.domains') is null
     or to_regclass('public.activity_spaces') is null then
    raise notice 'dev_control_holds_its_space skipped: base schema not present'; return;
  end if;
  set local lock_timeout = '5s';
  execute 'alter table public.dev_control add column if not exists activity_space_id uuid
    references public.activity_spaces(id) on delete set null';
  execute 'update public.dev_control c set activity_space_id = d.activity_space_id
    from public.domains d where d.id = c.domain_id and c.activity_space_id is null';
end $mig$;
