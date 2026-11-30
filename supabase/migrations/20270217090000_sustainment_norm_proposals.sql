-- A rule's new version, proposed and approved (PRODUCT.md §9.4: norms,
-- permissions, history).
--
-- A company's rules (a staffing ratio, the currencies it deals in, a rate)
-- are revised by whoever runs the work and take effect once the person
-- responsible approves. A definition's rule could only change by taking
-- the function back to a draft and publishing it again, which kept neither
-- who put the version forward nor who approved it.
--
-- 1. definition->'norm_approvals': per rule (norm), the steps that approve
--    its new versions, in an approval's shape (role, workers, ai, not_by)
--    without a condition. not_by: ["claimant"] keeps whoever proposed the
--    version out.
-- 2. sustainment_norm_proposals: a version put forward for a rule that has
--    such an approval, while the function stays published. It waits outside
--    the definition, so the versions before it stay in effect.
-- 3. sustainment_norm_decisions: each step approved, or the version rejected
--    (by a step's people, with a reason) or withdrawn (by whoever proposed
--    it). The checks are the ledger's for a claim's steps: an AI only at a
--    step with ai: true, only the step's people, nobody twice, and not the
--    proposer at a step that keeps them out. The last step's approval puts
--    the version into the definition's rules (numbered after the last, the
--    version with no end that began before it ended the day before; an
--    overlap left is refused), with the proposal's id, and stamps
--    published_at, so the records judged under it say so.
-- 4. The Inbox asks the next step's people (sustainment_norm_review).
-- 5. The intake triggers follow a function's status and intakes only, so a
--    rule's version approved does not make the approver their owner.
--
-- Both tables are append only. Guarded: preview branches replay this on an
-- empty database.

