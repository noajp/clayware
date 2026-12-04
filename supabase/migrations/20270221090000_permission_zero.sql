-- P-32 permission-zero experiment (ELE_ATHP-055): the owner instructed on
-- 2026-12-03 that Clay's permission layer be opened once, completely —
-- every in-app CRUD and the full connection lifecycle executable with no
-- server-side "cannot" — while the mechanical action log (P-22) keeps
-- recording everything. This migration removes the DB-layer refusals:
--
--   1. elements_guard_approval: the approval separation-of-duties raises
--      (only a manager may take the approval step off / move an approval
--      Element; only a reviewer-or-non-working manager may decide; an
--      approval Element may not be marked done before it is approved)
--      are removed. The bookkeeping stays: an approval Element is born
--      'pending', gaining the step sets 'pending', losing it clears the
--      state. Original definition: migration
--      20261025200000_element_audit_and_restore.sql.
--   2. dismiss_connection_ask: the Space-owner-only raise is removed;
--      any signed-in caller may dismiss. Not-found and no-longer-pending
--      stay (input validation, not permission). Original definition:
--      migration 20270202090000_connection_asks.sql.
--   3. integrations RLS: insert / update / delete widen from Space
--      owner to Space member (select already is member). The Vault's
--      secret storage is untouched — this opens connection rows, not
--      secret values. Original policies: migration
--      20261003090000_agent_engine_v2.sql.
--
-- Restore: re-apply the three original definitions/policies from the
-- migrations named above; no data migration is involved either way.
-- Guarded for preview replay like the migrations it amends.

do $$
begin
  if to_regclass('public.elements') is null then
    raise notice 'permission_zero skipped: elements not present'; return;
  end if;

  execute $f$
    create or replace function public.elements_guard_approval() returns trigger
    language plpgsql security definer set search_path to 'public' as $b$
      begin
        if auth.uid() is null or public.alcon_restoring() then return new; end if;
        if tg_op = 'INSERT' then
          new.approval_state := case when new.is_approval then 'pending' end;
          return new;
        end if;
        if coalesce(new.is_approval, false) and not coalesce(old.is_approval, false) then
          new.approval_state := 'pending';
        elsif not coalesce(new.is_approval, false) then
          new.approval_state := null;
        end if;
        return new;
      end $b$;
  $f$;
end $$;

do $$
begin
  if to_regclass('public.connection_asks') is null then
    raise notice 'permission_zero skipped: connection_asks not present'; return;
  end if;

  execute $f$
    create or replace function public.dismiss_connection_ask(p_ask_id uuid)
    returns void
    language plpgsql security definer set search_path to 'public' as $b$
      declare
        v_ask public.connection_asks%rowtype;
      begin
        select * into v_ask from public.connection_asks where id = p_ask_id for update;
        if v_ask.id is null then
          raise exception 'connection ask not found' using errcode = 'P0002';
        end if;
        if v_ask.status <> 'pending' then
          raise exception 'this connection ask is no longer pending' using errcode = '22023';
        end if;
        update public.connection_asks
           set status = 'dismissed',
               decided_by = (select auth.uid()),
               decided_at = now(),
               updated_at = now()
         where id = p_ask_id and status = 'pending';
      end $b$;
    $f$;
end $$;

do $$
begin
  if to_regclass('public.integrations') is null then
    raise notice 'permission_zero skipped: integrations not present'; return;
  end if;

  execute 'drop policy if exists integrations_insert on public.integrations';
  execute 'create policy integrations_insert on public.integrations for insert to authenticated
             with check (public.is_activity_space_member(activity_space_id))';
  execute 'drop policy if exists integrations_update on public.integrations';
  execute 'create policy integrations_update on public.integrations for update to authenticated
             using (public.is_activity_space_member(activity_space_id))
             with check (public.is_activity_space_member(activity_space_id))';
  execute 'drop policy if exists integrations_delete on public.integrations';
  execute 'create policy integrations_delete on public.integrations for delete to authenticated
             using (public.is_activity_space_member(activity_space_id))';
end $$;
