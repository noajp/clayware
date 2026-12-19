-- 制約の下書きを却下したとき、対象が起草の後に編集されていたかを記録する。
--
-- 却下した下書きは、同じ証拠からは作り直さない（_shared/constraintDrafts.ts の
-- answeredLessonsOf）。ただし有効化の RPC は、対象が起草の後に編集されていると
-- 「却下して起草し直してください」と断る。この却下は制約への答えではなく、
-- 起草し直しの依頼なので、見分けられるように却下の記録に target_changed を残す。
-- 比べ方は activate_constraint_draft と同じ。ほかの動きは変えない。
do $migration$
begin
  if to_regclass('public.constraint_drafts') is null
     or to_regprocedure('public.reject_constraint_draft(uuid)') is null then
    raise notice 'constraint reject skipped: constraint_drafts not present'; return;
  end if;

  execute $ddl$
    create or replace function public.reject_constraint_draft(p_draft_id uuid)
    returns boolean
    language plpgsql
    security definer
    set search_path = public
    as $f$
    declare
      v_draft public.constraint_drafts%rowtype;
      v_now timestamptz := now();
      v_changed boolean;
    begin
      select * into v_draft from public.constraint_drafts where id = p_draft_id for update;
      if not found then
        raise exception 'constraint draft not found' using errcode = 'P0002';
      end if;
      if not public.is_activity_space_owner(v_draft.activity_space_id) then
        raise exception 'not allowed' using errcode = '42501';
      end if;
      if v_draft.status not in ('draft', 'awaiting_review') then
        raise exception 'このドラフトは却下できる状態ではありません';
      end if;
      if v_draft.scope = 'definition' then
        v_changed := not exists (
          select 1 from public.definitions d
          where d.id = v_draft.target_definition_id
            and d.body is not distinct from v_draft.target_snapshot);
      else
        v_changed := not exists (
          select 1 from public.portfolios s
          where s.id = v_draft.target_portfolio_id
            and (s.name || E'\n' || coalesce(s.description, '')) is not distinct from v_draft.target_snapshot);
      end if;
      update public.constraint_drafts set
        status = 'rejected', decided_by = (select auth.uid()), decided_at = v_now,
        expires_at = null,
        events = events || jsonb_build_array(jsonb_build_object(
          'at', to_char(v_now at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
          'kind', 'rejected', 'by', (select auth.uid()), 'target_changed', v_changed)),
        updated_at = v_now
      where id = v_draft.id;
      return true;
    end
    $f$
  $ddl$;
end
$migration$;