do $$
begin
  if to_regclass('public.sustainment_functions') is null
     or to_regclass('public.sustainments') is null
     or to_regclass('public.activity_spaces') is null
     or to_regclass('public.notifications') is null
     or to_regnamespace('alcon_internal') is null
     or to_regprocedure('alcon_internal.sustainment_step_people(uuid, jsonb)') is null then
    raise notice 'sustainment_norm_proposals skipped: the functions or their approvals not present'; return;
  end if;

  -- A calendar day written yyyy-MM-dd, or null.
  execute $sql$
    create or replace function alcon_internal.sustainment_day(p_value text)
    returns date language plpgsql immutable set search_path = public as $f$
    begin
      if p_value is null or p_value !~ '^\d{4}-\d{2}-\d{2}$' then return null; end if;
      return p_value::date;
    exception when others then
      return null;
    end
    $f$
  $sql$;
  execute 'revoke all on function alcon_internal.sustainment_day(text) from public';

  -- The approval of a rule's new versions in a definition, or null.
  execute $sql$
    create or replace function alcon_internal.sustainment_norm_approval_of(p_definition jsonb, p_norm text)
    returns jsonb language sql immutable set search_path = public as $f$
      select a.value from jsonb_array_elements(
          case when jsonb_typeof(p_definition->'norm_approvals') = 'array' then p_definition->'norm_approvals' else '[]'::jsonb end) as a(value)
       where jsonb_typeof(a.value) = 'object' and a.value->>'norm' = p_norm
         and jsonb_typeof(a.value->'steps') = 'array' and jsonb_array_length(a.value->'steps') > 0
       limit 1
    $f$
  $sql$;
  execute 'revoke all on function alcon_internal.sustainment_norm_approval_of(jsonb, text) from public';

  -- The definition with a version of a rule among its versions, as
  -- withNormVersion (web/src/Function/sustainment/definition.ts) puts it:
  -- numbered after the last, the version with no end that began before it
  -- ended the day before; any overlap left is refused.
  execute $sql$
    create or replace function alcon_internal.sustainment_with_norm_version(p_definition jsonb, p_norm jsonb)
    returns jsonb language plpgsql immutable set search_path = public as $f$
    declare
      v_key text := p_norm->>'key';
      v_from date := alcon_internal.sustainment_day(p_norm->>'valid_from');
      v_to date := alcon_internal.sustainment_day(p_norm->>'valid_to');
      v_norms jsonb := '[]'::jsonb;
      v_version integer := 0;
      v_n jsonb;
      v_nfrom date;
      v_nto date;
    begin
      if v_key is null or v_from is null then
        raise exception 'A new version of a rule needs the rule and the day it starts (valid_from).' using errcode = '23514';
      end if;
      if p_norm ? 'valid_to' and v_to is null then
        raise exception 'The new version of rule "%" ends on a day that is not a calendar day (yyyy-MM-dd).', v_key using errcode = '23514';
      end if;
      if v_to is not null and v_to < v_from then
        raise exception 'The new version of rule "%" ends before it starts.', v_key using errcode = '23514';
      end if;
      for v_n in select value from jsonb_array_elements(
          case when jsonb_typeof(p_definition->'norms') = 'array' then p_definition->'norms' else '[]'::jsonb end) loop
        if jsonb_typeof(v_n) = 'object' and v_n->>'key' = v_key then
          if jsonb_typeof(v_n->'version') = 'number' then
            v_version := greatest(v_version, floor((v_n->>'version')::numeric)::integer);
          else
            v_version := greatest(v_version, 1);
          end if;
          v_nfrom := alcon_internal.sustainment_day(v_n->>'valid_from');
          v_nto := alcon_internal.sustainment_day(v_n->>'valid_to');
          if not (v_n ? 'valid_to') and (v_nfrom is null or v_nfrom < v_from) then
            v_nto := v_from - 1;
            v_n := v_n || jsonb_build_object('valid_to', to_char(v_nto, 'YYYY-MM-DD'));
          end if;
          if coalesce(v_nfrom, '-infinity'::date) <= coalesce(v_to, 'infinity'::date)
             and v_from <= coalesce(v_nto, 'infinity'::date) then
            raise exception 'The new version of rule "%" from % overlaps version % (% to %).', v_key, v_from,
              coalesce(v_n->>'version', '1'), coalesce(v_n->>'valid_from', '…'), coalesce(v_n->>'valid_to', '…')
              using errcode = '23514';
          end if;
        end if;
        v_norms := v_norms || jsonb_build_array(v_n);
      end loop;
      if v_version = 0 then
        raise exception 'Rule "%" is not in the published definition.', v_key using errcode = '23514';
      end if;
      return jsonb_set(p_definition, '{norms}',
        v_norms || jsonb_build_array(p_norm || jsonb_build_object('version', v_version + 1)));
    end
    $f$
  $sql$;
  execute 'revoke all on function alcon_internal.sustainment_with_norm_version(jsonb, jsonb) from public';

  -- 2. The versions put forward.
  execute $sql$
    create table if not exists public.sustainment_norm_proposals (
      id uuid primary key default gen_random_uuid(),
      seq bigint generated always as identity,
      activity_space_id uuid not null references public.activity_spaces(id) on delete cascade,
      sustainment_id uuid not null references public.sustainments(id) on delete cascade,
      function_id uuid not null references public.sustainment_functions(id) on delete cascade,
      norm_key text not null check (length(norm_key) between 1 and 100),
      norm jsonb not null check (jsonb_typeof(norm) = 'object'),
      source text not null check (source in ('person', 'ai')),
      proposed_at timestamptz not null default now(),
      proposed_by uuid,
      agent text,
      note text check (note is null or length(note) <= 2000)
    )
  $sql$;
  execute 'create index if not exists sustainment_norm_proposals_function_idx on public.sustainment_norm_proposals (function_id, norm_key)';
  execute 'create index if not exists sustainment_norm_proposals_space_idx on public.sustainment_norm_proposals (activity_space_id)';

  -- 3. What became of each.
  execute $sql$
    create table if not exists public.sustainment_norm_decisions (
      id uuid primary key default gen_random_uuid(),
      seq bigint generated always as identity,
      activity_space_id uuid not null references public.activity_spaces(id) on delete cascade,
      proposal_id uuid not null references public.sustainment_norm_proposals(id) on delete cascade,
      action text not null check (action in ('approve', 'reject')),
      step smallint not null check (step between 1 and 8),
      final boolean not null default false,
      source text not null check (source in ('person', 'ai')),
      decided_at timestamptz not null default now(),
      decided_by uuid,
      agent text,
      note text check (note is null or length(note) <= 2000)
    )
  $sql$;
  execute 'create index if not exists sustainment_norm_decisions_proposal_idx on public.sustainment_norm_decisions (proposal_id)';

  -- A proposal still waiting: neither its last step approved nor rejected.
  execute $sql$
    create or replace function alcon_internal.sustainment_norm_proposal_open(p_proposal uuid)
    returns boolean language sql stable security definer set search_path = public as $f$
      select not exists (select 1 from public.sustainment_norm_decisions d
                          where d.proposal_id = p_proposal and (d.action = 'reject' or d.final))
    $f$
  $sql$;
  execute 'revoke all on function alcon_internal.sustainment_norm_proposal_open(uuid) from public';

  execute $sql$
    create or replace function alcon_internal.sustainment_norm_proposal_check()
    returns trigger language plpgsql security definer set search_path = public as $f$
    declare
      v_fn record;
      v_key text;
      v_kept jsonb;
      v_prev jsonb;
    begin
      perform pg_advisory_xact_lock(hashtextextended('sustainment_norms:' || new.function_id::text, 0));
      select f.id, f.activity_space_id, f.sustainment_id, f.status, f.published_at, f.definition
        into v_fn from public.sustainment_functions f where f.id = new.function_id;
      if v_fn.id is null then raise exception 'The function does not exist.' using errcode = '23503'; end if;
      if v_fn.status <> 'published' or v_fn.published_at is null then
        raise exception 'The function is a draft; a rule''s version is proposed for a published function.' using errcode = '23514';
      end if;
      if v_fn.activity_space_id <> new.activity_space_id then
        raise exception 'The function is not in this Space.' using errcode = '23514';
      end if;
      v_key := btrim(coalesce(new.norm->>'key', ''));
      if v_key = '' then raise exception 'A new version of a rule needs the rule (key).' using errcode = '23514'; end if;
      if alcon_internal.sustainment_norm_approval_of(v_fn.definition, v_key) is null then
        raise exception 'Rule "%" has no approval for its new versions (norm_approvals) in the published definition.', v_key using errcode = '23514';
      end if;
      if exists (select 1 from public.sustainment_norm_proposals p
                  where p.function_id = new.function_id and p.norm_key = v_key
                    and alcon_internal.sustainment_norm_proposal_open(p.id)) then
        raise exception 'A version of rule "%" is already waiting for approval.', v_key using errcode = '23514';
      end if;
      -- What a version may say; its number and proposal are the ledger's,
      -- and what the rule is checked on and does with a claim (on, derive,
      -- refuse) stays the latest version's, whatever the caller sends.
      select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) into v_kept
        from jsonb_each(new.norm) as e(key, value)
       where e.key in ('label', 'expr', 'value', 'per', 'valid_from', 'valid_to');
      select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) into v_prev
        from jsonb_each(coalesce((
          select n.value from jsonb_array_elements(
              case when jsonb_typeof(v_fn.definition->'norms') = 'array' then v_fn.definition->'norms' else '[]'::jsonb end) as n(value)
           where jsonb_typeof(n.value) = 'object' and n.value->>'key' = v_key
           order by case when jsonb_typeof(n.value->'version') = 'number' then (n.value->>'version')::numeric else 1 end desc
           limit 1), '{}'::jsonb)) as e(key, value)
       where e.key in ('on', 'derive', 'refuse');
      new.norm := v_kept || v_prev || jsonb_build_object('key', v_key);
      new.norm_key := v_key;
      -- Refused now rather than at its last step: a version that would overlap.
      perform alcon_internal.sustainment_with_norm_version(v_fn.definition, new.norm);
      new.sustainment_id := v_fn.sustainment_id;
      new.proposed_at := clock_timestamp();
      new.proposed_by := coalesce((select auth.uid()), new.proposed_by);
      return new;
    end
    $f$
  $sql$;
  execute 'revoke all on function alcon_internal.sustainment_norm_proposal_check() from public';

  execute $sql$
    create or replace function alcon_internal.sustainment_norm_decision_check()
    returns trigger language plpgsql security definer set search_path = public as $f$
    declare
      v_p record;
      v_fn record;
      v_approval jsonb;
      v_count integer;
      v_last integer;
      v_next integer;
      v_step jsonb;
      v_mine boolean;
    begin
      if new.action is distinct from 'approve' and new.action is distinct from 'reject' then
        raise exception 'A version of a rule is approved or rejected.' using errcode = '23514';
      end if;
      select p.id, p.function_id, p.activity_space_id, p.norm_key, p.norm, p.proposed_by
        into v_p from public.sustainment_norm_proposals p where p.id = new.proposal_id;
      if v_p.id is null then raise exception 'The version proposed does not exist.' using errcode = '23503'; end if;
      perform pg_advisory_xact_lock(hashtextextended('sustainment_norms:' || v_p.function_id::text, 0));
      new.activity_space_id := v_p.activity_space_id;
      new.decided_at := clock_timestamp();
      new.decided_by := coalesce((select auth.uid()), new.decided_by);
      if not alcon_internal.sustainment_norm_proposal_open(v_p.id) then
        raise exception 'The version of rule "%" is already approved or rejected.', v_p.norm_key using errcode = '23514';
      end if;
      select f.id, f.status, f.published_at, f.definition, f.activity_space_id
        into v_fn from public.sustainment_functions f where f.id = v_p.function_id for update;
      select coalesce(max(d.step), 0) into v_last from public.sustainment_norm_decisions d
       where d.proposal_id = v_p.id and d.action = 'approve';
      v_mine := new.decided_by is not null and new.decided_by is not distinct from v_p.proposed_by;
      v_approval := alcon_internal.sustainment_norm_approval_of(v_fn.definition, v_p.norm_key);

      if new.action = 'reject' then
        new.final := false;
        new.step := least(v_last + 1, 8);
        if btrim(coalesce(new.note, '')) = '' then
          raise exception 'Rejecting a version of a rule needs a reason (note).' using errcode = '23514';
        end if;
        -- Whoever proposed it may withdraw it; otherwise it is the waiting step's to reject.
        if v_mine then return new; end if;
        if v_approval is null then
          raise exception 'Only whoever proposed this version can withdraw it now.' using errcode = '42501';
        end if;
        v_next := least(v_last + 1, jsonb_array_length(v_approval->'steps'));
        v_step := v_approval->'steps'->(v_next - 1);
        new.step := v_next;
        if new.source = 'ai' and coalesce(v_step->'ai', 'false'::jsonb) <> 'true'::jsonb then
          raise exception 'Step % of rule approval "%" is decided by a person, not an AI.', v_next, v_approval->>'key' using errcode = '42501';
        elsif new.decided_by is null or not exists (
          select 1 from alcon_internal.sustainment_step_people(v_fn.activity_space_id, v_step) as q(user_id) where q.user_id = new.decided_by
        ) then
          raise exception 'You are not one of the people who approve step % of rule approval "%".', v_next, v_approval->>'key' using errcode = '42501';
        end if;
        return new;
      end if;

      if v_fn.status <> 'published' or v_fn.published_at is null then
        raise exception 'The function is a draft; a rule''s version is approved into a published function.' using errcode = '23514';
      end if;
      if v_approval is null then
        raise exception 'Rule "%" no longer has an approval for its new versions; propose it again once it has one.', v_p.norm_key using errcode = '23514';
      end if;
      v_count := jsonb_array_length(v_approval->'steps');
      -- Past the last step (the approval published again with fewer steps):
      -- the last step's people finish it.
      v_next := least(v_last + 1, v_count);
      v_step := v_approval->'steps'->(v_next - 1);
      new.step := v_next;
      new.final := v_last + 1 >= v_count;
      -- An AI approves on the authority of the person it works for.
      if new.source = 'ai' and coalesce(v_step->'ai', 'false'::jsonb) <> 'true'::jsonb then
        raise exception 'Step % of rule approval "%" is approved by a person, not an AI.', v_next, v_approval->>'key' using errcode = '42501';
      elsif new.decided_by is null or not exists (
        select 1 from alcon_internal.sustainment_step_people(v_fn.activity_space_id, v_step) as q(user_id) where q.user_id = new.decided_by
      ) then
        raise exception 'You are not one of the people who approve step % of rule approval "%".', v_next, v_approval->>'key' using errcode = '42501';
      elsif exists (select 1 from public.sustainment_norm_decisions d
                     where d.proposal_id = v_p.id and d.action = 'approve' and d.decided_by = new.decided_by) then
        raise exception 'You approved an earlier step of this version; step % of rule approval "%" is someone else''s.', v_next, v_approval->>'key' using errcode = '42501';
      elsif v_mine and coalesce(jsonb_typeof(v_step->'not_by') = 'array' and v_step->'not_by' ? 'claimant', false) then
        raise exception 'You proposed this version; step % of rule approval "%" is approved by someone other than who proposed it.', v_next, v_approval->>'key' using errcode = '42501';
      end if;
      if new.final then
        update public.sustainment_functions
           set definition = alcon_internal.sustainment_with_norm_version(definition, v_p.norm || jsonb_build_object('proposal', v_p.id)),
               published_at = clock_timestamp()
         where id = v_p.function_id;
      end if;
      return new;
    end
    $f$
  $sql$;
  execute 'revoke all on function alcon_internal.sustainment_norm_decision_check() from public';

  -- Append only: a proposal and its decisions leave only with their function or Space.
  execute $sql$
    create or replace function alcon_internal.sustainment_norm_append_only()
    returns trigger language plpgsql security definer set search_path = public as $f$
    begin
      if tg_op = 'DELETE' and not exists (select 1 from public.activity_spaces s where s.id = old.activity_space_id) then
        return old;
      end if;
      if tg_op = 'DELETE' and tg_table_name = 'sustainment_norm_proposals'
         and (not exists (select 1 from public.sustainment_functions f where f.id = old.function_id)
              or not exists (select 1 from public.sustainments s where s.id = old.sustainment_id)) then
        return old;
      end if;
      if tg_op = 'DELETE' and tg_table_name = 'sustainment_norm_decisions'
         and not exists (select 1 from public.sustainment_norm_proposals p where p.id = old.proposal_id) then
        return old;
      end if;
      raise exception 'A rule''s versions and their approvals are kept as they were: append-only.' using errcode = '42501';
    end
    $f$
  $sql$;
  execute 'revoke all on function alcon_internal.sustainment_norm_append_only() from public';

  execute 'drop trigger if exists sustainment_norm_proposals_check on public.sustainment_norm_proposals';
  execute 'create trigger sustainment_norm_proposals_check before insert on public.sustainment_norm_proposals for each row execute function alcon_internal.sustainment_norm_proposal_check()';
  execute 'drop trigger if exists sustainment_norm_proposals_append_only on public.sustainment_norm_proposals';
  execute 'create trigger sustainment_norm_proposals_append_only before update or delete on public.sustainment_norm_proposals for each row execute function alcon_internal.sustainment_norm_append_only()';
  execute 'drop trigger if exists sustainment_norm_decisions_check on public.sustainment_norm_decisions';
  execute 'create trigger sustainment_norm_decisions_check before insert on public.sustainment_norm_decisions for each row execute function alcon_internal.sustainment_norm_decision_check()';
  execute 'drop trigger if exists sustainment_norm_decisions_append_only on public.sustainment_norm_decisions';
  execute 'create trigger sustainment_norm_decisions_append_only before update or delete on public.sustainment_norm_decisions for each row execute function alcon_internal.sustainment_norm_append_only()';

  execute 'alter table public.sustainment_norm_proposals enable row level security';
  execute 'drop policy if exists sustainment_norm_proposals_select on public.sustainment_norm_proposals';
  execute $sql$create policy sustainment_norm_proposals_select on public.sustainment_norm_proposals for select
    using (public.is_activity_space_member(activity_space_id))$sql$;
  execute 'drop policy if exists sustainment_norm_proposals_insert on public.sustainment_norm_proposals';
  execute $sql$create policy sustainment_norm_proposals_insert on public.sustainment_norm_proposals for insert with check (
    (select auth.uid()) is not null and proposed_by = (select auth.uid())
    and public.is_activity_space_member(activity_space_id))$sql$;
  execute 'revoke all on public.sustainment_norm_proposals from anon, authenticated';
  execute 'grant select, insert on public.sustainment_norm_proposals to authenticated';

  execute 'alter table public.sustainment_norm_decisions enable row level security';
  execute 'drop policy if exists sustainment_norm_decisions_select on public.sustainment_norm_decisions';
  execute $sql$create policy sustainment_norm_decisions_select on public.sustainment_norm_decisions for select
    using (public.is_activity_space_member(activity_space_id))$sql$;
  execute 'drop policy if exists sustainment_norm_decisions_insert on public.sustainment_norm_decisions';
  execute $sql$create policy sustainment_norm_decisions_insert on public.sustainment_norm_decisions for insert with check (
    (select auth.uid()) is not null and decided_by = (select auth.uid())
    and public.is_activity_space_member(activity_space_id))$sql$;
  execute 'revoke all on public.sustainment_norm_decisions from anon, authenticated';
  execute 'grant select, insert on public.sustainment_norm_decisions to authenticated';

  -- Proposing and deciding. Security invoker: the RLS above judges the caller.
  execute $sql$
    create or replace function public.propose_sustainment_norm_version(
      p_function_id uuid, p_norm jsonb, p_source text default 'person', p_agent text default null, p_note text default null)
    returns uuid language plpgsql security invoker set search_path = public as $f$
    declare
      v_space uuid;
      v_sustainment uuid;
      v_id uuid;
    begin
      if (select auth.uid()) is null then raise exception 'Not authenticated'; end if;
      select f.activity_space_id, f.sustainment_id into v_space, v_sustainment from public.sustainment_functions f where f.id = p_function_id;
      if v_space is null then raise exception 'The function does not exist, or you cannot see it.'; end if;
      if jsonb_typeof(p_norm) is distinct from 'object' then
        raise exception 'A new version of a rule is an object (key, value or expr, valid_from).' using errcode = '23514';
      end if;
      insert into public.sustainment_norm_proposals (
        activity_space_id, sustainment_id, function_id, norm_key, norm, source, proposed_by, agent, note)
      values (v_space, v_sustainment, p_function_id, coalesce(p_norm->>'key', ''), p_norm, p_source,
        (select auth.uid()), left(p_agent, 200), p_note)
      returning id into v_id;
      return v_id;
    end
    $f$
  $sql$;
  execute 'revoke all on function public.propose_sustainment_norm_version(uuid, jsonb, text, text, text) from public, anon';
  execute 'grant execute on function public.propose_sustainment_norm_version(uuid, jsonb, text, text, text) to authenticated';

  execute $sql$
    create or replace function public.decide_sustainment_norm_version(
      p_proposal_id uuid, p_action text, p_source text default 'person', p_agent text default null, p_note text default null)
    returns jsonb language plpgsql security invoker set search_path = public as $f$
    declare
      v_space uuid;
      v_row record;
    begin
      if (select auth.uid()) is null then raise exception 'Not authenticated'; end if;
      select p.activity_space_id into v_space from public.sustainment_norm_proposals p where p.id = p_proposal_id;
      if v_space is null then raise exception 'The version proposed does not exist, or you cannot see it.'; end if;
      insert into public.sustainment_norm_decisions (activity_space_id, proposal_id, action, step, source, decided_by, agent, note)
      values (v_space, p_proposal_id, p_action, 1, p_source, (select auth.uid()), left(p_agent, 200), p_note)
      returning id, step, final into v_row;
      return jsonb_build_object('id', v_row.id, 'step', v_row.step, 'final', v_row.final);
    end
    $f$
  $sql$;
  execute 'revoke all on function public.decide_sustainment_norm_version(uuid, text, text, text, text) from public, anon';
  execute 'grant execute on function public.decide_sustainment_norm_version(uuid, text, text, text, text) to authenticated';

  -- 4. The Inbox: the next step's people, asked to approve.
  execute 'alter table public.notifications add column if not exists sustainment_norm_proposal_id uuid references public.sustainment_norm_proposals(id) on delete set null';
  execute 'create index if not exists notifications_sustainment_norm_proposal_idx on public.notifications (sustainment_norm_proposal_id) where sustainment_norm_proposal_id is not null';
  execute 'alter table public.notifications drop constraint if exists notifications_kind_check';
  execute 'alter table public.notifications add constraint notifications_kind_check check (kind = any (array['
    || '''mention'', ''assigned'', ''comment'', ''status_change'', ''approval_requested'','
    || '''approval_decided'', ''due_soon'', ''review_due'', ''invite'', ''asset_announced'','
    || '''measure_missed'', ''heartbeat'', ''promotion'', ''question'', ''definition_test'','
    || '''sustainment_review'', ''sustainment_norm_review'''
    || ']::text[]))';

  execute $sql$
    create or replace function alcon_internal.sustainment_norm_notify()
    returns trigger language plpgsql security definer set search_path = public as $f$
    declare
      v_p record;
      v_fn record;
      v_approval jsonb;
      v_after integer;
      v_count integer;
      v_step jsonb;
      v_rule text;
      v_title text;
      v_body text;
    begin
      if tg_table_name = 'sustainment_norm_decisions' then
        -- What waited on people for this version no longer does.
        update public.notifications set is_read = true
         where sustainment_norm_proposal_id = new.proposal_id and kind = 'sustainment_norm_review' and not is_read;
        if new.action <> 'approve' or new.final then return null; end if;
        v_after := new.step;
        select p.id, p.function_id, p.norm_key, p.norm, p.proposed_by, p.source, p.agent into v_p
          from public.sustainment_norm_proposals p where p.id = new.proposal_id;
      else
        v_after := 0;
        select new.id as id, new.function_id as function_id, new.norm_key as norm_key, new.norm as norm,
               new.proposed_by as proposed_by, new.source as source, new.agent as agent into v_p;
      end if;
      select f.name, f.definition, f.activity_space_id, s.name as sustainment_name into v_fn
        from public.sustainment_functions f join public.sustainments s on s.id = f.sustainment_id
       where f.id = v_p.function_id;
      v_approval := alcon_internal.sustainment_norm_approval_of(v_fn.definition, v_p.norm_key);
      if v_approval is null then return null; end if;
      v_count := jsonb_array_length(v_approval->'steps');
      if v_after >= v_count then return null; end if;
      v_step := v_approval->'steps'->v_after;
      select coalesce(nullif(n.value->>'label', ''), v_p.norm_key) into v_rule
        from jsonb_array_elements(coalesce(v_fn.definition->'norms', '[]'::jsonb)) as n(value)
       where n.value->>'key' = v_p.norm_key limit 1;
      v_title := left(format('規範の版の承認待ち：%s・%s', v_fn.name, coalesce(v_rule, v_p.norm_key)), 200);
      v_body := left(format('%s の %s で、規範「%s」の新しい版（%s から）が承認を待っています（段階 %s / %s%s）。認めるまでは前の版が当たります。',
        v_fn.sustainment_name, v_fn.name, coalesce(v_rule, v_p.norm_key), coalesce(v_p.norm->>'valid_from', '…'),
        v_after + 1, v_count,
        case when nullif(v_step->>'label', '') is not null then '：' || (v_step->>'label') else '' end), 1000);
      insert into public.notifications (recipient_id, actor_name, kind, sustainment_norm_proposal_id, title, body)
      select q.user_id, coalesce(left(v_p.agent, 200), 'Clayware'), 'sustainment_norm_review', v_p.id, v_title, v_body
        from (select distinct user_id from alcon_internal.sustainment_step_people(v_fn.activity_space_id, v_step) as r(user_id)) as q
       where q.user_id is not null
         -- A person is not asked about a version they just proposed themselves.
         and not (v_after = 0 and v_p.source = 'person' and q.user_id is not distinct from v_p.proposed_by)
         and not coalesce(jsonb_typeof(v_step->'not_by') = 'array' and v_step->'not_by' ? 'claimant'
                          and q.user_id = v_p.proposed_by, false)
         and not exists (select 1 from public.sustainment_norm_decisions d
                          where d.proposal_id = v_p.id and d.action = 'approve' and d.decided_by = q.user_id);
      return null;
    end
    $f$
  $sql$;
  execute 'revoke all on function alcon_internal.sustainment_norm_notify() from public';
  execute 'drop trigger if exists sustainment_norm_proposals_notify on public.sustainment_norm_proposals';
  execute 'create trigger sustainment_norm_proposals_notify after insert on public.sustainment_norm_proposals for each row execute function alcon_internal.sustainment_norm_notify()';
  execute 'drop trigger if exists sustainment_norm_decisions_notify on public.sustainment_norm_decisions';
  execute 'create trigger sustainment_norm_decisions_notify after insert on public.sustainment_norm_decisions for each row execute function alcon_internal.sustainment_norm_notify()';

  -- 5. The intake triggers (20270204090000) follow a function's status and
  --    intakes. They act as whoever last changed them, so a rule's version
  --    approved into the definition does not hand them to the approver.
  if to_regprocedure('alcon_internal.sync_sustainment_intake_triggers()') is not null then
    execute 'drop trigger if exists sustainment_functions_intake_triggers on public.sustainment_functions';
    execute 'drop trigger if exists sustainment_functions_intake_triggers_insert on public.sustainment_functions';
    execute $sql$create trigger sustainment_functions_intake_triggers_insert
      after insert on public.sustainment_functions
      for each row execute function alcon_internal.sync_sustainment_intake_triggers()$sql$;
    execute $sql$create trigger sustainment_functions_intake_triggers
      after update of status, definition on public.sustainment_functions
      for each row when (old.status is distinct from new.status
                         or old.definition->'intakes' is distinct from new.definition->'intakes')
      execute function alcon_internal.sync_sustainment_intake_triggers()$sql$;
  end if;
end $$;
