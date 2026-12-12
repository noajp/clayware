-- Every version of a free-standing app, kept. Rebuilding was one-way: a
-- change that made the app worse could not be undone. A version is the code
-- and the request that produced it; the data is not versioned and restoring
-- never touches it. History is append-only — a restore is a new version.
-- Guarded: preview branches replay this on an empty database.

do $$
begin
  if to_regclass('public.sustainments') is null
     or to_regprocedure('public.is_activity_space_member(uuid)') is null
     or to_regprocedure('public.is_activity_space_owner(uuid)') is null then
    raise notice 'sustainment app versions skipped: sustainments not present'; return;
  end if;

  execute $sql$
    create table if not exists public.sustainment_app_versions (
      sustainment_id uuid not null references public.sustainments(id) on delete cascade,
      revision integer not null,
      request text,
      source jsonb not null check (jsonb_typeof(source) = 'object' and octet_length(source::text) <= 200000),
      created_at timestamptz not null default now(),
      primary key (sustainment_id, revision)
    )
  $sql$;

  execute 'alter table public.sustainment_app_versions enable row level security';
  execute 'drop policy if exists sustainment_app_versions_select on public.sustainment_app_versions';
  execute $sql$create policy sustainment_app_versions_select on public.sustainment_app_versions for select
    using (exists (select 1 from public.sustainments s where s.id = sustainment_id
      and public.is_activity_space_member(s.activity_space_id)))$sql$;
  execute 'drop policy if exists sustainment_app_versions_insert on public.sustainment_app_versions';
  execute $sql$create policy sustainment_app_versions_insert on public.sustainment_app_versions for insert with check (
    exists (select 1 from public.sustainments s where s.id = sustainment_id
      and public.is_activity_space_member(s.activity_space_id)
      and (s.created_by = (select auth.uid()) or public.is_activity_space_owner(s.activity_space_id))))$sql$;
  execute 'grant select, insert on public.sustainment_app_versions to authenticated';

  -- Apps built before history existed: their current code is their first
  -- kept version.
  execute $sql$
    insert into public.sustainment_app_versions (sustainment_id, revision, request, source)
    select id, app_revision, app_request, app_source from public.sustainments
     where app_source is not null and app_revision > 0
    on conflict do nothing
  $sql$;
end $$;
