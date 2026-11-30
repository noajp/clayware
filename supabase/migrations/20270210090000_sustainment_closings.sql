-- Closing a period (PRODUCT.md §9.4 closings).
--
-- A definition's closing (definition->'closings') names the types a closed
-- period freezes and who closes it, in the shape of an approval's step
-- (role, workers, ai). The periods and who closes are the company's; the
-- kernel keeps the shape.
--
-- 1. sustainment_closings: one row per closed period of a function, append
--    only. It keeps the types it froze, as the definition said when it
--    closed, and the rows of the views the closing keeps (snapshot), worked
--    out by the ledger's entry over the ledger up to ledger_seq.
-- 2. close_sustainment_period: the one way a period is closed. It takes
--    the function's ledger lock, so a record cannot slip in between the
--    entry's check and the close (p_after_seq), nor another closing
--    (p_known_closings), and the insert's checks
--    refuse an AI unless the closing lets one (ai: true), anyone the
--    closing does not name, and a period overlapping one already closed
--    under the same closing, or one whose last day is not over (UTC): a closing
--    is never taken back. The insert takes the ledger's lock itself, so a
--    direct insert waits for records as the RPC does.
-- 3. Every record whose day (the day it occurred, else the day it is
--    recorded, UTC) falls in a closed period of its type is refused: a
--    claim, a confirmation, a reversal and a restatement alike, so what a
--    closed period said stays what it says. A row an intake brings in again
--    (its key already there) is still skipped rather than refused.
--
-- Guarded: preview branches replay this on an empty database.

