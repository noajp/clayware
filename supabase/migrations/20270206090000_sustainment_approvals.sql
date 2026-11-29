-- The confirming flow of a Sustainment's ledger (PRODUCT.md §9.2: people
-- meet a Sustainment only in the Inbox; §9.4: approvals).
--
-- A function's definition may give a type an approval (definition.ts,
-- `approvals`): the steps a claim of that type is confirmed in, each naming
-- who may confirm it — the Space's owners or members (`role`), named
-- Workers (`workers`), and whether Clay may confirm it itself (`ai`).
--
-- 1. A confirmation is one step. sustainment_records gains `step` (which
--    step it confirmed) and `final` (it was the last, so the claim is now
--    confirmed). The check takes the next step itself, under the lock on
--    the claim, so two people confirming at once cannot both take one
--    step; the unique index on (claim, step) holds it besides. A type with
--    no approval keeps one confirmation by any member, as before.
-- 2. Who may confirm a step is held for every writer: a confirmation must
--    come from someone the step names, or an AI working on that person's
--    authority (source ai) at a step the definition gives to Clay. A
--    person who confirmed one step, themselves or through their AI, does
--    not confirm another.
--    The refusal says so in words the screen and the tools translate.
-- 3. When a claim of an approved type comes in, or a step of it is
--    confirmed, the next step's people get a 'sustainment_review'
--    notification: the heading and the claim's id only, the content stays
--    in the Sustainment. Once the step is confirmed, the claim cancelled
--    or restated, what was waiting on people for it is marked read.
--
-- Guarded: preview branches replay this on an empty database.

