-- P-05 / F6 (ATHP-006): scheduled connection retest settings, per Space.
-- The automations tick re-tests secret-based mcp/http connections whose
-- last_test is older than the interval (default 7 days), through the
-- existing integration-test function with the Space owner's session —
-- the same shape as the heartbeat's owner pattern. Freshness is
-- derived from last_test, never stored separately.

do $$
begin
  if to_regclass('public.activity_spaces') is null then
    raise notice 'connection retest settings skipped: activity_spaces not present'; return;
  end if;

  alter table public.activity_spaces
    add column if not exists connection_retest_enabled boolean not null default true;
  alter table public.activity_spaces
    add column if not exists connection_retest_owner_id uuid;
  alter table public.activity_spaces
    add column if not exists connection_retest_interval_days integer not null default 7;

  if not exists (
    select 1 from pg_constraint where conname = 'activity_spaces_retest_interval_check'
  ) then
    alter table public.activity_spaces
      add constraint activity_spaces_retest_interval_check
      check (connection_retest_interval_days between 1 and 90);
  end if;
end $$;
