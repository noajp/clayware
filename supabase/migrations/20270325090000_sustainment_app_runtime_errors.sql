-- What a free-standing app did when somebody actually opened it. The
-- builder is checked statically before an app lands, but only a browser
-- knows whether it runs; the sandboxed frame already reports uncaught
-- errors to the host, and until now they died on the page. Kept per
-- revision and message, so Clay can inspect an app and repair the errors
-- people really hit instead of guessing.
-- Guarded: preview branches replay this on an empty database.

do $$
begin
  if to_regclass('public.sustainments') is null
     or to_regprocedure('public.is_activity_space_member(uuid)') is null then
    raise notice 'sustainment app runtime errors skipped: sustainments not present'; return;
  end if;

  execute $sql$
    create table if not exists public.sustainment_app_runtime_errors (
      sustainment_id uuid not null references public.sustainments(id) on delete cascade,
      revision integer not null,
      message text not null check (length(message) between 1 and 500),
      seen_count integer not null default 1,
      first_seen_at timestamptz not null default now(),
      last_seen_at timestamptz not null default now(),
      primary key (sustainment_id, revision, message)
    )
  $sql$;
  execute 'alter table public.sustainment_app_runtime_errors enable row level security';
  execute 'drop policy if exists sustainment_app_runtime_errors_select on public.sustainment_app_runtime_errors';
  execute $sql$create policy sustainment_app_runtime_errors_select on public.sustainment_app_runtime_errors for select
    using (exists (select 1 from public.sustainments s where s.id = sustainment_id
      and public.is_activity_space_member(s.activity_space_id)))$sql$;
  execute 'revoke all on public.sustainment_app_runtime_errors from anon, authenticated';
  execute 'grant select on public.sustainment_app_runtime_errors to authenticated';

  -- The only write: a Space member reporting an error from the revision
  -- that is actually current. Repeated sightings count up, never pile up.
  execute $sql$
    create or replace function public.record_sustainment_app_runtime_error(
      p_sustainment_id uuid,
      p_revision integer,
      p_message text
    )
    returns void language plpgsql security definer set search_path = public as $fn$
    declare v_message text := left(btrim(coalesce(p_message, '')), 500);
    begin
      if v_message = '' then return; end if;
      insert into public.sustainment_app_runtime_errors (sustainment_id, revision, message)
      select s.id, s.app_revision, v_message
        from public.sustainments s
       where s.id = p_sustainment_id
         and s.app_revision = p_revision
         and s.app_source is not null
         and exists (select 1 from public.activity_space_members m
           where m.activity_space_id = s.activity_space_id
             and m.user_id = (select auth.uid()))
      on conflict (sustainment_id, revision, message) do update
        set seen_count = public.sustainment_app_runtime_errors.seen_count + 1,
            last_seen_at = now();
    end
    $fn$
  $sql$;
  execute 'revoke all on function public.record_sustainment_app_runtime_error(uuid, integer, text) from public, anon';
  execute 'grant execute on function public.record_sustainment_app_runtime_error(uuid, integer, text) to authenticated';
end $$;
