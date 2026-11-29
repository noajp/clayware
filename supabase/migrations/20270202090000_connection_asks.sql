-- Connection asks: the record of a connection a piece of work is
-- waiting on (P-04).
--
-- A connection ask is a row the SERVER writes when a connection
-- proposal is judged and the work still waits — the connection is
-- missing, its sign-in never finished, its credential was never
-- entered, the caller was not the owner who could build it, or no
-- preset knows the service at all. Until now that ask lived only in
-- the return value of the proposing tool (or in one conversation's
-- transcript, for the in-app drivers), so outside that conversation
-- — Settings, the Inbox, another entry — nobody could see that work
-- was waiting, or who had asked.
--
--   connection_asks       one open ask per (Space, folded name): the
--                         service's name, the preset it resolved to
--                         (null when none knows it), the connection
--                         row when one exists, the need's kind
--                         (missing | reauth — connectorNeeds' words),
--                         the work waiting (waiting_for), the entry
--                         that asked, and who asked. Status is only
--                         what a person or the clock decides:
--                         pending → dismissed | expired. RESOLVED is
--                         never stored — readers derive it from the
--                         Space's live connections, the connect
--                         card's discipline, so a connection landing
--                         by any route (sign-in finish, credential
--                         save, draft activation) clears every ask
--                         for its name with no writer touching this
--                         table. An ask past its expires_at reads as
--                         closed the same derived way; the 'expired'
--                         status exists for a future sweep, no sweep
--                         is wired here.
--   dismiss_connection_ask  the owner's "no longer needed" — a
--                         security-definer RPC that re-checks
--                         ownership inside, the one stored transition
--                         a person makes from Settings › Connectors.
--
-- The table grants browsers reads only (members of the Space); every
-- write is the service role's (the catalog's proposeConnection,
-- through the narrow admin client the credential creators use) or
-- the dismiss RPC's. An ask carries no secret — a name, a state, and
-- the waiting work in words — the credential_requests discipline.
--
-- The grants are written out in full in this same migration: G4's
-- drafting migration declared an insert policy but forgot the table
-- GRANT, and drafting silently never started in production. What a
-- table needs is stated where the table is born, and the rollout
-- reads the privileges back.
--
-- Guarded for preview replay (the base schema lives outside this folder).
do $$
begin
  if to_regclass('public.activity_spaces') is null
     or to_regclass('public.integrations') is null
     or to_regprocedure('public.is_activity_space_member(uuid)') is null
     or to_regprocedure('public.is_activity_space_owner(uuid)') is null then
    raise notice 'connection asks skipped: activity_spaces, integrations, is_activity_space_member or is_activity_space_owner not present';
    return;
  end if;

  create table if not exists public.connection_asks (
    id uuid primary key default gen_random_uuid(),
    activity_space_id uuid not null references public.activity_spaces(id) on delete cascade,
    name text not null,
    name_key text not null,
    preset_key text,
    integration_id uuid references public.integrations(id) on delete set null,
    need_kind text not null check (need_kind in ('missing', 'reauth')),
    waiting_for text not null,
    entry text not null check (entry in ('external', 'panel', 'conversation')),
    requested_by uuid references auth.users(id) on delete set null,
    status text not null default 'pending' check (status in ('pending', 'dismissed', 'expired')),
    decided_by uuid references auth.users(id) on delete set null,
    decided_at timestamptz,
    expires_at timestamptz not null default now() + interval '30 days',
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
  );
  create index if not exists connection_asks_space_idx
    on public.connection_asks (activity_space_id, status, created_at desc);
  -- One open ask per service in a Space: a second proposal for the
  -- same name refreshes the standing ask instead of stacking another.
  create unique index if not exists connection_asks_open_idx
    on public.connection_asks (activity_space_id, name_key) where status = 'pending';
  alter table public.connection_asks enable row level security;
  -- Members read the asks in their Space (the Settings strip folds
  -- them against live connections); nobody writes the table directly
  -- — the service role creates and refreshes asks, and the dismiss
  -- RPC below is the one person-called transition.
  revoke all on table public.connection_asks from public, anon, authenticated;
  grant select on table public.connection_asks to authenticated;
  drop policy if exists connection_asks_select on public.connection_asks;
  create policy connection_asks_select on public.connection_asks
    for select to authenticated
    using (public.is_activity_space_member(activity_space_id));

  -- ── The owner's dismissal, addressed by ask ───────────────────────
  create or replace function public.dismiss_connection_ask(p_ask_id uuid)
  returns void
  language plpgsql
  security definer
  set search_path = public
  as $f$
  declare
    v_ask public.connection_asks%rowtype;
  begin
    select * into v_ask from public.connection_asks where id = p_ask_id for update;
    if v_ask.id is null then
      raise exception 'connection ask not found' using errcode = 'P0002';
    end if;
    if not public.is_activity_space_owner(v_ask.activity_space_id) then
      raise exception 'not allowed' using errcode = '42501';
    end if;
    if v_ask.status <> 'pending' then
      raise exception 'this connection ask is no longer pending' using errcode = '22023';
    end if;
    update public.connection_asks
       set status = 'dismissed',
           decided_by = (select auth.uid()),
           decided_at = now(),
           updated_at = now()
     where id = p_ask_id and status = 'pending';
  end
  $f$;
  revoke all on function public.dismiss_connection_ask(uuid) from public, anon, authenticated;
  grant execute on function public.dismiss_connection_ask(uuid) to authenticated;
end
$$;
