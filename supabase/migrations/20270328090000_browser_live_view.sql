-- Browser live view (C4): a runner started with --live-view sends only its
-- latest browser frame. The frame is visible solely to the person who
-- accepted that runner, disappears from reads after ten minutes, and is
-- overwritten rather than accumulated. Takeover is exclusive: while that
-- person controls the browser, the relay delivers their queued input and
-- holds agent calls.
do $$
begin
  if to_regclass('public.assets') is null or to_regclass('public.agent_runs') is null then
    raise notice 'browser live view skipped: assets or agent_runs not present';
    return;
  end if;

  execute $ddl$
    create table if not exists public.browser_live_sessions (
      asset_id uuid primary key references public.assets(id) on delete cascade,
      run_id uuid references public.agent_runs(id) on delete set null,
      frame_jpeg text check (frame_jpeg is null or char_length(frame_jpeg) <= 700000),
      url text,
      title text,
      width integer not null default 1280 check (width between 320 and 3840),
      height integer not null default 900 check (height between 240 and 2160),
      captured_at timestamptz,
      control_by uuid references auth.users(id) on delete set null,
      control_until timestamptz,
      updated_at timestamptz not null default now()
    )
  $ddl$;
  execute $ddl$
    create table if not exists public.browser_live_inputs (
      id uuid primary key default gen_random_uuid(),
      asset_id uuid not null references public.assets(id) on delete cascade,
      user_id uuid not null references auth.users(id) on delete cascade,
      kind text not null check (kind in ('click','type','key','scroll','navigate')),
      payload jsonb not null default '{}'::jsonb check (octet_length(payload::text) <= 8192),
      status text not null default 'pending' check (status in ('pending','claimed','done','failed')),
      error text,
      created_at timestamptz not null default now(),
      finished_at timestamptz
    )
  $ddl$;
  execute 'create index if not exists browser_live_inputs_queue_idx on public.browser_live_inputs (asset_id, status, created_at)';
  execute 'create index if not exists browser_live_sessions_run_idx on public.browser_live_sessions (run_id)';
  execute 'alter table public.browser_live_sessions enable row level security';
  execute 'alter table public.browser_live_inputs enable row level security';
  execute 'revoke all on public.browser_live_sessions, public.browser_live_inputs from public, anon, authenticated';
  execute 'grant select on public.browser_live_sessions to authenticated';
  execute 'drop policy if exists browser_live_sessions_select on public.browser_live_sessions';
  execute $ddl$
    create policy browser_live_sessions_select on public.browser_live_sessions
      for select to authenticated
      using (
        captured_at > now() - interval '10 minutes'
        and exists (
          select 1 from public.assets a
          where a.id = asset_id and a.status = 'active' and a.claimed_by = (select auth.uid())
        )
      )
  $ddl$;

  execute $ddl$
    create or replace function public.set_browser_live_control(p_asset_id uuid, p_control boolean)
    returns void language plpgsql security definer set search_path = '' as $f$
    begin
      if not exists (select 1 from public.assets a where a.id = p_asset_id and a.status = 'active' and a.claimed_by = auth.uid()) then
        raise exception 'only the person who accepted this runner can control it' using errcode = '42501';
      end if;
      insert into public.browser_live_sessions (asset_id, control_by, control_until, updated_at)
      values (p_asset_id, case when p_control then auth.uid() end,
              case when p_control then now() + interval '5 minutes' end, now())
      on conflict (asset_id) do update
        set control_by = excluded.control_by,
            control_until = excluded.control_until,
            updated_at = now();
    end $f$
  $ddl$;
  execute 'revoke all on function public.set_browser_live_control(uuid, boolean) from public, anon';
  execute 'grant execute on function public.set_browser_live_control(uuid, boolean) to authenticated';

  execute $ddl$
    create or replace function public.queue_browser_live_input(p_asset_id uuid, p_kind text, p_payload jsonb)
    returns uuid language plpgsql security definer set search_path = '' as $f$
    declare v_id uuid;
    begin
      if p_kind not in ('click','type','key','scroll','navigate') then
        raise exception 'unknown live input' using errcode = '22023';
      end if;
      if not exists (
        select 1 from public.assets a
        join public.browser_live_sessions s on s.asset_id = a.id
        where a.id = p_asset_id and a.status = 'active' and a.claimed_by = auth.uid()
          and s.control_by = auth.uid() and s.control_until > now()
      ) then
        raise exception 'take control before sending input' using errcode = '42501';
      end if;
      update public.browser_live_sessions
         set control_until = now() + interval '5 minutes', updated_at = now()
       where asset_id = p_asset_id;
      insert into public.browser_live_inputs (asset_id, user_id, kind, payload)
      values (p_asset_id, auth.uid(), p_kind, coalesce(p_payload, '{}'::jsonb))
      returning id into v_id;
      return v_id;
    end $f$
  $ddl$;
  execute 'revoke all on function public.queue_browser_live_input(uuid, text, jsonb) from public, anon';
  execute 'grant execute on function public.queue_browser_live_input(uuid, text, jsonb) to authenticated';
end $$;
