-- Who confirms a step, read from the claim; hand-overs for a while
-- (PRODUCT.md §9.4: approvals).
--
-- 1. A step of a definition's approval may name its person through the
--    claim (`assignee`: a path through the claim's references to a worker
--    field, `employee.team_lead`). When the step is confirmed, the kernel
--    follows each reference to the record now standing in its line (as the
--    ledger's lookup does: ledgerLookup in sustainmentLedger.ts), which must
--    be confirmed, reads the Worker id at the end and takes that Worker's
--    person in the Space. The step's people are its role and Workers
--    (20270206090000) and that one, unless it is whoever stated the claim:
--    the claim's fields are their word, so they never name its checker.
-- 2. A definition may declare delegations: records of a type saying who
--    hands over (`from`), to whom (`to`) and for which days (`valid_from`
--    to `valid_to`). A confirmation from someone the step does not name
--    goes in when a confirmed, standing record of such a type hands over to
--    them from someone the step names, and the day the confirmation is
--    recorded, read in the delegation's time zone (UTC when it gives none
--    or one Postgres does not know), falls in its days. The confirmation
--    then keeps whom it was made for (`on_behalf_of`) and the hand-over
--    (`delegation_id`); the kernel sets both, whatever the insert passes.
--    Someone who confirmed an earlier step, or for whom one was confirmed,
--    takes no later step of the claim in either role, and no hand-over
--    lets whoever stated the claim confirm it.
-- 3. The Inbox asks the step's people, its assignee among them, and those
--    a hand-over holding today lets confirm in their place.
--
-- Guarded: preview branches replay this on an empty database.

