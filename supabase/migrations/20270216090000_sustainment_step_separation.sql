-- Separating who states a claim from who approves it (PRODUCT.md §9.4:
-- approvals, permissions).
--
-- A step of an approval names who may confirm it (role, workers, ai). A
-- company's rule that the person who put a payment, an adjustment or a
-- correction forward cannot approve it was not expressible: when that
-- person is among the step's people, they confirmed their own claim.
--
-- 1. A step may carry `not_by: ["claimant"]`. A confirmation of that step
--    by the claim's claimant — whoever recorded the claim (recorded_by:
--    the person, or the person Clay or an intake recorded it for; a
--    proposed correction's claimant is whoever proposed it) — is refused,
--    an AI's included, since it confirms on that person's authority. A
--    claim recorded for nobody has no claimant to keep out.
-- 2. The Inbox does not ask the claimant to confirm such a step.
--
-- A guard of its own, run after the checks of 20270209090000 (triggers run
-- in name order), which set recorded_by and the step being confirmed.
-- Guarded: preview branches replay this on an empty database.

do $$
begin
  if to_regclass('public.sustainment_records') is null
     or to_regclass('public.sustainment_functions') is null
     or to_regclass('public.sustainments') is null
     or to_regclass('public.notifications') is null
     or to_regnamespace('alcon_internal') is null
     or to_regprocedure('alcon_internal.sustainment_step_people(uuid, jsonb)') is null
     or to_regprocedure('alcon_internal.sustainment_claim_route(jsonb, smallint[])') is null
     or to_regprocedure('alcon_internal.sustainment_approval_of(jsonb, text)') is null
     or to_regprocedure('alcon_internal.sustainment_record_notify()') is null then
    raise notice 'sustainment_step_separation skipped: the ledger or its approval routes not present'; return;
  end if;

  -- 1. The claimant does not confirm a step that keeps them out.
  execute $sql$
    create or replace function alcon_internal.sustainment_record_separation_guard()
    returns trigger language plpgsql security definer set search_path = public as $f$
    declare
      v_type text;
      v_claim_route smallint[];
      v_claimant uuid;
      v_definition jsonb;
      v_approval jsonb;
      v_route smallint[];
      v_last integer;
      v_next integer;
      v_step jsonb;
    begin
      if new.action <> 'confirm' or new.target_id is null or new.recorded_by is null then
        return new;
      end if;
      -- The check before this one locked the claim, so its steps stand.
      select r.type_key, r.route, r.recorded_by into v_type, v_claim_route, v_claimant
        from public.sustainment_records r where r.id = new.target_id and r.action = 'assert';
      if v_type is null or v_claimant is null or v_claimant <> new.recorded_by then
        return new;
      end if;
      select f.definition into v_definition from public.sustainment_functions f where f.id = new.function_id;
      v_approval := alcon_internal.sustainment_approval_of(v_definition, v_type);
      if v_approval is null then
        return new;
      end if;
      -- The step this confirmation takes, as the check worked it out.
      select coalesce(max(coalesce(r.step, 1)), 0) into v_last from public.sustainment_records r
       where r.target_id = new.target_id and r.action = 'confirm';
      v_route := alcon_internal.sustainment_claim_route(v_approval, v_claim_route);
      select min(n) into v_next from unnest(v_route) as u(n) where n > v_last;
      if v_next is null then
        v_next := v_route[array_length(v_route, 1)];
      end if;
      v_step := v_approval->'steps'->(v_next - 1);
      if coalesce(jsonb_typeof(v_step->'not_by') = 'array' and v_step->'not_by' ? 'claimant', false) then
        raise exception 'You stated this claim; step % of approval "%" is confirmed by someone other than who stated it.', v_next, v_approval->>'key'
          using errcode = '42501';
      end if;
      return new;
    end
    $f$
  $sql$;
  execute 'revoke all on function alcon_internal.sustainment_record_separation_guard() from public';
  execute 'drop trigger if exists sustainment_records_separation_guard on public.sustainment_records';
  execute $sql$create trigger sustainment_records_separation_guard before insert on public.sustainment_records
    for each row execute function alcon_internal.sustainment_record_separation_guard()$sql$;

  -- 2. The Inbox (20270209090000), not asking the claimant at such a step.
  execute $sql$
    create or replace function alcon_internal.sustainment_record_notify()
    returns trigger language plpgsql security definer set search_path = public as $f$
    declare
      v_fn record;
      v_claim uuid;
      v_type_key text;
      v_claim_route smallint[];
      v_claimant uuid;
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
        v_claimant := new.recorded_by;
        v_after := 0;
      elsif new.action = 'confirm' and new.final is false then
        v_claim := new.target_id;
        select r.type_key, r.route, r.recorded_by into v_type_key, v_claim_route, v_claimant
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

      -- A person is not asked about a claim they just stated themselves;
      -- what an AI or an intake brought in is asked of everyone the step names.
      insert into public.notifications (recipient_id, actor_name, kind, sustainment_record_id, title, body)
      select p.user_id, coalesce(left(new.agent, 200), 'Clayware'), 'sustainment_review', v_claim, v_title, v_body
        from (select distinct user_id from alcon_internal.sustainment_step_people(new.activity_space_id, v_step) as q(user_id)) as p
       where p.user_id is not null
         and not (new.action = 'assert' and new.source = 'person' and p.user_id is not distinct from new.recorded_by)
         -- A step that keeps the claimant out does not ask them, whoever brought the claim in.
         -- (coalesce: a step without not_by reads null here, which would
         -- otherwise leave everyone out.)
         and not coalesce(jsonb_typeof(v_step->'not_by') = 'array' and v_step->'not_by' ? 'claimant'
                          and p.user_id = v_claimant, false)
         -- Whoever confirmed an earlier step cannot confirm this one.
         and not exists (select 1 from public.sustainment_records r
                          where r.target_id = v_claim and r.action = 'confirm' and r.recorded_by = p.user_id);
      return null;
    end
    $f$
  $sql$;
  execute 'revoke all on function alcon_internal.sustainment_record_notify() from public';
end $$;