do $$
begin
  if to_regclass('public.sustainment_records') is null
     or to_regclass('public.sustainment_functions') is null
     or to_regclass('public.activity_space_members') is null
     or to_regclass('public.workers') is null
     or to_regclass('public.notifications') is null
     or to_regnamespace('alcon_internal') is null then
    raise notice 'sustainment_approvals skipped: the ledger, members, workers or notifications not present'; return;
  end if;

  -- 1. The step a confirmation took.
  execute 'alter table public.sustainment_records add column if not exists step smallint';
  execute 'alter table public.sustainment_records add column if not exists final boolean';
  if not exists (select 1 from pg_constraint where conname = 'sustainment_records_step_shape') then
    execute $sql$alter table public.sustainment_records add constraint sustainment_records_step_shape
      check ((action = 'confirm' or (step is null and final is null)) and (step is null or step >= 1))$sql$;
  end if;
  execute $sql$create unique index if not exists sustainment_records_confirm_step_once
    on public.sustainment_records (target_id, coalesce(step, 1)) where action = 'confirm'$sql$;
  execute 'drop index if exists public.sustainment_records_confirm_once';

  -- The people one step names, among the Space's members.
  execute $sql$
    create or replace function alcon_internal.sustainment_step_people(p_space uuid, p_step jsonb)
    returns setof uuid language sql stable security definer set search_path = public as $f$
      select m.user_id from public.activity_space_members m
       where m.activity_space_id = p_space
         and ((p_step->>'role' = 'member' and m.role <> 'viewer') or (p_step->>'role' = 'owner' and m.role = 'owner'))
      union
      select m.user_id from public.workers w
        join public.activity_space_members m on m.activity_space_id = p_space and m.user_id = w.user_id
       where jsonb_typeof(p_step->'workers') = 'array'
         and w.id::text in (select jsonb_array_elements_text(p_step->'workers'))
    $f$
  $sql$;
  execute 'revoke all on function alcon_internal.sustainment_step_people(uuid, jsonb) from public';

  -- The approval of a type in a definition, or null.
  execute $sql$
    create or replace function alcon_internal.sustainment_approval_of(p_definition jsonb, p_type text)
    returns jsonb language sql immutable set search_path = public as $f$
      select a.value from jsonb_array_elements(
          case when jsonb_typeof(p_definition->'approvals') = 'array' then p_definition->'approvals' else '[]'::jsonb end) as a(value)
       where a.value->>'type' = p_type
         and jsonb_typeof(a.value->'steps') = 'array' and jsonb_array_length(a.value->'steps') > 0
       limit 1
    $f$
  $sql$;
  execute 'revoke all on function alcon_internal.sustainment_approval_of(jsonb, text) from public';

  -- 2. The checks every insert passes (20270127090000), with the steps.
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
      v_approval jsonb;
      v_steps integer;
      v_done integer;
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
        select r.id, r.function_id, r.action, r.type_key into v_target_id, v_target_function, v_target_action, v_target_type
          from public.sustainment_records r where r.id = new.target_id for update;
        if v_target_id is null or v_target_function <> new.function_id or v_target_action <> 'assert' then
          raise exception 'The target is not a claim of this function.' using errcode = '23514';
        end if;
      end if;

      if new.action = 'assert' then
        new.step := null;
        new.final := null;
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
        if new.action = 'reverse' then
          new.step := null;
          new.final := null;
        else
          -- The claim is locked above, so the steps taken so far stand
          -- while this one is decided.
          select count(*) into v_done from public.sustainment_records r
           where r.target_id = new.target_id and r.action = 'confirm';
          if exists (select 1 from public.sustainment_records r
                      where r.target_id = new.target_id and r.action = 'confirm' and r.final is not false) then
            raise exception 'The claim is already confirmed.' using errcode = '23514';
          end if;
          v_approval := alcon_internal.sustainment_approval_of(v_fn.definition, v_target_type);
          if v_approval is null then
            -- No approval (or one taken out after a step was confirmed):
            -- the next confirmation, by any member, is the last.
            new.step := v_done + 1;
            new.final := true;
          else
            -- A claim part-way through when the approval was published
            -- again with fewer steps finishes at its last step.
            v_steps := jsonb_array_length(v_approval->'steps');
            v_step := v_approval->'steps'->least(v_done, v_steps - 1);
            new.step := v_done + 1;
            new.final := (v_done + 1 >= v_steps);
            -- An AI confirms on the authority of the person it works for,
            -- so it too must be working for someone the step names.
            if new.source = 'ai' and coalesce(v_step->'ai', 'false'::jsonb) <> 'true'::jsonb then
              raise exception 'Step % of approval "%" is confirmed by a person, not an AI.', v_done + 1, v_approval->>'key'
                using errcode = '42501';
            elsif new.recorded_by is null or not exists (
              select 1 from alcon_internal.sustainment_step_people(v_fn.activity_space_id, v_step) as p(user_id)
               where p.user_id = new.recorded_by
            ) then
              raise exception 'You are not one of the people who confirm step % of approval "%".', v_done + 1, v_approval->>'key'
                using errcode = '42501';
            elsif exists (
              select 1 from public.sustainment_records r
               where r.target_id = new.target_id and r.action = 'confirm'
                 and r.recorded_by = new.recorded_by
            ) then
              -- Steps are there so that more than one person looks; an AI
              -- confirms on someone's authority, so it counts as them.
              raise exception 'You confirmed an earlier step of this claim; step % of approval "%" is someone else''s.', v_done + 1, v_approval->>'key'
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

  -- 3. The Inbox.
  execute 'alter table public.notifications add column if not exists sustainment_record_id uuid references public.sustainment_records(id) on delete set null';
  execute 'create index if not exists notifications_sustainment_record_idx on public.notifications (sustainment_record_id) where sustainment_record_id is not null';
  execute 'alter table public.notifications drop constraint if exists notifications_kind_check';
  execute 'alter table public.notifications add constraint notifications_kind_check check (kind = any (array['
    || '''mention'', ''assigned'', ''comment'', ''status_change'', ''approval_requested'','
    || '''approval_decided'', ''due_soon'', ''review_due'', ''invite'', ''asset_announced'','
    || '''measure_missed'', ''heartbeat'', ''promotion'', ''question'', ''definition_test'','
    || '''sustainment_review'''
    || ']::text[]))';

  execute $sql$
    create or replace function alcon_internal.sustainment_record_notify()
    returns trigger language plpgsql security definer set search_path = public as $f$
    declare
      v_fn record;
      v_claim uuid;
      v_type_key text;
      v_approval jsonb;
      v_steps integer;
      v_next integer;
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
        v_next := 1;
      elsif new.action = 'confirm' and new.final is false then
        v_claim := new.target_id;
        select r.type_key into v_type_key from public.sustainment_records r where r.id = new.target_id;
        v_next := new.step + 1;
      else
        return null;
      end if;

      select f.name, f.definition, s.name as sustainment_name into v_fn
        from public.sustainment_functions f join public.sustainments s on s.id = f.sustainment_id
       where f.id = new.function_id;
      v_approval := alcon_internal.sustainment_approval_of(v_fn.definition, v_type_key);
      if v_approval is null then return null; end if;
      v_steps := jsonb_array_length(v_approval->'steps');
      if v_next > v_steps then return null; end if;
      v_step := v_approval->'steps'->(v_next - 1);

      select coalesce(nullif(t.value->>'label', ''), v_type_key) into v_type_label
        from jsonb_array_elements(coalesce(v_fn.definition->'types', '[]'::jsonb)) as t(value)
       where t.value->>'key' = v_type_key limit 1;
      v_title := left(format('確認待ち：%s・%s', v_fn.name, coalesce(v_type_label, v_type_key)), 200);
      v_body := left(format('%s の %s に、確定を待つ記録があります（段階 %s / %s%s）。機能の「確認待ち」で確定・打ち消し・訂正できます。',
        v_fn.sustainment_name, v_fn.name, v_next, v_steps,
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
  execute 'drop trigger if exists sustainment_records_notify on public.sustainment_records';
  execute 'create trigger sustainment_records_notify after insert on public.sustainment_records for each row execute function alcon_internal.sustainment_record_notify()';
end $$;
