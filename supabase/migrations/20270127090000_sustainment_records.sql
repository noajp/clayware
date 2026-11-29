-- The Sustainment ledger (PRODUCT.md §9.3, §9.4): one append-only table for
-- every company, split by Space and kept apart by RLS (§9.5).
--
-- A record is one of three actions:
--   assert   a claim — a row an intake read, an AI's reading, a person's
--            statement — of one type of a published function, with the
--            company's fields as jsonb. It may restate an earlier claim
--            (target_id): an AI's draft over an imported row, or the new
--            record of a correction.
--   confirm  makes a claim definite (target_id). Once per claim, never a
--            reversed one.
--   reverse  cancels a claim, confirmed or not (target_id). Once per claim.
-- A correction is a reverse and a new assert restating the original, so
-- the original, its reversal and the new record all stay in the history.
--
-- Nothing is changed or removed: UPDATE is refused, and DELETE only passes
-- when the whole Space is being removed (its rows go with it). A function
-- or Sustainment with records cannot be deleted (the foreign keys refuse).
-- A record keeps who recorded it (the person whose authority it carries),
-- through which client, whether a person, an AI or an intake stated it,
-- the day it happened and when it was recorded, and which publication of
-- the function's definition it was written under.
--
-- What the checks below hold for every writer, the service role included:
-- the function is published and in the record's Space; an assert names a
-- type of the definition and only that type's fields; an intake's row
-- names an intake of the definition and carries its row key, and the same
-- row key of an intake is kept once; confirm and reverse point at a claim
-- of the same function.
--
-- Guarded: preview branches replay this on an empty database.

