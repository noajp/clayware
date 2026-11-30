-- An intake takes in a row sent again corrected (PRODUCT.md §9.4: intake,
-- history).
--
-- A source system that sends a row again with other values under the same
-- key (a usage count re-exported, a supplier's invoice line re-issued)
-- corrects the row. With its intake's on_change `restate`, the entry
-- appends that as a correction of the record standing for the row: its
-- reversal and the row's new values as a claim from the intake restating
-- it. Until now an intake's claim could not restate anything, so the
-- correction could only come from a person or an AI.
--
-- The new claim keeps the row's key with its version (`<key>@2`, `@3`…;
-- a row's own key ends in `#n`), so the unique row key still holds and the
-- next send of the same values is skipped. The check below replaces the one
-- that kept intake claims from pointing at a record: an intake's claim
-- restates exactly when its row key carries a version.
--
-- Guarded: preview branches replay this on an empty database.

do $$
declare
  v_name text;
begin
  if to_regclass('public.sustainment_records') is null then
    raise notice 'sustainment_intake_restates skipped: sustainment_records not present'; return;
  end if;

  -- The unnamed check `source <> 'intake' or target_id is null` (20270127090000).
  for v_name in
    select c.conname from pg_constraint c
     where c.conrelid = 'public.sustainment_records'::regclass and c.contype = 'c'
       and c.conname <> 'sustainment_records_intake_restates'
       and pg_get_constraintdef(c.oid) ilike '%source <> ''intake''%'
       and pg_get_constraintdef(c.oid) ilike '%target_id IS NULL%'
       and pg_get_constraintdef(c.oid) not ilike '%action%'
       and pg_get_constraintdef(c.oid) not ilike '%row_key%'
  loop
    execute format('alter table public.sustainment_records drop constraint %I', v_name);
  end loop;

  execute 'alter table public.sustainment_records drop constraint if exists sustainment_records_intake_restates';
  execute $sql$alter table public.sustainment_records add constraint sustainment_records_intake_restates
    check (source <> 'intake' or ((target_id is null) = (row_key !~ '@[0-9]+$')))$sql$;
end $$;
