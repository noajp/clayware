-- An approval that settles the Element closes it (ELE_OBJ-035).
--
-- When an Element's approval_state becomes 'approved' — however it gets
-- there: the decision row in element_approvals (sync_element_approval_state),
-- a direct update by a decider, an API or MCP tool — the server marks it Done
-- (progress 100) in the same transaction, when the approval is the end of the
-- work:
--   * a decision Element: label 'decision', or the verb judge / decide /
--     approve. The approval is the work itself.
--   * an Element In Review. The approval accepts the result.
-- An Element still To Do / In Progress that is not a decision keeps its
-- status: an approval given ahead of the work does not finish the work.
-- Done or Cancelled Elements are left alone. A rejection or a request for
-- changes changes nothing here.
--
-- approval_state only turns 'approved' when the decision is final, so a
-- multi-step approval closes the Element on its last step only.
--
-- It is an AFTER trigger that runs its own `update … set status`, not a
-- BEFORE trigger that rewrites new.status: the triggers declared `update of
-- status` (the history row, the Inbox, reopened progress, the custom status
-- in step) fire only when status is in the statement's SET list. The update
-- runs as definer, because whoever may decide an approval may close it this
-- way even where RLS would not let them edit the Element; auth.uid() still
-- names the approver, so the history and notifications carry their name.
-- elements_guard_approval sees approval_state 'approved' and lets Done
-- through. The update does not touch approval_state, so this does not fire
-- again.
--
-- A row 'approval' in the history says it was the approval that closed it;
-- that kind joins the ones only the server writes.
--
-- Guarded for preview replay (the base schema lives outside this folder).
do $$
begin
  if to_regclass('public.elements') is null
     or to_regclass('public.element_activity') is null
     or to_regclass('public.profiles') is null
     or to_regnamespace('alcon_internal') is null
     or to_regprocedure('public.user_can_see_element(uuid)') is null then
    raise notice 'approval_completes_element skipped: base schema not present';
    return;
  end if;

  execute $f$
    create or replace function alcon_internal.approval_closes_element(
      p_status text, p_labels jsonb, p_action text
    ) returns boolean language sql immutable set search_path = '' as $b$
      select coalesce(p_status, '') not in ('done', 'cancelled')
        and (
          coalesce(p_status, '') = 'review'
          or (jsonb_typeof(p_labels) = 'array' and p_labels @> '["decision"]'::jsonb)
          or coalesce(p_action, '') in ('judge', 'decide', 'approve')
        )
    $b$
  $f$;
  execute 'revoke all on function alcon_internal.approval_closes_element(text, jsonb, text) from public, anon, authenticated';

  execute $f$
    create or replace function alcon_internal.elements_close_on_approval()
    returns trigger language plpgsql security definer set search_path = '' as $b$
    declare
      v_author text;
      v_closed int;
    begin
      update public.elements e
         set status = 'done', progress = 100, status_id = null
       where e.id = new.id
         and e.approval_state = 'approved'
         and alcon_internal.approval_closes_element(e.status, e.labels, e.action);
      get diagnostics v_closed = row_count;
      if v_closed = 0 then return null; end if;
      -- clock_timestamp() puts it after the status row, which is dated at
      -- the start of the transaction.
      select nullif(btrim(p.display_name), '') into v_author from public.profiles p where p.id = auth.uid();
      insert into public.element_activity (element_id, kind, detail, author, actor_id, created_at)
      values (new.id, 'approval', 'Marked Done by the approval', coalesce(v_author, 'System'), auth.uid(), clock_timestamp());
      return null;
    end
    $b$
  $f$;
  execute 'revoke all on function alcon_internal.elements_close_on_approval() from public, anon, authenticated';

  execute 'drop trigger if exists elements_close_on_approval on public.elements';
  execute $t$
    create trigger elements_close_on_approval after update of approval_state on public.elements
      for each row
      when (new.approval_state = 'approved' and old.approval_state is distinct from 'approved'
            and new.is_approval and new.status is not distinct from old.status)
      execute function alcon_internal.elements_close_on_approval()
  $t$;

  execute 'drop policy if exists element_activity_insert on public.element_activity';
  execute $p$
    create policy element_activity_insert on public.element_activity for insert to authenticated
      with check (auth.uid() is not null and public.user_can_see_element(element_id)
        and kind not in ('status', 'renamed', 'description', 'priority', 'due', 'estimate', 'moved', 'assigned', 'unassigned', 'deleted', 'restored', 'approval'))
  $p$;
end $$;
