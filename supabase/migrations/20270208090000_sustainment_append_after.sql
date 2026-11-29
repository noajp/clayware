-- Checks against the ledger and the append that follows them, in one line
-- per function (PRODUCT.md §9.4: matches).
--
-- The tools check a claim against the ledger as they read it (a match must
-- not settle more than its side's amount, a side must not be corrected
-- below what its matches settle) and then append. Two writes checked
-- against the same ledger could both go in, each not counting the other.
--
-- 1. Every insert into sustainment_records takes the function's
--    transaction lock (trigger sustainment_records_0_lock, named to fire
--    before sustainment_records_check locks the claim a record points at,
--    so the two locks are always taken in the same order). The RPC takes
--    it before it inserts, so writes through it go in one after another
--    and their seq follows the order they commit in.
-- 2. append_sustainment_records takes p_after_seq: the seq of the last
--    record the tool read to check the claims (0 for an empty ledger).
--    Under the lock, a record of the function with a later seq means the
--    check saw an older ledger, and the append is refused with SQLSTATE
--    40001; the tool checks again against what came in. Without it the
--    append is as before.
--
-- Guarded: preview branches replay this on an empty database.

do $$
begin
  if to_regclass('public.sustainment_records') is null
     or to_regclass('public.sustainment_functions') is null then
    raise notice 'sustainment_append_after skipped: sustainment_records or sustainment_functions not present'; return;
  end if;

  execute $sql$
    create or replace function alcon_internal.sustainment_record_lock()
    returns trigger language plpgsql security invoker set search_path = public as $f$
    begin
      perform pg_advisory_xact_lock(hashtextextended('sustainment_records:' || new.function_id::text, 0));
      return new;
    end
    $f$
  $sql$;
  execute 'drop trigger if exists sustainment_records_0_lock on public.sustainment_records';
  execute 'create trigger sustainment_records_0_lock before insert on public.sustainment_records for each row execute function alcon_internal.sustainment_record_lock()';

  -- The old signature would make a call with three named arguments
  -- ambiguous next to the new one, so it goes first.
  execute 'drop function if exists public.append_sustainment_records(uuid, jsonb, text)';
  execute $sql$
    create or replace function public.append_sustainment_records(p_function_id uuid, p_records jsonb, p_agent text default null, p_after_seq bigint default null)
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

      perform pg_advisory_xact_lock(hashtextextended('sustainment_records:' || p_function_id::text, 0));
      if p_after_seq is not null and exists (
        select 1 from public.sustainment_records r where r.function_id = p_function_id and r.seq > p_after_seq
      ) then
        raise exception 'The ledger moved after the claims were checked.' using errcode = '40001';
      end if;

      for v_rec in select * from jsonb_array_elements(p_records) loop
        v_id := null;
        insert into public.sustainment_records (
          activity_space_id, sustainment_id, function_id, function_published_at, action, type_key, fields,
          target_id, source, intake_key, row_key, occurred_on, recorded_by, agent, note, evidence)
        values (
          v_space, v_sustainment, p_function_id, now(), v_rec->>'action', v_rec->>'type_key',
          case when v_rec ? 'fields' then v_rec->'fields' end,
          nullif(v_rec->>'target_id', '')::uuid, v_rec->>'source', v_rec->>'intake_key', v_rec->>'row_key',
          nullif(v_rec->>'occurred_on', '')::date, (select auth.uid()), left(p_agent, 200), v_rec->>'note',
          case when jsonb_typeof(v_rec->'evidence') = 'object' then v_rec->'evidence' end)
        on conflict (function_id, intake_key, row_key) where source = 'intake' do nothing
        returning id into v_id;
        if v_id is null then v_skipped := v_skipped + 1; else v_ids := v_ids || v_id; end if;
      end loop;
      return jsonb_build_object('ids', to_jsonb(v_ids), 'inserted', coalesce(array_length(v_ids, 1), 0), 'skipped', v_skipped);
    end
    $f$
  $sql$;
  execute 'revoke all on function public.append_sustainment_records(uuid, jsonb, text, bigint) from public, anon';
  execute 'grant execute on function public.append_sustainment_records(uuid, jsonb, text, bigint) to authenticated';
end $$;
