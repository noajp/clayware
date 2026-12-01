-- Who may cancel a confirmed record (PRODUCT.md §9.4: permissions,
-- history).
--
-- Cancelling a confirmed record is a judgment, as confirming it was. A
-- claim waiting in its approval is cancelled only by the step it waits at
-- (a rejection, 20270211090000), and a confirmed record is corrected only
-- through a proposal (20270215090000), but a plain reversal of a confirmed
-- record went through for anyone in the Space, an AI included, with no
-- reason: a step that lets Clay confirm the rows an intake brings in let it
-- cancel them too, and a reversal and a new claim made the same change a
-- proposal waits for.
--
-- 1. An approval may carry `reversal` ({ label?, role?, workers?, ai?,
--    reason? }): who may cancel a confirmed claim of its type, named as a
--    step names who confirms it. A plain reversal of a claim confirmed at
--    its last step is then made only by those people, an AI only when
--    `ai` is true and on the authority of one of them, and with a reason
--    (note) when `reason` is true. The record keeps who it was for in
--    evidence.reversal (approval, label). An approval without `reversal`
--    leaves the cancelling of its confirmed claims as it was.
-- 2. The kernel's own reversal that accepts a confirmed proposal
--    (evidence.accepts, checked by the proposal guard before this one) went
--    through the proposal's approval and is left alone.
--
-- A guard of its own, run after the proposal and rejection guards and
-- before the separation guard (triggers run in name order). Guarded:
-- preview branches replay this on an empty database.

do $$
begin
  if to_regclass('public.sustainment_records') is null
     or to_regclass('public.sustainment_functions') is null
     or to_regnamespace('alcon_internal') is null
     or to_regprocedure('alcon_internal.sustainment_step_people(uuid, jsonb)') is null
     or to_regprocedure('alcon_internal.sustainment_approval_of(jsonb, text)') is null
     or to_regprocedure('alcon_internal.sustainment_record_proposal_guard()') is null then
    raise notice 'sustainment_reversal_policy skipped: the ledger or its approvals not present'; return;
  end if;

  execute $sql$
    create or replace function alcon_internal.sustainment_record_reversal_guard()
    returns trigger language plpgsql security definer set search_path = public as $f$
    declare
      v_fn record;
      v_type text;
      v_approval jsonb;
      v_who jsonb;
    begin
      if new.action <> 'reverse' or new.target_id is null then
        return new;
      end if;
      -- Only the kernel says who a cancellation was made as.
      if new.evidence is not null then
        new.evidence := nullif(new.evidence - 'reversal', '{}'::jsonb);
      end if;
      -- The proposal guard kept accepts only on the kernel's own reversal.
      if new.evidence ? 'accepts' then
        return new;
      end if;
      -- The check before this one locked the claim, so its steps stand.
      select r.type_key into v_type
        from public.sustainment_records r where r.id = new.target_id and r.action = 'assert';
      if v_type is null or not exists (
        select 1 from public.sustainment_records r
         where r.target_id = new.target_id and r.action = 'confirm' and r.final is not false
      ) then
        return new;
      end if;
      select f.activity_space_id, f.definition into v_fn from public.sustainment_functions f where f.id = new.function_id;
      v_approval := alcon_internal.sustainment_approval_of(v_fn.definition, v_type);
      v_who := v_approval->'reversal';
      if v_who is null or jsonb_typeof(v_who) <> 'object' then
        return new;
      end if;
      if new.source = 'ai' and coalesce(v_who->'ai', 'false'::jsonb) <> 'true'::jsonb then
        raise exception 'A confirmed claim of approval "%" is cancelled by a person, not an AI.', v_approval->>'key'
          using errcode = '42501';
      elsif new.recorded_by is null or not exists (
        select 1 from alcon_internal.sustainment_step_people(v_fn.activity_space_id, v_who) as p(user_id)
         where p.user_id = new.recorded_by
      ) then
        raise exception 'You are not one of the people who may cancel a confirmed claim of approval "%".', v_approval->>'key'
          using errcode = '42501';
      elsif coalesce(v_who->'reason', 'false'::jsonb) = 'true'::jsonb and btrim(coalesce(new.note, '')) = '' then
        raise exception 'Cancelling a confirmed claim of approval "%" needs a reason (note).', v_approval->>'key'
          using errcode = '23514';
      end if;
      new.evidence := coalesce(new.evidence, '{}'::jsonb) || jsonb_build_object('reversal', jsonb_strip_nulls(jsonb_build_object(
        'approval', v_approval->>'key',
        'label', nullif(v_who->>'label', ''))));
      return new;
    end
    $f$
  $sql$;
  execute 'revoke all on function alcon_internal.sustainment_record_reversal_guard() from public';
  execute 'drop trigger if exists sustainment_records_reversal_guard on public.sustainment_records';
  execute $sql$create trigger sustainment_records_reversal_guard before insert on public.sustainment_records
    for each row execute function alcon_internal.sustainment_record_reversal_guard()$sql$;
end $$;
