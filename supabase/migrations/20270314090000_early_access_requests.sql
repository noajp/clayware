-- Early access requests from the homepage. A signed-out visitor leaves an
-- email address; we read the list and invite people one by one. Nobody reads
-- this table through the API: visitors can only add to it through
-- request_early_access(), and the list is read with the service role.

create table if not exists public.early_access_requests (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  locale text not null default 'en',
  created_at timestamptz not null default now(),
  invited_at timestamptz,
  constraint early_access_requests_email_format
    check (char_length(email) <= 254 and email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  constraint early_access_requests_locale check (locale in ('en', 'ja'))
);

create unique index if not exists early_access_requests_email_key
  on public.early_access_requests (lower(email));

alter table public.early_access_requests enable row level security;
revoke all on public.early_access_requests from anon, authenticated;

-- Adds the address once. Asking again with the same address succeeds without
-- a second row, so the page cannot be used to learn who already asked.
create or replace function public.request_early_access(p_email text, p_locale text default 'en')
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_locale text := case when p_locale = 'ja' then 'ja' else 'en' end;
begin
  if char_length(v_email) > 254 or v_email !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'invalid email' using errcode = '22023';
  end if;
  insert into public.early_access_requests (email, locale)
  values (v_email, v_locale)
  on conflict ((lower(email))) do nothing;
end;
$$;

revoke all on function public.request_early_access(text, text) from public;
grant execute on function public.request_early_access(text, text) to anon, authenticated;
