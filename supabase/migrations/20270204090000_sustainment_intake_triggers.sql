-- What starts a Sustainment intake without anyone sending it in (PRODUCT.md
-- §9.2, §9.4: the kernel's intake): a mail arriving in the Space's
-- connected mailbox, a call to the intake's own webhook, or a time to fetch
-- a file. The definition says which (`intakes[].trigger`); this keeps the
-- running state beside it.
--
-- 1. sustainment_intake_triggers: one row per intake of a published
--    function whose definition gives it a trigger, kept in step with the
--    definition by a trigger on sustainment_functions. The person who
--    published it (or who issued the webhook's token) is the one it acts
--    as: the automations tick takes in what arrived with that person's
--    authority, so RLS and the Space's AI budget apply as if they had sent
--    it themselves. Taking the function back to a draft stops it; an
--    intake that loses its trigger loses its row. Read by the Space's
--    members (not the token's hash); written only here and by the tick.
-- 2. sustainment_intake_seen: what each trigger has already handled (a
--    mail, a fetched file, a webhook call), with how it went, so the same
--    mail is never taken in or paid for twice, a failure is not retried
--    every few minutes, and a person can see what came in.
-- 3. issue_sustainment_intake_token(function, intake): a new token for a
--    webhook intake, shown once, kept as its sha256. Only the function's
--    maker or a Space owner (who may publish it) issues one, and the
--    webhook then acts as them; publishing by someone else retires it.
--    sustainment_intake_webhook_call counts a webhook's calls per minute.
--
-- Guarded: preview branches replay this on an empty database.

do $$
begin
  if to_regclass('public.sustainment_functions') is null
     or to_regclass('public.activity_spaces') is null
     or to_regprocedure('public.is_activity_space_member(uuid)') is null
     or to_regprocedure('public.is_activity_space_owner(uuid)') is null
     or to_regprocedure('extensions.gen_random_bytes(integer)') is null
     or to_regprocedure('extensions.digest(text,text)') is null then
    raise notice 'sustainment_intake_triggers skipped: sustainment_functions, the membership functions or pgcrypto not present'; return;
  end if;

  execute 'create schema if not exists alcon_internal';

  execute $sql$
    create table if not exists public.sustainment_intake_triggers (
      id uuid primary key default gen_random_uuid(),
      activity_space_id uuid not null references public.activity_spaces(id) on delete cascade,
      function_id uuid not null references public.sustainment_functions(id) on delete cascade,
      intake_key text not null,
      kind text not null check (kind in ('mail', 'webhook', 'schedule')),
      config jsonb not null default '{}'::jsonb,
      owner_id uuid references auth.users(id) on delete set null,
      enabled boolean not null default false,
      token_hash text,
      calls_since timestamptz,
      calls integer not null default 0,
      retired_token boolean not null default false,
      next_at timestamptz,
      cursor_at timestamptz not null default now(),
      last_run_at timestamptz,
      last_error text check (last_error is null or length(last_error) <= 1000),
      last_error_at timestamptz,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      unique (function_id, intake_key)
    )
  $sql$;
  execute 'create index if not exists sustainment_intake_triggers_due on public.sustainment_intake_triggers (next_at) where enabled';
  execute 'create index if not exists sustainment_intake_triggers_space on public.sustainment_intake_triggers (activity_space_id)';
  execute 'alter table public.sustainment_intake_triggers enable row level security';
  execute 'revoke all on public.sustainment_intake_triggers from anon, authenticated';
  execute 'drop policy if exists sustainment_intake_triggers_select on public.sustainment_intake_triggers';
  execute $sql$create policy sustainment_intake_triggers_select on public.sustainment_intake_triggers for select
    using (public.is_activity_space_member(activity_space_id))$sql$;
  execute $sql$grant select (id, activity_space_id, function_id, intake_key, kind, config, owner_id, enabled, next_at, cursor_at,
    last_run_at, last_error, last_error_at, created_at, updated_at) on public.sustainment_intake_triggers to authenticated$sql$;

  execute $sql$
    create table if not exists public.sustainment_intake_seen (
      trigger_id uuid not null references public.sustainment_intake_triggers(id) on delete cascade,
      ref text not null check (length(ref) between 1 and 500),
      activity_space_id uuid not null references public.activity_spaces(id) on delete cascade,
      outcome text not null check (outcome in ('inserted', 'skipped', 'failed', 'ignored')),
      record_ids uuid[] not null default '{}',
      detail text check (detail is null or length(detail) <= 1000),
      created_at timestamptz not null default now(),
      primary key (trigger_id, ref)
    )
  $sql$;
  execute 'create index if not exists sustainment_intake_seen_recent on public.sustainment_intake_seen (trigger_id, created_at desc)';
  execute 'alter table public.sustainment_intake_seen enable row level security';
  execute 'revoke all on public.sustainment_intake_seen from anon, authenticated';
  execute 'drop policy if exists sustainment_intake_seen_select on public.sustainment_intake_seen';
  execute $sql$create policy sustainment_intake_seen_select on public.sustainment_intake_seen for select
    using (public.is_activity_space_member(activity_space_id))$sql$;
  execute 'grant select on public.sustainment_intake_seen to authenticated';

  -- The definition's triggers, in step with the function. Published: each
  -- intake with a trigger has its row, acting as the person who published
  -- (the maker when the change has no signed-in person); a changed trigger
  -- or one turned back on starts afresh (looks now, from now, no old
  -- error, and a webhook keeps its token only while it stays a webhook).
  -- A draft: every row stops.
  execute $sql$
    create or replace function alcon_internal.sync_sustainment_intake_triggers()
    returns trigger language plpgsql security definer set search_path = public as $f$
    declare
      v_intake jsonb;
      v_trigger jsonb;
      v_key text;
      v_kind text;
      v_keys text[] := '{}';
      v_owner uuid := coalesce((select auth.uid()), new.created_by);
    begin
      if new.status <> 'published' then
        update public.sustainment_intake_triggers set enabled = false, updated_at = now()
          where function_id = new.id and enabled;
        return null;
      end if;
      for v_intake in select * from jsonb_array_elements(
        case when jsonb_typeof(new.definition->'intakes') = 'array' then new.definition->'intakes' else '[]'::jsonb end) loop
        if jsonb_typeof(v_intake) <> 'object' then continue; end if;
        v_trigger := v_intake->'trigger';
        v_key := btrim(coalesce(v_intake->>'key', ''));
        v_kind := case when jsonb_typeof(v_trigger) = 'object' then btrim(coalesce(v_trigger->>'on', '')) end;
        if v_key = '' or v_kind is null or v_kind not in ('mail', 'webhook', 'schedule') then continue; end if;
        v_keys := v_keys || v_key;
        insert into public.sustainment_intake_triggers as t
          (activity_space_id, function_id, intake_key, kind, config, owner_id, enabled, next_at, cursor_at)
        values (new.activity_space_id, new.id, v_key, v_kind, v_trigger, v_owner, v_owner is not null,
          case when v_kind = 'mail' then now() end, now())
        on conflict (function_id, intake_key) do update set
          kind = excluded.kind,
          config = excluded.config,
          owner_id = coalesce(excluded.owner_id, t.owner_id),
          enabled = coalesce(excluded.owner_id, t.owner_id) is not null,
          next_at = case when t.config is distinct from excluded.config or not t.enabled then excluded.next_at else t.next_at end,
          cursor_at = case when t.config is distinct from excluded.config or not t.enabled then now() else t.cursor_at end,
          last_error = case when t.config is distinct from excluded.config or not t.enabled then null else t.last_error end,
          last_error_at = case when t.config is distinct from excluded.config or not t.enabled then null else t.last_error_at end,
          -- A webhook's token acts as whoever issued it: once another person
          -- publishes, it stops until a token is issued again.
          token_hash = case when t.kind = excluded.kind and excluded.owner_id is not distinct from t.owner_id then t.token_hash end,
          retired_token = t.token_hash is not null and t.kind = excluded.kind and excluded.kind = 'webhook'
            and excluded.owner_id is distinct from t.owner_id,
          updated_at = now();
      end loop;
      -- A webhook whose token the publishing just retired says so on its row
      -- and in the new owner's Inbox, so the sender's refusals are not silent.
      for v_key in
        update public.sustainment_intake_triggers
          set last_error = 'トークンを発行した人と別の人が公開したため、Webhook のトークンを止めました。issueSustainmentIntakeToken で発行し直してください',
              last_error_at = now(), retired_token = false
          where function_id = new.id and kind = 'webhook' and retired_token
          returning intake_key
      loop
        if v_owner is not null and to_regclass('public.notifications') is not null then
          -- The notice never stops the publishing.
          begin
            insert into public.notifications (recipient_id, actor_name, kind, element_id, title, body)
            values (v_owner, 'Clayware', 'status_change', null,
              left('Webhook のトークンを発行し直してください: ' || v_key, 200),
              '公開した人が変わったため、取り込み口「' || v_key || '」の Webhook のトークンを止めました。issueSustainmentIntakeToken で発行し直し、送り先のシステムに設定してください。');
          exception when others then null;
          end;
        end if;
      end loop;
      delete from public.sustainment_intake_triggers where function_id = new.id and not (intake_key = any (v_keys));
      return null;
    end
    $f$
  $sql$;
  execute 'revoke all on function alcon_internal.sync_sustainment_intake_triggers() from public, anon, authenticated';
  execute 'drop trigger if exists sustainment_functions_intake_triggers on public.sustainment_functions';
  execute $sql$create trigger sustainment_functions_intake_triggers
    after insert or update of status, definition on public.sustainment_functions
    for each row execute function alcon_internal.sync_sustainment_intake_triggers()$sql$;

  -- Functions already published before this: their triggers, acting as
  -- their makers.
  execute $sql$update public.sustainment_functions set status = status
    where status = 'published' and definition->'intakes' @? '$[*].trigger.on'$sql$;

  execute $sql$
    create or replace function public.issue_sustainment_intake_token(p_function_id uuid, p_intake text)
    returns jsonb language plpgsql security definer set search_path = public as $f$
    declare
      v_space uuid;
      v_maker uuid;
      v_id uuid;
      v_kind text;
      v_token text;
    begin
      if (select auth.uid()) is null then raise exception 'Not authenticated' using errcode = '42501'; end if;
      select f.activity_space_id, f.created_by into v_space, v_maker from public.sustainment_functions f where f.id = p_function_id;
      if v_space is null or not public.is_activity_space_member(v_space) then
        raise exception 'The function does not exist, or you cannot see it.' using errcode = 'P0002';
      end if;
      if v_maker is distinct from (select auth.uid()) and not public.is_activity_space_owner(v_space) then
        raise exception 'Only the person who made the function, or an owner of the Space, issues its webhook token.' using errcode = '42501';
      end if;
      select t.id, t.kind into v_id, v_kind from public.sustainment_intake_triggers t
        where t.function_id = p_function_id and t.intake_key = btrim(p_intake);
      if v_id is null or v_kind <> 'webhook' then
        raise exception 'The intake is not started by a webhook in the published definition.' using errcode = 'P0001';
      end if;
      v_token := 'clwi_' || encode(extensions.gen_random_bytes(24), 'hex');
      update public.sustainment_intake_triggers
        set token_hash = encode(extensions.digest(v_token, 'sha256'), 'hex'), owner_id = (select auth.uid()), enabled = true,
            last_error = null, last_error_at = null, updated_at = now()
        where id = v_id and kind = 'webhook';
      return jsonb_build_object('trigger_id', v_id, 'token', v_token);
    end
    $f$
  $sql$;
  execute 'revoke all on function public.issue_sustainment_intake_token(uuid, text) from public, anon';
  execute 'grant execute on function public.issue_sustainment_intake_token(uuid, text) to authenticated';

  -- One more call to a webhook in its minute, counted in one statement so
  -- calls arriving together are all counted. True while within the limit.
  -- Only the automations function (the service role) calls it.
  execute $sql$
    create or replace function public.sustainment_intake_webhook_call(p_trigger_id uuid, p_limit integer)
    returns boolean language sql security definer set search_path = public as $f$
      update public.sustainment_intake_triggers
        set calls = case when calls_since is null or calls_since < now() - interval '1 minute' then 1 else calls + 1 end,
            calls_since = case when calls_since is null or calls_since < now() - interval '1 minute' then now() else calls_since end
        where id = p_trigger_id
        returning calls <= p_limit
    $f$
  $sql$;
  execute 'revoke all on function public.sustainment_intake_webhook_call(uuid, integer) from public, anon, authenticated';
  execute 'grant execute on function public.sustainment_intake_webhook_call(uuid, integer) to service_role';
end $$;