do $$
begin
  if to_regclass('public.sustainment_records') is null
     or to_regclass('public.sustainment_functions') is null
     or to_regclass('public.activity_spaces') is null
     or to_regnamespace('alcon_internal') is null
     or to_regprocedure('alcon_internal.sustainment_step_people(uuid, jsonb)') is null
     or to_regprocedure('alcon_internal.sustainment_claim_route(jsonb, smallint[])') is null
     or to_regprocedure('alcon_internal.sustainment_approval_of(jsonb, text)') is null then
    raise notice 'sustainment_closings skipped: the ledger or its approvals not present'; return;
  end if;

  -- 1. The closed periods.
  execute $sql$
    create table if not exists public.sustainment_closings (
      id uuid primary key default gen_random_uuid(),
      seq bigint generated always as identity,
      activity_space_id uuid not null references public.activity_spaces(id) on delete cascade,
      sustainment_id uuid not null references public.sustainments(id),
      function_id uuid not null references public.sustainment_functions(id),
      function_published_at timestamptz not null,
      closing_key text not null check (length(closing_key) between 1 and 100),
      period_from date not null,
      period_to date not null,
      types text[] not null default '{}',
      snapshot jsonb not null default '{}'::jsonb check (jsonb_typeof(snapshot) = 'object'),
      ledger_seq bigint,
      source text not null check (source in ('person', 'ai')),
      closed_at timestamptz not null default now(),
      closed_by uuid,
      agent text,
      note text check (note is null or length(note) <= 2000),
      check (period_from <= period_to)
    )
  $sql$;
  execute 'create index if not exists sustainment_closings_function_idx on public.sustainment_closings (function_id, period_from, period_to)';
  execute 'create index if not exists sustainment_closings_space_idx on public.sustainment_closings (activity_space_id)';

  execute $sql$
    create or replace function alcon_internal.sustainment_closing_check()
    returns trigger language plpgsql security definer set search_path = public as $f$
    declare
      v_fn record;
      v_closing jsonb;
    begin
      -- The ledger's lock, however the row comes in (the RPC or a direct
      -- insert), so a record and a closing of the same function go in one
      -- after the other and the guard on records sees every closing.
      perform pg_advisory_xact_lock(hashtextextended('sustainment_records:' || new.function_id::text, 0));
      select f.id, f.activity_space_id, f.sustainment_id, f.status, f.published_at, f.definition
        into v_fn from public.sustainment_functions f where f.id = new.function_id;
      if v_fn.id is null then raise exception 'The function does not exist.' using errcode = '23503'; end if;
      if v_fn.status <> 'published' or v_fn.published_at is null then
        raise exception 'The function is a draft; only a published function is closed.' using errcode = '23514';
      end if;
      -- A period not over yet cannot be closed: a closing is never taken back.
      -- Its last day is over only once the next day (UTC) has begun.
      if new.period_to >= (clock_timestamp() at time zone 'UTC')::date then
        raise exception 'The period ending % is not over yet.', new.period_to using errcode = '23514';
      end if;
      if v_fn.activity_space_id <> new.activity_space_id then
        raise exception 'The function is not in this Space.' using errcode = '23514';
      end if;
      select c.value into v_closing
        from jsonb_array_elements(case when jsonb_typeof(v_fn.definition->'closings') = 'array' then v_fn.definition->'closings' else '[]'::jsonb end) as c(value)
       where c.value->>'key' = new.closing_key limit 1;
      if v_closing is null then
        raise exception 'Closing "%" is not a closing of the published definition.', new.closing_key using errcode = '23514';
      end if;
      new.sustainment_id := v_fn.sustainment_id;
      new.function_published_at := v_fn.published_at;
      new.closed_at := clock_timestamp();
      new.closed_by := coalesce((select auth.uid()), new.closed_by);
      new.types := array(select jsonb_array_elements_text(case when jsonb_typeof(v_closing->'types') = 'array' then v_closing->'types' else '[]'::jsonb end));
      -- An AI closes on the authority of the person it works for, so it too
      -- must be working for someone the closing names.
      if new.source = 'ai' and coalesce(v_closing->'ai', 'false'::jsonb) <> 'true'::jsonb then
        raise exception 'Closing "%" is closed by a person, not an AI.', new.closing_key using errcode = '42501';
      elsif new.closed_by is null or not exists (
        select 1 from alcon_internal.sustainment_step_people(v_fn.activity_space_id, v_closing) as p(user_id)
         where p.user_id = new.closed_by
      ) then
        raise exception 'You are not one of the people who close "%".', new.closing_key using errcode = '42501';
      end if;
      if exists (
        select 1 from public.sustainment_closings c
         where c.function_id = new.function_id and c.closing_key = new.closing_key
           and c.period_from <= new.period_to and new.period_from <= c.period_to
      ) then
        raise exception 'The period % to % overlaps a period already closed under "%".', new.period_from, new.period_to, new.closing_key using errcode = '23514';
      end if;
      return new;
    end
    $f$
  $sql$;
  execute 'revoke all on function alcon_internal.sustainment_closing_check() from public';

  -- Append only, like the ledger: a closed period leaves only with its Space.
  execute $sql$
    create or replace function alcon_internal.sustainment_closing_append_only()
    returns trigger language plpgsql security definer set search_path = public as $f$
    begin
      if tg_op = 'DELETE' and not exists (select 1 from public.activity_spaces s where s.id = old.activity_space_id) then
        return old;
      end if;
      raise exception 'A closed period stays closed: closings are append-only.' using errcode = '42501';
    end
    $f$
  $sql$;
  execute 'revoke all on function alcon_internal.sustainment_closing_append_only() from public';

  execute 'drop trigger if exists sustainment_closings_check on public.sustainment_closings';
  execute 'create trigger sustainment_closings_check before insert on public.sustainment_closings for each row execute function alcon_internal.sustainment_closing_check()';
  execute 'drop trigger if exists sustainment_closings_append_only on public.sustainment_closings';
  execute 'create trigger sustainment_closings_append_only before update or delete on public.sustainment_closings for each row execute function alcon_internal.sustainment_closing_append_only()';

  execute 'alter table public.sustainment_closings enable row level security';
  execute 'drop policy if exists sustainment_closings_select on public.sustainment_closings';
  execute $sql$create policy sustainment_closings_select on public.sustainment_closings for select
    using (public.is_activity_space_member(activity_space_id))$sql$;
  execute 'drop policy if exists sustainment_closings_insert on public.sustainment_closings';
  execute $sql$create policy sustainment_closings_insert on public.sustainment_closings for insert with check (
    (select auth.uid()) is not null and closed_by = (select auth.uid())
    and public.is_activity_space_member(activity_space_id))$sql$;
  execute 'revoke all on public.sustainment_closings from anon, authenticated';
  execute 'grant select, insert on public.sustainment_closings to authenticated';

  -- 2. Closing a period. Security invoker: the RLS above judges the caller.
  execute $sql$
    create or replace function public.close_sustainment_period(
      p_function_id uuid, p_closing text, p_from date, p_to date, p_snapshot jsonb default '{}'::jsonb,
      p_source text default 'person', p_agent text default null, p_note text default null, p_after_seq bigint default null,
      p_known_closings integer default null)
    returns uuid language plpgsql security invoker set search_path = public as $f$
    declare
      v_space uuid;
      v_id uuid;
    begin
      if (select auth.uid()) is null then raise exception 'Not authenticated'; end if;
      select f.activity_space_id into v_space from public.sustainment_functions f where f.id = p_function_id;
      if v_space is null then raise exception 'The function does not exist, or you cannot see it.'; end if;
      -- The ledger's lock (append_sustainment_records), so the check the
      -- entry made over the ledger up to p_after_seq still holds.
      perform pg_advisory_xact_lock(hashtextextended('sustainment_records:' || p_function_id::text, 0));
      if p_after_seq is not null and exists (
        select 1 from public.sustainment_records r where r.function_id = p_function_id and r.seq > p_after_seq
      ) then
        raise exception 'The ledger moved after the period was checked.' using errcode = '40001';
      end if;
      -- The snapshot reads the periods closed before it, so another closing
      -- that came in after the check makes it stale too.
      if p_known_closings is not null and p_known_closings <> (
        select count(*) from public.sustainment_closings c where c.function_id = p_function_id
      ) then
        raise exception 'Another period was closed after the period was checked.' using errcode = '40001';
      end if;
      insert into public.sustainment_closings (
        activity_space_id, sustainment_id, function_id, function_published_at, closing_key,
        period_from, period_to, snapshot, ledger_seq, source, closed_by, agent, note)
      select v_space, f.sustainment_id, f.id, coalesce(f.published_at, now()), p_closing,
        p_from, p_to, case when jsonb_typeof(p_snapshot) = 'object' then p_snapshot else '{}'::jsonb end,
        p_after_seq, p_source, (select auth.uid()), left(p_agent, 200), p_note
        from public.sustainment_functions f where f.id = p_function_id
      returning id into v_id;
      return v_id;
    end
    $f$
  $sql$;
  execute 'revoke all on function public.close_sustainment_period(uuid, text, date, date, jsonb, text, text, text, bigint, integer) from public, anon';
  execute 'grant execute on function public.close_sustainment_period(uuid, text, date, date, jsonb, text, text, text, bigint, integer) to authenticated';

  -- 3. A closed period's records stay as they were. A guard of its own, run
  --    after the checks of 20270209090000 (triggers run in name order), so
  --    those stay as they are.
  execute $sql$
    create or replace function alcon_internal.sustainment_record_closed_guard()
    returns trigger language plpgsql security definer set search_path = public as $f$
    declare
      v_type text;
      v_day date;
      v_key text;
      v_from date;
      v_to date;
    begin
      if not exists (select 1 from public.sustainment_closings c where c.function_id = new.function_id) then
        return new;
      end if;
      -- An intake's row already taken in is skipped by the insert, not refused.
      if new.source = 'intake' and exists (
        select 1 from public.sustainment_records r
         where r.function_id = new.function_id and r.intake_key = new.intake_key and r.row_key = new.row_key and r.source = 'intake'
      ) then
        return new;
      end if;
      if new.action = 'assert' then
        v_type := new.type_key;
        v_day := coalesce(new.occurred_on, (coalesce(new.recorded_at, clock_timestamp()) at time zone 'UTC')::date);
        select c.closing_key, c.period_from, c.period_to into v_key, v_from, v_to from public.sustainment_closings c
         where c.function_id = new.function_id and v_type = any(c.types) and v_day between c.period_from and c.period_to
         limit 1;
        if found then
          raise exception 'The period % to % of closing "%" is closed; the record falls on %.', v_from, v_to, v_key, v_day
            using errcode = '23514';
        end if;
      end if;
      -- A confirmation, a reversal or a restatement changes what its target
      -- says, so the target's day counts too.
      if new.target_id is not null then
        select r.type_key, coalesce(r.occurred_on, (r.recorded_at at time zone 'UTC')::date) into v_type, v_day
          from public.sustainment_records r where r.id = new.target_id;
        if found and v_type is not null then
          select c.closing_key, c.period_from, c.period_to into v_key, v_from, v_to from public.sustainment_closings c
           where c.function_id = new.function_id and v_type = any(c.types) and v_day between c.period_from and c.period_to
           limit 1;
          if found then
            raise exception 'The period % to % of closing "%" is closed; the record falls on %.', v_from, v_to, v_key, v_day
              using errcode = '23514';
          end if;
        end if;
      end if;
      return new;
    end
    $f$
  $sql$;
  execute 'revoke all on function alcon_internal.sustainment_record_closed_guard() from public';
  execute 'drop trigger if exists sustainment_records_closed_guard on public.sustainment_records';
  execute 'create trigger sustainment_records_closed_guard before insert on public.sustainment_records for each row execute function alcon_internal.sustainment_record_closed_guard()';
end $$;
