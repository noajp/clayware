-- A confirmed record is corrected by a proposal (PRODUCT.md §9.3: a
-- correction does not rewrite, it reverses and records again; §9.4:
-- approvals, history).
--
-- Changing a confirmed record is a judgment, so its correction goes through
-- the approval before it takes effect, and until then the confirmed record
-- stays what the ledger says (projections, rules, matches and closings read
-- it). Until now a correction reversed the original the moment it was
-- written, so a claim nobody had yet approved replaced a confirmed one.
--
-- 1. A claim restating a confirmed record that stands (confirmed at its last
--    step, not reversed) is a proposal: the kernel marks it
--    (evidence.proposes) and nothing else changes for the original. The
--    proposal waits in its type's approval like any claim. A claim cannot
--    restate a proposal that was not confirmed (pending or rejected): it is
--    rejected and proposed again, so a record has one line.
-- 2. When the proposal's last step is confirmed, the kernel reverses the
--    original in the same write, marked as the correction it completes
--    (evidence.corrects, evidence.accepts = the proposal). Rejecting the
--    proposal (reversing it) leaves the original as it is. A proposal whose
--    original was reversed meanwhile (another correction was confirmed
--    first) can no longer be confirmed.
-- 3. A reversal marked as a correction of a confirmed record is refused,
--    unless it is the kernel's own (its accepts names a confirmed proposal
--    of that record), and the check that a correction's new claim follows
--    its reversal (20270211090000) leaves the kernel's own reversal alone.
--
-- Only the kernel sets proposes and accepts. A plain reversal of a
-- confirmed record (cancelling it) stays as it was.
--
-- Triggers run in name order: the guard after the closed-period guard and
-- before the rejection guard; the acceptance after the Inbox's notify.
-- Guarded: preview branches replay this on an empty database.

