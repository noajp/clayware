-- A5: forget_memory's tombstone status. 'forgotten' joins the memory
-- status vocabulary: the row stays (the ledger fact that a memory
-- existed and was forgotten on instruction) with its content scrubbed
-- by the tool; recall reads only 'active', so it never surfaces again.

do $$
begin
  if to_regclass('public.memories') is null then
    raise notice 'forget_memory skipped: memories not present'; return;
  end if;
  alter table public.memories drop constraint if exists memories_status_check;
  alter table public.memories add constraint memories_status_check
    check (status = any (array['active', 'superseded', 'archived', 'expired', 'forgotten']));
end $$;
