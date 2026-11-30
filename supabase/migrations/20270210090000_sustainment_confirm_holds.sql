-- Rules that hold a confirmation (PRODUCT.md §9.4: an operation's
-- preconditions; principles 2 and 3).
--
-- A rule of a definition may carry `blocks_confirm: true`: a claim that
-- breaks it is taken in (unlike `refuse`), but nobody — a person or an AI,
-- at any step — confirms it while it breaks it. Which rule holds what is
-- the company's; the kernel keeps only the shape.
--
-- The rules are CEL, which the server works out (definition.ts and its
-- pair); the kernel cannot. So the server works the claim's rules out
-- again against the ledger as it stands (confirmationCheck in
-- sustainmentLedger.ts) and records what came out in
-- alcon_internal.sustainment_rechecks, through a function only the service
-- role may call: no person or token writes a check, so none can be forged.
-- The kernel:
--
-- 1. refuses a confirmation of a claim whose type has a holding rule in the
--    published definition unless the claim's last check was made against
--    this published definition and a ledger no older than the one the
--    confirmation goes into (its `seq` at least the function's last, under
--    the function's lock), and broke no rule — whoever confirms, at
--    whatever step;
-- 2. at the claim's first confirmation, takes the steps that check says
--    its fields, worked out again, now send it through (instead of the
--    claim's route: what came in since — a credit note, a receipt —
--    changes the fields the steps' conditions read, as it changes the
--    rules); later confirmations keep the steps the first one took, so a
--    step once on the way is not dropped after someone confirmed;
-- 3. writes what it held the confirmation to in the confirmation's
--    evidence.recheck (a confirmation may now carry evidence; whatever the
--    writer sent there is replaced);
-- 4. tells the people of the next step, when a claim breaks a holding rule
--    as it is stated, that nobody confirms it until the rule is kept.
--
-- Guarded: preview branches replay this on an empty database.

do $$
begin
  if to_regclass('public.sustainment_records') is null
     or to_regclass('public.sustainment_functions') is null
     or to_regclass('public.sustainments') is null
     or to_regclass('public.notifications') is null
     or to_regnamespace('alcon_internal') is null
     or to_regprocedure('alcon_internal.sustainment_step_people(uuid, jsonb)') is null
     or to_regprocedure('alcon_internal.sustainment_approval_of(jsonb, text)') is null
     or to_regprocedure('alcon_internal.sustainment_claim_route(jsonb, smallint[])') is null then
    raise notice 'sustainment_confirm_holds skipped: the ledger, its approvals or their routes not present'; return;
  end if;

  -- 3. A confirmation may carry evidence too (the kernel's), within the same size.
  execute 'alter table public.sustainment_records drop constraint if exists sustainment_records_evidence_shape';
  execute $sql$alter table public.sustainment_records add constraint sustainment_records_evidence_shape
    check (evidence is null or (action in ('assert', 'confirm') and jsonb_typeof(evidence) = 'object' and octet_length(evidence::text) <= 20000))$sql$;

  -- The last check of each claim against the rules that hold it. Not in an
  -- exposed schema and granted to nobody: only the function below writes it.
  execute $sql$
    create table if not exists alcon_internal.sustainment_rechecks (
      claim_id uuid primary key references public.sustainment_records(id) on delete cascade,
      function_id uuid not null,
      published_at timestamptz,
      seq bigint not null,
      rules text[] not null default '{}',
      broken jsonb not null default '[]'::jsonb check (jsonb_typeof(broken) = 'array'),
      route smallint[],
      checked_by uuid,
      checked_at timestamptz not null default now()
    )
  $sql$;
  execute 'revoke all on alcon_internal.sustainment_rechecks from public, anon, authenticated';

  -- The server records a check here (runLedgerTool, as the service role).
  execute $sql$
    create or replace function public.record_sustainment_recheck(
      p_claim uuid, p_seq bigint, p_published_at timestamptz, p_rules text[], p_broken jsonb, p_route smallint[], p_checked_by uuid)
    returns void language plpgsql security definer set search_path = public as $f$
    declare
      v_function uuid;
    begin
      select r.function_id into v_function from public.sustainment_records r where r.id = p_claim and r.action = 'assert';
      if v_function is null then raise exception 'The target is not a claim of this function.' using errcode = '23514'; end if;
      if p_seq is null or p_seq < 0 then raise exception 'A check needs the seq of the ledger it read.' using errcode = '22023'; end if;
      insert into alcon_internal.sustainment_rechecks (claim_id, function_id, published_at, seq, rules, broken, route, checked_by, checked_at)
      values (p_claim, v_function, p_published_at, p_seq, coalesce(p_rules, '{}'),
              case when jsonb_typeof(p_broken) = 'array' then p_broken else '[]'::jsonb end,
              (select array_agg(distinct n order by n) from unnest(p_route) as u(n) where n between 1 and 8),
              p_checked_by, now())
      on conflict (claim_id) do update set
        function_id = excluded.function_id, published_at = excluded.published_at, seq = excluded.seq, rules = excluded.rules,
        broken = excluded.broken, route = excluded.route, checked_by = excluded.checked_by, checked_at = excluded.checked_at;
    end
    $f$
  $sql$;
  execute 'revoke all on function public.record_sustainment_recheck(uuid, bigint, timestamptz, text[], jsonb, smallint[], uuid) from public, anon, authenticated';
  execute 'grant execute on function public.record_sustainment_recheck(uuid, bigint, timestamptz, text[], jsonb, smallint[], uuid) to service_role';

  -- The rules of a type that hold its confirmations, each once.
  execute $sql$
    create or replace function alcon_internal.sustainment_holding_rules(p_definition jsonb, p_type text)
    returns text[] language sql immutable set search_path = public as $f$
      select coalesce(array_agg(distinct n.value->>'key' order by n.value->>'key'), '{}')
        from jsonb_array_elements(case when jsonb_typeof(p_definition->'norms') = 'array' then p_definition->'norms' else '[]'::jsonb end) as n(value)
       where jsonb_typeof(n.value) = 'object'
         and n.value->>'on' = p_type
         and n.value->'blocks_confirm' = 'true'::jsonb
         and n.value->>'key' is not null
    $f$
  $sql$;
  execute 'revoke all on function alcon_internal.sustainment_holding_rules(jsonb, text) from public';

  -- The steps a confirmation's evidence says it was held to; null when it
  -- says none (every step).
  execute $sql$
    create or replace function alcon_internal.sustainment_recheck_route(p_evidence jsonb)
    returns smallint[] language sql immutable set search_path = public as $f$
      select case when jsonb_typeof(p_evidence->'recheck'->'steps') = 'array' then (
        select array_agg(distinct x::smallint order by x::smallint)
          from jsonb_array_elements_text(p_evidence->'recheck'->'steps') as e(x)
         where x ~ '^[1-8]$'
      ) end
    $f$
  $sql$;
  execute 'revoke all on function alcon_internal.sustainment_recheck_route(jsonb) from public';

  -- 1–3. The checks every insert passes (20270209090000), with the holds.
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
      v_rc record;
      v_first jsonb;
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
          -- A confirmation's evidence is the kernel's alone.
          new.evidence := null;

          -- Rules that hold the type's confirmations: the claim's last
          -- check must be against this definition and this very ledger,
          -- and keep them.
          if cardinality(alcon_internal.sustainment_holding_rules(v_fn.definition, v_target_type)) > 0 then
            -- The entries' appends take this lock too; it is taken here so
            -- a record written straight into the table waits the same way.
            perform pg_advisory_xact_lock(hashtextextended('sustainment_records:' || new.function_id::text, 0));
            select c.seq, c.published_at, c.rules, c.broken, c.route into v_rc
              from alcon_internal.sustainment_rechecks c where c.claim_id = new.target_id;
            if v_rc.seq is null
               or v_rc.published_at is distinct from v_fn.published_at
               or v_rc.seq < coalesce((select max(r.seq) from public.sustainment_records r where r.function_id = new.function_id), 0) then
              raise exception 'The claim was not checked against the rules that hold its confirmation as the ledger stands now.'
                using errcode = '23514';
            end if;
            if jsonb_array_length(v_rc.broken) > 0 then
              raise exception 'The claim breaks a rule that holds its confirmation.' using errcode = '23514';
            end if;
            -- The first confirmation takes the steps the check gave; the
            -- later ones keep what the first took (the claim's route when
            -- the first was made before any rule held it).
            if v_last = 0 then
              v_target_route := v_rc.route;
            else
              select r.evidence into v_first from public.sustainment_records r
               where r.target_id = new.target_id and r.action = 'confirm' order by r.seq limit 1;
              if jsonb_typeof(v_first->'recheck') = 'object' then
                v_target_route := alcon_internal.sustainment_recheck_route(v_first);
              end if;
            end if;
            new.evidence := jsonb_build_object('recheck', jsonb_build_object(
              'seq', v_rc.seq, 'rules', to_jsonb(v_rc.rules), 'broken', '[]'::jsonb, 'steps', to_jsonb(v_target_route)));
          end if;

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

  -- 2, 4. The Inbox (20270209090000): the next step on the route a held
  -- confirmation went by, and a claim held by a rule said to be held.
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
      v_held text;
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
        -- A held confirmation went by the steps the kernel wrote in it.
        if jsonb_typeof(new.evidence->'recheck') = 'object' then
          v_claim_route := alcon_internal.sustainment_recheck_route(new.evidence);
        end if;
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
      -- The holding rules the claim broke as it was stated, by label.
      if new.action = 'assert' and jsonb_typeof(new.evidence->'norms'->'broken') = 'array' then
        select string_agg(distinct coalesce(nullif(b.value->>'label', ''), b.value->>'rule'), '・')
          into v_held
          from jsonb_array_elements(new.evidence->'norms'->'broken') as b(value)
         where b.value->>'rule' = any(alcon_internal.sustainment_holding_rules(v_fn.definition, v_type_key));
      end if;
      v_title := left(format('確認待ち：%s・%s', v_fn.name, coalesce(v_type_label, v_type_key)), 200);
      v_body := left(format('%s の %s に、確定を待つ記録があります（段階 %s / %s%s）。機能の「確認待ち」で確定・打ち消し・訂正できます。%s',
        v_fn.sustainment_name, v_fn.name, v_at, array_length(v_route, 1),
        case when nullif(v_step->>'label', '') is not null then '：' || (v_step->>'label') else '' end,
        case when v_held is not null
          then format('規範（%s）を満たすまで、だれも確定できません。後から入った記録で満たせば確定できます。', v_held)
          else '' end), 1000);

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
end $$;