do $$
begin
  if to_regclass('public.sustainment_functions') is null
     or to_regclass('public.activity_spaces') is null
     or to_regnamespace('alcon_internal') is null
     or to_regprocedure('public.is_activity_space_member(uuid)') is null then
    raise notice 'sustainment_records skipped: sustainment_functions, alcon_internal or the membership function not present'; return;
  end if;

  execute $sql$
    create table if not exists public.sustainment_records (
      id uuid primary key default gen_random_uuid(),
      seq bigint generated always as identity,
      activity_space_id uuid not null references public.activity_spaces(id) on delete cascade,
      sustainment_id uuid not null references public.sustainments(id),
      function_id uuid not null references public.sustainment_functions(id),
      function_published_at timestamptz not null,
      action text not null check (action in ('assert', 'confirm', 'reverse')),
      type_key text,
      kind text,
      fields jsonb,
      target_id uuid references public.sustainment_records(id),
      source text not null check (source in ('person', 'ai', 'intake')),
      intake_key text,
      row_key text,
      occurred_on date,
      recorded_at timestamptz not null default now(),
      recorded_by uuid,
      agent text,
      note text check (note is null or length(note) <= 2000),
      check (action = 'assert' or (target_id is not null and type_key is null and fields is null and source <> 'intake')),
      check (action <> 'assert' or (type_key is not null and jsonb_typeof(fields) = 'object')),
      check ((source = 'intake') = (intake_key is not null and row_key is not null)),
      check (source <> 'intake' or target_id is null)
    )
  $sql$;
  execute 'create index if not exists sustainment_records_function_idx on public.sustainment_records (function_id, seq)';
  execute 'create index if not exists sustainment_records_space_idx on public.sustainment_records (activity_space_id)';
  execute 'create index if not exists sustainment_records_target_idx on public.sustainment_records (target_id) where target_id is not null';
  execute $sql$create unique index if not exists sustainment_records_intake_row_key
    on public.sustainment_records (function_id, intake_key, row_key) where source = 'intake'$sql$;
  execute $sql$create unique index if not exists sustainment_records_confirm_once
    on public.sustainment_records (target_id) where action = 'confirm'$sql$;
  execute $sql$create unique index if not exists sustainment_records_reverse_once
    on public.sustainment_records (target_id) where action = 'reverse'$sql$;

  -- The checks every insert passes, whoever writes. Security definer so it
  -- reads the function and the target whatever the caller's RLS, and can
  -- lock the target while it decides.
  execute $sql$
    create or replace function alcon_internal.sustainment_record_check()
    returns trigger language plpgsql security definer set search_path = public as $f$
    declare
      v_fn record;
      v_type jsonb;
      v_target_id uuid;
      v_target_function uuid;
      v_target_action text;
      v_target_type text;
    begin
      select f.id, f.activity_space_id, f.sustainment_id, f.status, f.published_at, f.definition
        into v_fn from public.sustainment_functions f where f.id = new.function_id;
      if v_fn.id is null then raise exception 'The function does not exist.' using errcode = '23503'; end if;
      if v_fn.status <> 'published' or v_fn.published_at is null then
        raise exception 'The function is a draft; records go only into a published function.' using errcode = '23514';
      end if;
      if v_fn.activity_space_id <> new.activity_space_id then
        raise exception 'The function is not in this Space.' using errcode = '23514';
      end if;
      new.sustainment_id := v_fn.sustainment_id;
      new.function_published_at := v_fn.published_at;
      new.recorded_at := clock_timestamp();
      new.recorded_by := coalesce((select auth.uid()), new.recorded_by);

      if new.target_id is not null then
        select r.id, r.function_id, r.action, r.type_key into v_target_id, v_target_function, v_target_action, v_target_type
          from public.sustainment_records r where r.id = new.target_id for update;
        if v_target_id is null or v_target_function <> new.function_id or v_target_action <> 'assert' then
          raise exception 'The target is not a claim of this function.' using errcode = '23514';
        end if;
      end if;

      if new.action = 'assert' then
        select t.value into v_type from jsonb_array_elements(coalesce(v_fn.definition->'types', '[]'::jsonb)) as t(value)
          where t.value->>'key' = new.type_key limit 1;
        if v_type is null then
          raise exception 'Type "%" is not in the published definition.', new.type_key using errcode = '23514';
        end if;
        if exists (
          select 1 from jsonb_object_keys(new.fields) as k(name)
          where k.name not in (
            select f.value->>'key' from jsonb_array_elements(coalesce(v_type->'fields', '[]'::jsonb)) as f(value)
            where f.value->>'key' is not null)
        ) then
          raise exception 'A field is not a field of type "%".', new.type_key using errcode = '23514';
        end if;
        new.kind := v_type->>'kind';
        if new.target_id is not null and v_target_type is distinct from new.type_key then
          raise exception 'A claim restates only a claim of the same type.' using errcode = '23514';
        end if;
        if new.source = 'intake' and not exists (
          select 1 from jsonb_array_elements(coalesce(v_fn.definition->'intakes', '[]'::jsonb)) as i(value)
          where i.value->>'key' = new.intake_key and i.value->>'type' = new.type_key
        ) then
          raise exception 'Intake "%" does not read into type "%".', new.intake_key, new.type_key using errcode = '23514';
        end if;
      else
        new.kind := null;
        if exists (select 1 from public.sustainment_records r where r.target_id = new.target_id and r.action = 'reverse') then
          raise exception 'The claim has been reversed.' using errcode = '23514';
        end if;
        if new.action = 'confirm' and exists (
          select 1 from public.sustainment_records r where r.target_id = new.target_id and r.action = 'confirm'
        ) then
          raise exception 'The claim is already confirmed.' using errcode = '23514';
        end if;
      end if;
      return new;
    end
    $f$
  $sql$;

  -- Append only. A row leaves only with its Space: the cascade from
  -- activity_spaces runs after the Space's row is gone.
  execute $sql$
    create or replace function alcon_internal.sustainment_record_append_only()
    returns trigger language plpgsql security definer set search_path = public as $f$
    begin
      if tg_op = 'DELETE' and not exists (select 1 from public.activity_spaces s where s.id = old.activity_space_id) then
        return old;
      end if;
      raise exception 'The ledger is append-only: reverse a record instead of changing or removing it.' using errcode = '42501';
    end
    $f$
  $sql$;

  execute 'revoke all on function alcon_internal.sustainment_record_check() from public';
  execute 'revoke all on function alcon_internal.sustainment_record_append_only() from public';

  execute 'drop trigger if exists sustainment_records_check on public.sustainment_records';
  execute 'create trigger sustainment_records_check before insert on public.sustainment_records for each row execute function alcon_internal.sustainment_record_check()';
  execute 'drop trigger if exists sustainment_records_append_only on public.sustainment_records';
  execute 'create trigger sustainment_records_append_only before update or delete on public.sustainment_records for each row execute function alcon_internal.sustainment_record_append_only()';

  execute 'alter table public.sustainment_records enable row level security';
  execute 'drop policy if exists sustainment_records_select on public.sustainment_records';
  execute $sql$create policy sustainment_records_select on public.sustainment_records for select
    using (public.is_activity_space_member(activity_space_id))$sql$;
  execute 'drop policy if exists sustainment_records_insert on public.sustainment_records';
  execute $sql$create policy sustainment_records_insert on public.sustainment_records for insert with check (
    (select auth.uid()) is not null and recorded_by = (select auth.uid())
    and public.is_activity_space_member(activity_space_id))$sql$;

  execute 'revoke all on public.sustainment_records from anon, authenticated';
  execute 'grant select, insert on public.sustainment_records to authenticated';

  -- The one way records are written from the entries: a batch for one
  -- function, in one transaction. An intake's row whose key is already
  -- there is skipped, so the same source read twice adds nothing.
  -- Security invoker: the RLS above judges the caller.
  execute $sql$
    create or replace function public.append_sustainment_records(p_function_id uuid, p_records jsonb, p_agent text default null)
    returns jsonb language plpgsql security invoker set search_path = public as $f$
    declare
      v_space uuid;
      v_sustainment uuid;
      v_rec jsonb;
      v_id uuid;
      v_ids uuid[] := '{}';
      v_skipped integer := 0;
    begin
      if (select auth.uid()) is null then raise exception 'Not authenticated'; end if;
      if jsonb_typeof(p_records) <> 'array' then raise exception 'p_records must be an array'; end if;
      select f.activity_space_id, f.sustainment_id into v_space, v_sustainment from public.sustainment_functions f where f.id = p_function_id;
      if v_space is null then raise exception 'The function does not exist, or you cannot see it.'; end if;

      for v_rec in select * from jsonb_array_elements(p_records) loop
        v_id := null;
        insert into public.sustainment_records (
          activity_space_id, sustainment_id, function_id, function_published_at, action, type_key, fields,
          target_id, source, intake_key, row_key, occurred_on, recorded_by, agent, note)
        values (
          v_space, v_sustainment, p_function_id, now(), v_rec->>'action', v_rec->>'type_key',
          case when v_rec ? 'fields' then v_rec->'fields' end,
          nullif(v_rec->>'target_id', '')::uuid, v_rec->>'source', v_rec->>'intake_key', v_rec->>'row_key',
          nullif(v_rec->>'occurred_on', '')::date, (select auth.uid()), left(p_agent, 200), v_rec->>'note')
        on conflict (function_id, intake_key, row_key) where source = 'intake' do nothing
        returning id into v_id;
        if v_id is null then v_skipped := v_skipped + 1; else v_ids := v_ids || v_id; end if;
      end loop;
      return jsonb_build_object('ids', to_jsonb(v_ids), 'inserted', coalesce(array_length(v_ids, 1), 0), 'skipped', v_skipped);
    end
    $f$
  $sql$;
  execute 'revoke all on function public.append_sustainment_records(uuid, jsonb, text) from public, anon';
  execute 'grant execute on function public.append_sustainment_records(uuid, jsonb, text) to authenticated';
end $$;
