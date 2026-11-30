-- Rejecting a claim is a judgment of its approval (PRODUCT.md §9.4:
-- approvals, permissions, history).
--
-- Confirming and rejecting a claim waiting in its type's approval are the
-- two sides of one judgment, so the same people make both. Until now only
-- confirming was bound to the step: anyone in the Space, an AI included,
-- could take a waiting claim out of the approval by reversing it.
--
-- 1. A reversal of a claim whose type has an approval and that is not yet
--    confirmed (its last step not taken) is a rejection at the step the
--    claim waits at — the next step of its route after the last one
--    confirmed, as a confirmation would take. Only that step's people may
--    make it, an AI only when the step lets one (ai: true) and on the
--    authority of one of them, and it carries a reason (note). The record
--    keeps the judgment in evidence.rejection (approval, step, its place on
--    the route, label), as a confirmation keeps its step. A reversal of a
--    confirmed claim, or of a claim of a type with no approval, stays as
--    it was.
-- 2. A correction (a reversal and the new claim restating it, in one
--    write) keeps the claim in the approval: its new claim waits there in
--    turn. Its reversal says so (evidence.corrects) and is not a rejection;
--    a constraint checked when the write commits refuses one whose new
--    claim did not follow, so the mark cannot stand in for a rejection.
--
-- A guard of its own, run after the checks of 20270209090000 and the
-- closed-period guard (triggers run in name order), so those stay as they
-- are. Guarded: preview branches replay this on an empty database.

do $$
begin
  if to_regclass('public.sustainment_records') is null
     or to_regclass('public.sustainment_functions') is null
     or to_regnamespace('alcon_internal') is null
     or to_regprocedure('alcon_internal.sustainment_step_people(uuid, jsonb)') is null
     or to_regprocedure('alcon_internal.sustainment_claim_route(jsonb, smallint[])') is null
     or to_regprocedure('alcon_internal.sustainment_approval_of(jsonb, text)') is null then
    raise notice 'sustainment_rejections skipped: the ledger or its approvals not present'; return;
  end if;

  -- A reversal keeps evidence too: the judgment it was, or a correction's mark.
  execute 'alter table public.sustainment_records add column if not exists evidence jsonb';
  execute 'alter table public.sustainment_records drop constraint if exists sustainment_records_evidence_shape';
  execute $sql$alter table public.sustainment_records add constraint sustainment_records_evidence_shape
    check (evidence is null or (action in ('assert', 'reverse') and jsonb_typeof(evidence) = 'object' and octet_length(evidence::text) <= 20000))$sql$;

  -- 1. A reversal of a claim waiting in its approval is that step's judgment.
  execute $sql$
    create or replace function alcon_internal.sustainment_record_rejection_guard()
    returns trigger language plpgsql security definer set search_path = public as $f$
    declare
      v_fn record;
      v_type text;
      v_claim_route smallint[];
      v_approval jsonb;
      v_route smallint[];
      v_last integer;
      v_next integer;
      v_step jsonb;
    begin
      if new.action <> 'reverse' or new.target_id is null then
        return new;
      end if;
      -- Only the kernel says a reversal was a rejection.
      if new.evidence is not null then
        new.evidence := nullif(new.evidence - 'rejection', '{}'::jsonb);
      end if;
      -- The check before this one locked the claim, so its steps stand.
      select r.type_key, r.route into v_type, v_claim_route
        from public.sustainment_records r where r.id = new.target_id and r.action = 'assert';
      if v_type is null then
        return new;
      end if;
      if exists (select 1 from public.sustainment_records r
                  where r.target_id = new.target_id and r.action = 'confirm' and r.final is not false) then
        return new;
      end if;
      select f.activity_space_id, f.definition into v_fn from public.sustainment_functions f where f.id = new.function_id;
      v_approval := alcon_internal.sustainment_approval_of(v_fn.definition, v_type);
      if v_approval is null then
        return new;
      end if;
      -- A correction's reversal: its new claim waits in the approval instead
      -- (checked when the write commits, below).
      if coalesce(new.evidence->'corrects', 'false'::jsonb) = 'true'::jsonb then
        return new;
      end if;

      select coalesce(max(coalesce(r.step, 1)), 0) into v_last from public.sustainment_records r
       where r.target_id = new.target_id and r.action = 'confirm';
      v_route := alcon_internal.sustainment_claim_route(v_approval, v_claim_route);
      select min(n) into v_next from unnest(v_route) as u(n) where n > v_last;
      if v_next is null then
        -- Past the route's last step (the approval was published again with
        -- fewer steps): its last step's people finish it, as they confirm it.
        v_next := v_route[array_length(v_route, 1)];
      end if;
      v_step := v_approval->'steps'->(v_next - 1);
      if new.source = 'ai' and coalesce(v_step->'ai', 'false'::jsonb) <> 'true'::jsonb then
        raise exception 'Step % of approval "%" is decided by a person, not an AI; the claim waiting there is rejected only by its people.', v_next, v_approval->>'key'
          using errcode = '42501';
      elsif new.recorded_by is null or not exists (
        select 1 from alcon_internal.sustainment_step_people(v_fn.activity_space_id, v_step) as p(user_id)
         where p.user_id = new.recorded_by
      ) then
        raise exception 'You are not one of the people who decide step % of approval "%"; the claim waiting there is rejected only by them.', v_next, v_approval->>'key'
          using errcode = '42501';
      elsif btrim(coalesce(new.note, '')) = '' then
        raise exception 'Rejecting the claim at step % of approval "%" needs a reason (note).', v_next, v_approval->>'key'
          using errcode = '23514';
      end if;
      new.evidence := coalesce(new.evidence, '{}'::jsonb) || jsonb_build_object('rejection', jsonb_strip_nulls(jsonb_build_object(
        'approval', v_approval->>'key',
        'step', v_next,
        'at', (select count(*) from unnest(v_route) as u(n) where n <= v_next),
        'of', array_length(v_route, 1),
        'label', nullif(v_step->>'label', ''))));
      return new;
    end
    $f$
  $sql$;
  execute 'revoke all on function alcon_internal.sustainment_record_rejection_guard() from public';
  execute 'drop trigger if exists sustainment_records_rejection_guard on public.sustainment_records';
  execute $sql$create trigger sustainment_records_rejection_guard before insert on public.sustainment_records
    for each row execute function alcon_internal.sustainment_record_rejection_guard()$sql$;

  -- 2. A reversal marked as a correction is followed by its new claim.
  execute $sql$
    create or replace function alcon_internal.sustainment_record_correction_check()
    returns trigger language plpgsql security definer set search_path = public as $f$
    begin
      if not exists (select 1 from public.sustainment_records r
                      where r.target_id = new.target_id and r.action = 'assert' and r.seq > new.seq) then
        raise exception 'A correction restates the claim it reverses; no new claim followed the reversal.'
          using errcode = '23514';
      end if;
      return null;
    end
    $f$
  $sql$;
  execute 'revoke all on function alcon_internal.sustainment_record_correction_check() from public';
  execute 'drop trigger if exists sustainment_records_correction_check on public.sustainment_records';
  execute $sql$create constraint trigger sustainment_records_correction_check after insert on public.sustainment_records
    deferrable initially deferred for each row
    when (new.action = 'reverse' and new.evidence->'corrects' = 'true'::jsonb)
    execute function alcon_internal.sustainment_record_correction_check()$sql$;
end $$;
