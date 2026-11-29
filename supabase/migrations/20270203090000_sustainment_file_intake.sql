-- Reading a file that arrived into the Sustainment ledger (PRODUCT.md §9.2,
-- §9.4: the kernel's intake run, by the Sustainment's own AI).
--
-- 1. sustainment_records.evidence: where a claim came from when the AI read
--    it out of a file — the file (name, type, size, sha256, the Artifacts
--    id when it was one), the model, each field's confidence and the fields
--    left empty for a person to check. Only a claim carries it.
-- 2. append_sustainment_records passes `evidence` through; nothing else in
--    it changes.
-- 3. sustainment_ai_usage: what that reading spent, one row per call, so it
--    counts against the Space's monthly AI budget
--    (activity_spaces.ai_monthly_budget_usd) with agent runs and the Note's
--    AI. Written and read only through the two functions below.
-- 4. sustainment_ai_budget(space): the month's budget and spend.
--    record_sustainment_ai_usage(function, model, cost): adds a row as the
--    caller. Both only for the Space's own members (activity_space_members,
--    not a viewer, not a guest through a Domain): the people who may spend
--    its AI at all. The reading asks the budget before the model, so anyone
--    else is refused before anything is spent. The tools run with the
--    caller's JWT, so the caller states the cost; one call is capped at what
--    one reading can cost (1 USD), and such a member can already spend the
--    budget by reading files for real.
--    run-agent, note-ai and strategy-gap count these rows too.
--
-- Guarded: preview branches replay this on an empty database.

do $$
begin
  if to_regclass('public.sustainment_records') is null
     or to_regclass('public.activity_space_members') is null
     or to_regclass('public.agent_runs') is null
     or to_regclass('public.note_ai_usage') is null
     or to_regprocedure('public.is_activity_space_member(uuid)') is null then
    raise notice 'sustainment_file_intake skipped: sustainment_records, agent_runs, note_ai_usage or the membership function not present'; return;
  end if;

  execute 'alter table public.sustainment_records add column if not exists evidence jsonb';
  if not exists (select 1 from pg_constraint where conname = 'sustainment_records_evidence_shape') then
    execute $sql$alter table public.sustainment_records add constraint sustainment_records_evidence_shape
      check (evidence is null or (action = 'assert' and jsonb_typeof(evidence) = 'object' and octet_length(evidence::text) <= 20000))$sql$;
  end if;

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
  execute 'revoke all on function public.append_sustainment_records(uuid, jsonb, text) from public, anon';
  execute 'grant execute on function public.append_sustainment_records(uuid, jsonb, text) to authenticated';

  execute $sql$
    create table if not exists public.sustainment_ai_usage (
      id uuid primary key default gen_random_uuid(),
      activity_space_id uuid not null references public.activity_spaces(id) on delete cascade,
      function_id uuid references public.sustainment_functions(id) on delete set null,
      user_id uuid not null,
      model text not null check (length(model) <= 100),
      cost_usd numeric not null default 0 check (cost_usd >= 0 and cost_usd <= 100),
      created_at timestamptz not null default now()
    )
  $sql$;
  execute 'create index if not exists sustainment_ai_usage_space on public.sustainment_ai_usage (activity_space_id, created_at desc)';
  execute 'alter table public.sustainment_ai_usage enable row level security';
  execute 'revoke all on public.sustainment_ai_usage from anon, authenticated';

  -- The month's budget and spend of a Space, as note-ai counts them, with
  -- the Sustainment's reading added. Only a member asks.
  execute $sql$
    create or replace function public.sustainment_ai_budget(p_space_id uuid)
    returns jsonb language plpgsql stable security definer set search_path = public as $f$
    declare
      v_since timestamptz := date_trunc('month', now() at time zone 'utc') at time zone 'utc';
      v_budget numeric;
      v_spent numeric;
      v_extra numeric;
    begin
      if (select auth.uid()) is null or not exists (
        select 1 from public.activity_space_members m
        where m.activity_space_id = p_space_id and m.user_id = (select auth.uid()) and m.role <> 'viewer'
      ) then
        raise exception 'Only a member of this Space who may work in it spends its AI budget.' using errcode = '42501';
      end if;
      select coalesce(s.ai_monthly_budget_usd, 20) into v_budget from public.activity_spaces s where s.id = p_space_id;
      select coalesce((select sum(cost_usd) from public.agent_runs where activity_space_id = p_space_id and created_at >= v_since), 0)
           + coalesce((select sum(cost_usd) from public.note_ai_usage where activity_space_id = p_space_id and created_at >= v_since), 0)
           + coalesce((select sum(cost_usd) from public.sustainment_ai_usage where activity_space_id = p_space_id and created_at >= v_since), 0)
        into v_spent;
      if to_regclass('public.strategy_gap_checks') is not null then
        execute 'select coalesce(sum(cost_usd), 0) from public.strategy_gap_checks where activity_space_id = $1 and created_at >= $2'
          into v_extra using p_space_id, v_since;
        v_spent := v_spent + v_extra;
      end if;
      return jsonb_build_object('budget_usd', coalesce(v_budget, 20), 'spent_usd', v_spent);
    end
    $f$
  $sql$;
  execute 'revoke all on function public.sustainment_ai_budget(uuid) from public, anon';
  execute 'grant execute on function public.sustainment_ai_budget(uuid) to authenticated';

  execute $sql$
    create or replace function public.record_sustainment_ai_usage(p_function_id uuid, p_model text, p_cost_usd numeric)
    returns void language plpgsql security definer set search_path = public as $f$
    declare
      v_space uuid;
    begin
      if (select auth.uid()) is null then raise exception 'Not authenticated'; end if;
      select f.activity_space_id into v_space from public.sustainment_functions f where f.id = p_function_id;
      if v_space is null or not exists (
        select 1 from public.activity_space_members m
        where m.activity_space_id = v_space and m.user_id = (select auth.uid()) and m.role <> 'viewer'
      ) then
        raise exception 'The function does not exist, or you cannot see it.' using errcode = '42501';
      end if;
      insert into public.sustainment_ai_usage (activity_space_id, function_id, user_id, model, cost_usd)
      values (v_space, p_function_id, (select auth.uid()), left(p_model, 100), least(greatest(coalesce(p_cost_usd, 0), 0), 1));
    end
    $f$
  $sql$;
  execute 'revoke all on function public.record_sustainment_ai_usage(uuid, text, numeric) from public, anon';
  execute 'grant execute on function public.record_sustainment_ai_usage(uuid, text, numeric) to authenticated';
end $$;