do $$
begin
  if to_regclass('public.sustainment_records') is null
     or to_regnamespace('alcon_internal') is null
     or to_regprocedure('alcon_internal.sustainment_record_correction_check()') is null then
    raise notice 'sustainment_correction_proposals skipped: the ledger or its corrections not present'; return;
  end if;

  -- 1 and 3. What a record restating or reversing a confirmed one is.
  execute $sql$
    create or replace function alcon_internal.sustainment_record_proposal_guard()
    returns trigger language plpgsql security definer set search_path = public as $f$
    declare
      v_target record;
      v_confirmed boolean;
      v_reversed boolean;
      v_unaccepted boolean;
      v_accepts uuid;
    begin
      -- Only the kernel marks a proposal or the reversal that accepts one
      -- (the latter is checked below), whatever the record points at.
      if new.evidence is not null then
        new.evidence := nullif(new.evidence - 'proposes', '{}'::jsonb);
        if new.action <> 'reverse' or new.target_id is null then
          new.evidence := nullif(new.evidence - 'accepts', '{}'::jsonb);
        end if;
      end if;
      if new.target_id is null then
        return new;
      end if;
      -- sustainment_record_check locked the target and checked it is a claim of this function.
      select r.id, r.target_id, r.evidence into v_target
        from public.sustainment_records r where r.id = new.target_id and r.action = 'assert';
      if v_target.id is null then
        return new;
      end if;
      v_confirmed := exists (select 1 from public.sustainment_records r
                              where r.target_id = new.target_id and r.action = 'confirm' and r.final is not false);
      v_reversed := exists (select 1 from public.sustainment_records r
                             where r.target_id = new.target_id and r.action = 'reverse');
      v_unaccepted := coalesce(v_target.evidence->'proposes', 'false'::jsonb) = 'true'::jsonb and not v_confirmed;

      if new.action = 'assert' then
        if v_unaccepted then
          raise exception 'The claim is a proposed correction that was not confirmed; it is not restated. Reject it and propose the correction of the record again.'
            using errcode = '23514';
        end if;
        if v_confirmed and not v_reversed then
          new.evidence := coalesce(new.evidence, '{}'::jsonb) || '{"proposes": true}'::jsonb;
        end if;
        return new;
      end if;

      if new.action = 'confirm' then
        if coalesce(v_target.evidence->'proposes', 'false'::jsonb) = 'true'::jsonb and exists (
          select 1 from public.sustainment_records r where r.target_id = v_target.target_id and r.action = 'reverse'
        ) then
          raise exception 'The record this proposal corrects has been reversed; the proposal is no longer confirmed. Reject it.'
            using errcode = '23514';
        end if;
        return new;
      end if;

      -- A reversal: one that accepts a proposal is the kernel's own when the
      -- proposal restates this record and has been confirmed.
      if new.evidence ? 'accepts' then
        v_accepts := case when (new.evidence->>'accepts') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                          then (new.evidence->>'accepts')::uuid end;
        if v_accepts is null or not exists (
          select 1 from public.sustainment_records p
           where p.id = v_accepts and p.action = 'assert' and p.target_id = new.target_id
             and coalesce(p.evidence->'proposes', 'false'::jsonb) = 'true'::jsonb
             and exists (select 1 from public.sustainment_records c
                          where c.target_id = p.id and c.action = 'confirm' and c.final is not false)
        ) then
          new.evidence := nullif(new.evidence - 'accepts', '{}'::jsonb);
          v_accepts := null;
        end if;
      end if;
      if coalesce(new.evidence->'corrects', 'false'::jsonb) = 'true'::jsonb and v_accepts is null then
        if v_confirmed then
          raise exception 'A confirmed record is not reversed to correct it: its correction is proposed (a claim restating it) and takes effect when that is confirmed.'
            using errcode = '23514';
        elsif v_unaccepted then
          raise exception 'The claim is a proposed correction that was not confirmed; it is not restated. Reject it and propose the correction of the record again.'
            using errcode = '23514';
        end if;
      end if;
      return new;
    end
    $f$
  $sql$;
  execute 'revoke all on function alcon_internal.sustainment_record_proposal_guard() from public';
  execute 'drop trigger if exists sustainment_records_proposal_guard on public.sustainment_records';
  execute $sql$create trigger sustainment_records_proposal_guard before insert on public.sustainment_records
    for each row execute function alcon_internal.sustainment_record_proposal_guard()$sql$;

  -- 2. The proposal's last step confirmed: the original is reversed with it.
  execute $sql$
    create or replace function alcon_internal.sustainment_record_proposal_accept()
    returns trigger language plpgsql security definer set search_path = public as $f$
    declare
      v_original uuid;
    begin
      select r.target_id into v_original from public.sustainment_records r
       where r.id = new.target_id and r.action = 'assert'
         and coalesce(r.evidence->'proposes', 'false'::jsonb) = 'true'::jsonb;
      if v_original is null then
        return null;
      end if;
      insert into public.sustainment_records (
        activity_space_id, sustainment_id, function_id, function_published_at, action, target_id,
        source, recorded_by, agent, note, evidence)
      values (
        new.activity_space_id, new.sustainment_id, new.function_id, new.function_published_at, 'reverse', v_original,
        new.source, new.recorded_by, new.agent, new.note,
        jsonb_build_object('corrects', true, 'accepts', new.target_id));
      return null;
    end
    $f$
  $sql$;
  execute 'revoke all on function alcon_internal.sustainment_record_proposal_accept() from public';
  execute 'drop trigger if exists sustainment_records_proposal_accept on public.sustainment_records';
  execute $sql$create trigger sustainment_records_proposal_accept after insert on public.sustainment_records
    for each row when (new.action = 'confirm' and new.final is true)
    execute function alcon_internal.sustainment_record_proposal_accept()$sql$;

  -- 3. The kernel's own reversal has no new claim after it: the proposal came first.
  execute $sql$
    create or replace function alcon_internal.sustainment_record_correction_check()
    returns trigger language plpgsql security definer set search_path = public as $f$
    begin
      if new.evidence ? 'accepts' then
        return null;
      end if;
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
end $$;