do $$
begin
  if to_regclass('public.sustainment_records') is null
     or to_regclass('public.sustainment_functions') is null
     or to_regclass('public.sustainments') is null
     or to_regclass('public.activity_space_members') is null
     or to_regclass('public.workers') is null
     or to_regclass('public.notifications') is null
     or to_regnamespace('alcon_internal') is null
     or to_regprocedure('alcon_internal.sustainment_step_people(uuid, jsonb)') is null
     or to_regprocedure('alcon_internal.sustainment_approval_of(jsonb, text)') is null
     or to_regprocedure('alcon_internal.sustainment_claim_route(jsonb, smallint[])') is null then
    raise notice 'sustainment_step_assignees skipped: the ledger or its approvals not present'; return;
  end if;

  -- 2. What a confirmation made in someone's place keeps.
  execute 'alter table public.sustainment_records add column if not exists on_behalf_of uuid';
  execute 'alter table public.sustainment_records add column if not exists delegation_id uuid references public.sustainment_records(id)';
  if not exists (select 1 from pg_constraint where conname = 'sustainment_records_on_behalf_shape') then
    execute $sql$alter table public.sustainment_records add constraint sustainment_records_on_behalf_shape
      check ((on_behalf_of is null and delegation_id is null)
          or (action = 'confirm' and on_behalf_of is not null and delegation_id is not null))$sql$;
  end if;

  -- A day written yyyy-MM-dd, or null.
  execute $sql$
    create or replace function alcon_internal.sustainment_day(p_text text)
    returns date language plpgsql immutable set search_path = public as $f$
    begin
      if p_text is null or p_text !~ '^\d{4}-\d{2}-\d{2}$' then return null; end if;
      return p_text::date;
    exception when others then
      return null;
    end
    $f$
  $sql$;
  execute 'revoke all on function alcon_internal.sustainment_day(text) from public';

  -- The line through a claim goes on: it stands, or a restatement recorded
  -- after its reversal (a correction) carries on (claimViews' carriesOn).
  execute $sql$
    create or replace function alcon_internal.sustainment_line_carries_on(p_id uuid, p_depth integer default 0)
    returns boolean language plpgsql stable security definer set search_path = public as $f$
    declare
      v_rev bigint;
    begin
      if p_depth > 64 then return false; end if;
      select min(r.seq) into v_rev from public.sustainment_records r where r.target_id = p_id and r.action = 'reverse';
      if v_rev is null then return true; end if;
      return exists (
        select 1 from public.sustainment_records y
         where y.target_id = p_id and y.action = 'assert' and y.seq > v_rev
           and alcon_internal.sustainment_line_carries_on(y.id, p_depth + 1));
    end
    $f$
  $sql$;
  execute 'revoke all on function alcon_internal.sustainment_line_carries_on(uuid, integer) from public';

  -- A claim is what the ledger now says about its thing (claimViews'
  -- current): not reversed, not restated by a line that goes on, and not
  -- left behind by a reversal of a claim above it.
  execute $sql$
    create or replace function alcon_internal.sustainment_record_current(p_id uuid)
    returns boolean language plpgsql stable security definer set search_path = public as $f$
    declare
      v_seq bigint;
      v_target uuid;
      v_action text;
      v_up uuid;
      v_up_seq bigint;
      v_up_target uuid;
      v_rev bigint;
      v_hops integer := 0;
    begin
      select r.seq, r.target_id, r.action into v_seq, v_target, v_action from public.sustainment_records r where r.id = p_id;
      if v_seq is null or v_action <> 'assert' then return false; end if;
      if exists (select 1 from public.sustainment_records x where x.target_id = p_id and x.action = 'reverse') then return false; end if;
      if exists (select 1 from public.sustainment_records b
                  where b.target_id = p_id and b.action = 'assert' and alcon_internal.sustainment_line_carries_on(b.id)) then
        return false;
      end if;
      while v_target is not null and v_hops < 64 loop
        v_up := null;
        select r.id, r.seq, r.target_id into v_up, v_up_seq, v_up_target from public.sustainment_records r where r.id = v_target;
        exit when v_up is null;
        select min(x.seq) into v_rev from public.sustainment_records x where x.target_id = v_up and x.action = 'reverse';
        if v_rev is not null and v_seq <= v_rev then return false; end if;
        v_seq := v_up_seq;
        v_target := v_up_target;
        v_hops := v_hops + 1;
      end loop;
      return true;
    end
    $f$
  $sql$;
  execute 'revoke all on function alcon_internal.sustainment_record_current(uuid) from public';

  -- The claim now standing in the line of a record a reference points at,
  -- or null (ledgerLookup's record): the first current claim met going
  -- down its restatements.
  execute $sql$
    create or replace function alcon_internal.sustainment_standing(p_id uuid)
    returns uuid language plpgsql stable security definer set search_path = public as $f$
    declare
      v_queue uuid[] := array[p_id];
      v_seen uuid[] := '{}';
      v_id uuid;
      v_steps integer := 0;
    begin
      while cardinality(v_queue) > 0 and v_steps < 256 loop
        v_id := v_queue[1];
        v_queue := v_queue[2:];
        v_steps := v_steps + 1;
        continue when v_id = any(v_seen);
        v_seen := v_seen || v_id;
        if alcon_internal.sustainment_record_current(v_id) then return v_id; end if;
        v_queue := v_queue || coalesce((select array_agg(r.id order by r.seq) from public.sustainment_records r
                                         where r.target_id = v_id and r.action = 'assert'), '{}'::uuid[]);
      end loop;
      return null;
    end
    $f$
  $sql$;
  execute 'revoke all on function alcon_internal.sustainment_standing(uuid) from public';

  -- 1. The person a step's assignee names for a claim of p_type with
  -- p_fields (approvalAssignee in definition.ts), or null.
  execute $sql$
    create or replace function alcon_internal.sustainment_assignee_user(
      p_function uuid, p_space uuid, p_definition jsonb, p_type text, p_fields jsonb, p_path text)
    returns uuid language plpgsql stable security definer set search_path = public as $f$
    declare
      v_parts text[];
      v_type text := p_type;
      v_fields jsonb := p_fields;
      v_field jsonb;
      v_id uuid;
      v_next jsonb;
      v_worker text;
    begin
      if p_path is null or btrim(p_path) = '' then return null; end if;
      v_parts := string_to_array(btrim(p_path), '.');
      if cardinality(v_parts) > 4 then return null; end if;
      for i in 1 .. cardinality(v_parts) loop
        v_field := null;
        select f.value into v_field
          from jsonb_array_elements(coalesce(p_definition->'types', '[]'::jsonb)) as t(value),
               jsonb_array_elements(case when jsonb_typeof(t.value->'fields') = 'array' then t.value->'fields' else '[]'::jsonb end) as f(value)
         where t.value->>'key' = v_type and f.value->>'key' = v_parts[i]
         limit 1;
        if v_field is null or v_fields is null then return null; end if;
        if i = cardinality(v_parts) then
          if v_field->>'type' is distinct from 'worker' then return null; end if;
          v_worker := lower(v_fields->>v_parts[i]);
        else
          if v_field->>'type' is distinct from 'ref' then return null; end if;
          if coalesce(v_fields->>v_parts[i], '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then return null; end if;
          v_id := alcon_internal.sustainment_standing((v_fields->>v_parts[i])::uuid);
          v_next := null;
          -- Only a confirmed record names anyone: an unconfirmed one (or an
          -- unconfirmed restatement standing over a confirmed one) is only
          -- someone's claim about who decides.
          select r.fields into v_next from public.sustainment_records r
           where r.id = v_id and r.function_id = p_function and r.type_key = v_field->>'ref'
             and exists (select 1 from public.sustainment_records c
                          where c.target_id = r.id and c.action = 'confirm' and c.final is not false);
          v_fields := v_next;
          v_type := v_field->>'ref';
        end if;
      end loop;
      if coalesce(v_worker, '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then return null; end if;
      return (select m.user_id from public.workers w
                join public.activity_space_members m on m.activity_space_id = p_space and m.user_id = w.user_id
               where w.id = v_worker::uuid limit 1);
    end
    $f$
  $sql$;
  execute 'revoke all on function alcon_internal.sustainment_assignee_user(uuid, uuid, jsonb, text, jsonb, text) from public';

  -- The people who confirm a step of one claim: its role and Workers, and
  -- the person its assignee names for that claim, unless that is whoever
  -- stated the claim (p_claimant): the claim's own fields are the
  -- claimant's word, so they never name the claimant as its checker.
  execute $sql$
    create or replace function alcon_internal.sustainment_claim_step_people(
      p_function uuid, p_space uuid, p_definition jsonb, p_type text, p_fields jsonb, p_step jsonb, p_claimant uuid)
    returns setof uuid language sql stable security definer set search_path = public as $f$
      select p.user_id from alcon_internal.sustainment_step_people(p_space, p_step) as p(user_id)
      union
      select a.user_id from (
        select alcon_internal.sustainment_assignee_user(p_function, p_space, p_definition, p_type, p_fields, p_step->>'assignee') as user_id
      ) as a
       where jsonb_typeof(p_step->'assignee') = 'string' and a.user_id is not null
         and a.user_id is distinct from p_claimant
    $f$
  $sql$;
  execute 'revoke all on function alcon_internal.sustainment_claim_step_people(uuid, uuid, jsonb, text, jsonb, jsonb, uuid) from public';

  -- 2. The hand-overs of the definition's delegations that let someone
  -- confirm in the place of one of p_people at p_at: confirmed, standing
  -- records whose days hold that day in the delegation's time zone. With
  -- p_user, only those handing over to that person; the latest first.
  execute $sql$
    create or replace function alcon_internal.sustainment_hand_overs(
      p_function uuid, p_space uuid, p_definition jsonb, p_people uuid[], p_user uuid, p_at timestamptz)
    returns table (delegation_id uuid, on_behalf_of uuid, user_id uuid)
    language plpgsql stable security definer set search_path = public as $f$
    declare
      v_d jsonb;
      v_zone text;
      v_day date;
    begin
      for v_d in select d.value from jsonb_array_elements(
          case when jsonb_typeof(p_definition->'delegations') = 'array' then p_definition->'delegations' else '[]'::jsonb end) as d(value)
      loop
        v_zone := coalesce(nullif(btrim(v_d->>'timezone'), ''), 'UTC');
        if not exists (select 1 from pg_timezone_names z where z.name = v_zone) then v_zone := 'UTC'; end if;
        v_day := (p_at at time zone v_zone)::date;
        return query
          select r.id, fm.user_id, tm.user_id
            from public.sustainment_records r
            join public.workers fw on fw.id::text = lower(r.fields->>(v_d->>'from'))
            join public.activity_space_members fm on fm.activity_space_id = p_space and fm.user_id = fw.user_id
            join public.workers tw on tw.id::text = lower(r.fields->>(v_d->>'to'))
            join public.activity_space_members tm on tm.activity_space_id = p_space and tm.user_id = tw.user_id
           where r.function_id = p_function and r.action = 'assert' and r.type_key = v_d->>'type'
             and fm.user_id = any(p_people)
             and tm.user_id is distinct from fm.user_id
             and (p_user is null or tm.user_id = p_user)
             and v_day between alcon_internal.sustainment_day(r.fields->>(v_d->>'valid_from'))
                           and alcon_internal.sustainment_day(r.fields->>(v_d->>'valid_to'))
             and exists (select 1 from public.sustainment_records c
                          where c.target_id = r.id and c.action = 'confirm' and c.final is not false)
             and alcon_internal.sustainment_record_current(r.id)
           order by r.seq desc;
      end loop;
    end
    $f$
  $sql$;
  execute 'revoke all on function alcon_internal.sustainment_hand_overs(uuid, uuid, jsonb, uuid[], uuid, timestamptz) from public';

  -- The checks every insert passes (20270209090000), with the step's
  -- assignee and the hand-overs.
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
      v_target_fields jsonb;
      v_target_by uuid;
      v_approval jsonb;
      v_route smallint[];
      v_last integer;
      v_next integer;
      v_step jsonb;
      v_people uuid[];
      v_done uuid[];
      v_hand_over uuid;
      v_for uuid;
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
      -- Only the kernel says a confirmation was made in someone's place.
      new.on_behalf_of := null;
      new.delegation_id := null;

      if new.target_id is not null then
        select r.id, r.function_id, r.action, r.type_key, r.route, r.fields, r.recorded_by
          into v_target_id, v_target_function, v_target_action, v_target_type, v_target_route, v_target_fields, v_target_by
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
            -- so it too must be working for someone the step names, or
            -- someone a hand-over lets confirm in their place.
            if new.source = 'ai' and coalesce(v_step->'ai', 'false'::jsonb) <> 'true'::jsonb then
              raise exception 'Step % of approval "%" is confirmed by a person, not an AI.', v_next, v_approval->>'key'
                using errcode = '42501';
            end if;
            if new.recorded_by is null then
              raise exception 'You are not one of the people who confirm step % of approval "%".', v_next, v_approval->>'key'
                using errcode = '42501';
            end if;
            v_people := array(select p.user_id from alcon_internal.sustainment_claim_step_people(
              v_fn.id, v_fn.activity_space_id, v_fn.definition, v_target_type, v_target_fields, v_step, v_target_by) as p(user_id)
              where p.user_id is not null);
            -- Whoever confirmed an earlier step, or had one confirmed in
            -- their place, takes no later one; nor does anyone in their place.
            v_done := array(select u.user_id from public.sustainment_records r,
                                   lateral (values (r.recorded_by), (r.on_behalf_of)) as u(user_id)
                             where r.target_id = new.target_id and r.action = 'confirm' and u.user_id is not null);
            -- coalesce: a comparison that comes out null is no match, never a pass.
            if not coalesce(new.recorded_by = any(v_people), false) then
              -- No hand-over lets whoever stated the claim check it.
              if new.recorded_by is not distinct from v_target_by then
                raise exception 'You are not one of the people who confirm step % of approval "%".', v_next, v_approval->>'key'
                  using errcode = '42501';
              end if;
              select h.delegation_id, h.on_behalf_of into v_hand_over, v_for
                from alcon_internal.sustainment_hand_overs(v_fn.id, v_fn.activity_space_id, v_fn.definition,
                       array(select x from unnest(v_people) as x where not (x = any(v_done))), new.recorded_by, new.recorded_at) as h
               limit 1;
              if v_hand_over is null then
                raise exception 'You are not one of the people who confirm step % of approval "%".', v_next, v_approval->>'key'
                  using errcode = '42501';
              end if;
              new.on_behalf_of := v_for;
              new.delegation_id := v_hand_over;
            end if;
            -- Steps are there so that more than one person looks; an AI
            -- confirms on someone's authority and a hand-over in someone's
            -- place, so each counts as both people.
            if coalesce(new.recorded_by = any(v_done), false) or coalesce(new.on_behalf_of = any(v_done), false) then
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

  -- 3. The Inbox (20270209090000), asking the step's people for this claim
  -- and whoever a hand-over holding today lets confirm in their place.
  execute $sql$
    create or replace function alcon_internal.sustainment_record_notify()
    returns trigger language plpgsql security definer set search_path = public as $f$
    declare
      v_fn record;
      v_claim uuid;
      v_type_key text;
      v_claim_route smallint[];
      v_claim_fields jsonb;
      v_claim_by uuid;
      v_done uuid[];
      v_approval jsonb;
      v_route smallint[];
      v_after integer;
      v_next integer;
      v_at integer;
      v_step jsonb;
      v_people uuid[];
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
        v_claim_fields := new.fields;
        v_claim_by := new.recorded_by;
        v_after := 0;
      elsif new.action = 'confirm' and new.final is false then
        v_claim := new.target_id;
        select r.type_key, r.route, r.fields, r.recorded_by into v_type_key, v_claim_route, v_claim_fields, v_claim_by
          from public.sustainment_records r where r.id = new.target_id;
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

      -- Whoever confirmed an earlier step, or had one confirmed in their
      -- place, is not asked, and neither is anyone in their place.
      v_done := array(select u.user_id from public.sustainment_records r,
                             lateral (values (r.recorded_by), (r.on_behalf_of)) as u(user_id)
                       where r.target_id = v_claim and r.action = 'confirm' and u.user_id is not null);
      v_people := array(select p.user_id from alcon_internal.sustainment_claim_step_people(
        new.function_id, new.activity_space_id, v_fn.definition, v_type_key, v_claim_fields, v_step, v_claim_by) as p(user_id)
        where p.user_id is not null and not (p.user_id = any(v_done)));

      -- A person is not asked about a claim they just stated themselves;
      -- what an AI or an intake brought in is asked of everyone the step names.
      insert into public.notifications (recipient_id, actor_name, kind, sustainment_record_id, title, body)
      select p.user_id, coalesce(left(new.agent, 200), 'Clayware'), 'sustainment_review', v_claim, v_title, v_body
        from (
          select unnest(v_people) as user_id
          union
          select h.user_id from alcon_internal.sustainment_hand_overs(
            new.function_id, new.activity_space_id, v_fn.definition, v_people, null, clock_timestamp()) as h
           where h.user_id is distinct from v_claim_by
        ) as p
       where p.user_id is not null
         and not (new.action = 'assert' and new.source = 'person' and p.user_id is not distinct from new.recorded_by)
         and not (p.user_id = any(v_done));
      return null;
    end
    $f$
  $sql$;
  execute 'revoke all on function alcon_internal.sustainment_record_notify() from public';
end $$;
