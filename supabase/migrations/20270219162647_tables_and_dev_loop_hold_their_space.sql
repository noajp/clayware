-- A Table and the dev loop say which Space they are in, themselves.
--
-- 1. tables.activity_space_id. A Table was a Space's through the Domain,
--    Portfolio or Artifacts folder it is placed in; one Clay makes in a Space
--    is the Space's with no other place. It says where the Table is listed
--    and opens nothing: a Table is read and written by its maker, as before
--    (tables_owner). Empty for a person's own, which is in no Space.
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
     or to_regclass('public.activity_spaces') is null then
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
