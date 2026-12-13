-- A static Sustainment: content fixed at build time, no saved input. It is
-- the only kind that can be shared publicly, and sharing copies the version
-- shared: edits never reach visitors until it is shared again. The token is
-- the whole key, so it is long, random, and revocable by clearing it.
alter table public.sustainments
  add column if not exists app_kind text not null default 'app' check (app_kind in ('app','static')),
  add column if not exists app_share_token text unique,
  add column if not exists app_shared_source jsonb,
  add column if not exists app_shared_revision int;

-- The one unauthenticated read: an exact token returns the shared copy and
-- nothing else — no Space, no state, no other row can be reached from it.
create or replace function public.shared_sustainment_app(p_token text)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('name', name, 'source', app_shared_source, 'revision', app_shared_revision)
  from public.sustainments
  where app_kind = 'static' and app_share_token is not null and app_share_token = p_token
    and length(p_token) >= 32 and app_shared_source is not null
  limit 1;
$$;
revoke all on function public.shared_sustainment_app(text) from public;
grant execute on function public.shared_sustainment_app(text) to anon, authenticated;
