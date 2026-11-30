-- Steps chosen by a claim's content (PRODUCT.md §9.4: approvals and rules).
--
-- A step of a definition's approval may carry a condition (`when`, a CEL
-- expression over the type's fields, the rules and the types): only the
-- claims it holds for go through that step. Who decides and the thresholds
-- are the company's values; the kernel keeps only the shape.
--
-- 1. sustainment_records gains `route`: on a claim, the numbers of the
--    steps it goes through. The ledger works it out when the claim is
--    stated (approvalRoute in definition.ts, with the rules' evaluator),
--    from the fields as the rules filled them, and keeps why in
--    evidence.route; a restatement or correction is a new claim and works
--    it out again. A claim with no route goes through every step.
-- 2. A confirmation takes the next step of the claim's route after the
--    last one confirmed, and is the last when no step of the route is
--    left. Steps without a condition are on every route, whatever the
--    claim carries, so a route can leave out only conditional steps; the
--    fields those conditions read are the claimant's statement either way.
--    A route left empty (every step conditional and none on it) is every
--    step. The people of that step, and nobody else, may confirm it, as
--    before (20270206090000).
-- 3. The Inbox asks the people of the next step on the route.
--
-- Guarded: preview branches replay this on an empty database.

do $$
begin
  if to_regclass('public.sustainment_records') is null
     or to_regclass('public.sustainment_functions') is null
     or to_regclass('public.activity_space_members') is null
     or to_regclass('public.workers') is null
     or to_regclass('public.notifications') is null
     or to_regnamespace('alcon_internal') is null
     or to_regprocedure('alcon_internal.sustainment_step_people(uuid, jsonb)') is null
     or to_regprocedure('alcon_internal.sustainment_approval_of(jsonb, text)') is null then
    raise notice 'sustainment_approval_routes skipped: the ledger or its approvals not present'; return;
  end if;

  -- 1. The steps a claim goes through.
  execute 'alter table public.sustainment_records add column if not exists route smallint[]';
  if not exists (select 1 from pg_constraint where conname = 'sustainment_records_route_shape') then
    execute $sql$alter table public.sustainment_records add constraint sustainment_records_route_shape
      check (route is null or (action = 'assert' and cardinality(route) between 1 and 8))$sql$;
  end if;

  -- The steps of an approval a claim goes through: those on its route and
  -- every step without a condition, in order; every step when the claim
  -- carries no route or none is left.
  execute $sql$
    create or replace function alcon_internal.sustainment_claim_route(p_approval jsonb, p_route smallint[])
    returns smallint[] language sql immutable set search_path = public as $f$
      with steps as (
        select s.ordinality::smallint as n, s.value
          from jsonb_array_elements(case when jsonb_typeof(p_approval->'steps') = 'array' then p_approval->'steps' else '[]'::jsonb end)
               with ordinality as s(value, ordinality)
      ), picked as (
        select n from steps
         where p_route is null
            or n = any(p_route)
            -- A step with no `when` key reads as null here; null is no condition.
            or not coalesce(jsonb_typeof(value->'when') = 'string' and btrim(value->>'when') <> '', false)
      )
      select case when exists (select 1 from picked) then (select array_agg(n order by n) from picked)
                  else (select array_agg(n order by n) from steps) end
    $f$
  $sql$;
  execute 'revoke all on function alcon_internal.sustainment_claim_route(jsonb, smallint[]) from public';

  -- 2. The checks every insert passes (20270206090000), with the route.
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
      v_target_route smallint[];
      v_approval jsonb;
      v_route smallint[];
      v_last integer;
      v_next integer;
      v_step jsonb;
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
        select r.id, r.function_id, r.action, r.type_key, r.route
          into v_target_id, v_target_function, v_target_action, v_target_type, v_target_route
          from public.sustainment_records r where r.id = new.target_id for update;
        if v_target_id is null or v_target_function <> new.function_id or v_target_action <> 'assert' then
          raise exception 'The target is not a claim of this function.' using errcode = '23514';
        end if;
      end if;

      if new.action = 'assert' then
        new.step := null;
        new.final := null;
        -- The steps in order, each once; numbers no approval has are dropped.
        if new.route is not null then
          new.route := (select array_agg(distinct n order by n) from unnest(new.route) as u(n) where n between 1 and 8);
        end if;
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
        new.route := null;
        if exists (select 1 from public.sustainment_records r where r.target_id = new.target_id and r.action = 'reverse') then
          raise exception 'The claim has been reversed.' using errcode = '23514';
        end if;
        if new.action = 'reverse' then
          new.step := null;
          new.final := null;
        else
          -- The claim is locked above, so the steps taken so far stand
          -- while this one is decided.
          if exists (select 1 from public.sustainment_records r
                      where r.target_id = new.target_id and r.action = 'confirm' and r.final is not false) then
            raise exception 'The claim is already confirmed.' using errcode = '23514';
          end if;
          select coalesce(max(coalesce(r.step, 1)), 0) into v_last from public.sustainment_records r
           where r.target_id = new.target_id and r.action = 'confirm';
          v_approval := alcon_internal.sustainment_approval_of(v_fn.definition, v_target_type);
          if v_approval is null then
            -- No approval (or one taken out after a step was confirmed):
            -- the next confirmation, by any member, is the last.
            new.step := v_last + 1;
            new.final := true;
          else
            v_route := alcon_internal.sustainment_claim_route(v_approval, v_target_route);
            select min(n) into v_next from unnest(v_route) as u(n) where n > v_last;
            if v_next is null then
              -- Past the route's last step (the approval was published
              -- again with fewer steps): it finishes with that step's people.
              v_next := v_route[array_length(v_route, 1)];
              new.step := v_last + 1;
              new.final := true;
            else
              new.step := v_next;
              new.final := not exists (select 1 from unnest(v_route) as u(n) where n > v_next);
            end if;
            v_step := v_approval->'steps'->(v_next - 1);
            -- An AI confirms on the authority of the person it works for,
            -- so it too must be working for someone the step names.
            if new.source = 'ai' and coalesce(v_step->'ai', 'false'::jsonb) <> 'true'::jsonb then
              raise exception 'Step % of approval "%" is confirmed by a person, not an AI.', v_next, v_approval->>'key'
                using errcode = '42501';
            elsif new.recorded_by is null or not exists (
              select 1 from alcon_internal.sustainment_step_people(v_fn.activity_space_id, v_step) as p(user_id)
               where p.user_id = new.recorded_by
            ) then
              raise exception 'You are not one of the people who confirm step % of approval "%".', v_next, v_approval->>'key'
                using errcode = '42501';
            elsif exists (
              select 1 from public.sustainment_records r
               where r.target_id = new.target_id and r.action = 'confirm'
                 and r.recorded_by = new.recorded_by
            ) then
              -- Steps are there so that more than one person looks; an AI
              -- confirms on someone's authority, so it counts as them.
              raise exception 'You confirmed an earlier step of this claim; step % of approval "%" is someone else''s.', v_next, v_approval->>'key'
                using errcode = '42501';
            end if;
          end if;
        end if;
      end if;
      return new;
    end
    $f$
  $sql$;
  execute 'revoke all on function alcon_internal.sustainment_record_check() from public';

  -- 3. The Inbox (20270206090000), asking the next step on the route.
  execute $sql$
    create or replace function alcon_internal.sustainment_record_notify()
    returns trigger language plpgsql security definer set search_path = public as $f$
    declare
      v_fn record;
      v_claim uuid;
      v_type_key text;
      v_claim_route smallint[];
      v_approval jsonb;
      v_route smallint[];
      v_after integer;
      v_next integer;
      v_at integer;
      v_step jsonb;
      v_type_label text;
      v_title text;
      v_body text;
    begin
      -- What waited on people for the claim this record answers no longer does.
      if new.target_id is not null then
        update public.notifications set is_read = true
         where sustainment_record_id = new.target_id and kind = 'sustainment_review' and not is_read;
      end if;

      if new.action = 'assert' then
        v_claim := new.id;
        v_type_key := new.type_key;
        v_claim_route := new.route;
        v_after := 0;
      elsif new.action = 'confirm' and new.final is false then
        v_claim := new.target_id;
        select r.type_key, r.route into v_type_key, v_claim_route from public.sustainment_records r where r.id = new.target_id;
        v_after := new.step;
      else
        return null;
      end if;

      select f.name, f.definition, s.name as sustainment_name into v_fn
        from public.sustainment_functions f join public.sustainments s on s.id = f.sustainment_id
       where f.id = new.function_id;
      v_approval := alcon_internal.sustainment_approval_of(v_fn.definition, v_type_key);
      if v_approval is null then return null; end if;
      v_route := alcon_internal.sustainment_claim_route(v_approval, v_claim_route);
      select min(n) into v_next from unnest(v_route) as u(n) where n > v_after;
      if v_next is null then return null; end if;
      v_step := v_approval->'steps'->(v_next - 1);
      select count(*) into v_at from unnest(v_route) as u(n) where n <= v_next;

      select coalesce(nullif(t.value->>'label', ''), v_type_key) into v_type_label
        from jsonb_array_elements(coalesce(v_fn.definition->'types', '[]'::jsonb)) as t(value)
       where t.value->>'key' = v_type_key limit 1;
      v_title := left(format('確認待ち：%s・%s', v_fn.name, coalesce(v_type_label, v_type_key)), 200);
      v_body := left(format('%s の %s に、確定を待つ記録があります（段階 %s / %s%s）。機能の「確認待ち」で確定・打ち消し・訂正できます。',
        v_fn.sustainment_name, v_fn.name, v_at, array_length(v_route, 1),
        case when nullif(v_step->>'label', '') is not null then '：' || (v_step->>'label') else '' end), 1000);

      -- A person is not asked about a claim they just stated themselves;
      -- what an AI or an intake brought in is asked of everyone the step names.
      insert into public.notifications (recipient_id, actor_name, kind, sustainment_record_id, title, body)
      select p.user_id, coalesce(left(new.agent, 200), 'Clayware'), 'sustainment_review', v_claim, v_title, v_body
        from (select distinct user_id from alcon_internal.sustainment_step_people(new.activity_space_id, v_step) as q(user_id)) as p
       where p.user_id is not null
         and not (new.action = 'assert' and new.source = 'person' and p.user_id is not distinct from new.recorded_by)
         -- Whoever confirmed an earlier step cannot confirm this one.
         and not exists (select 1 from public.sustainment_records r
                          where r.target_id = v_claim and r.action = 'confirm' and r.recorded_by = p.user_id);
      return null;
    end
    $f$
  $sql$;
  execute 'revoke all on function alcon_internal.sustainment_record_notify() from public';

  -- The entry's append (20270208090000), passing a claim's route on.
  if to_regprocedure('public.append_sustainment_records(uuid, jsonb, text, bigint)') is not null then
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
            target_id, source, intake_key, row_key, occurred_on, recorded_by, agent, note, evidence, route)
          values (
            v_space, v_sustainment, p_function_id, now(), v_rec->>'action', v_rec->>'type_key',
            case when v_rec ? 'fields' then v_rec->'fields' end,
            nullif(v_rec->>'target_id', '')::uuid, v_rec->>'source', v_rec->>'intake_key', v_rec->>'row_key',
            nullif(v_rec->>'occurred_on', '')::date, (select auth.uid()), left(p_agent, 200), v_rec->>'note',
            case when jsonb_typeof(v_rec->'evidence') = 'object' then v_rec->'evidence' end,
            case when jsonb_typeof(v_rec->'route') = 'array' then
              array(select x::smallint from jsonb_array_elements_text(v_rec->'route') as e(x) where x ~ '^[0-9]{1,2}$') end)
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
  end if;
end $$;
