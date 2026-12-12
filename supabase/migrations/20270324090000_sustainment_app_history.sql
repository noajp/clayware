-- Who changed a free-standing app, recorded by the server the way an
-- Element's History is: triggers write it, the screen cannot forge it.
-- A company's app is the whole team's to use, so "make the income a million"
-- must leave a name behind. Data changes keep the keys with before and
-- after; code changes keep the revision. Viewers no longer write data, and
-- an app can be narrowed to its maker and the Space's owner.
-- Guarded: preview branches replay this on an empty database.

do $$
begin
  if to_regclass('public.sustainments') is null
     or to_regprocedure('public.is_activity_space_member(uuid)') is null then
    raise notice 'sustainment app history skipped: sustainments not present'; return;
  end if;

  execute $sql$alter table public.sustainments
    add column if not exists app_writers text not null default 'members'
    check (app_writers in ('members', 'owners'))$sql$;

  execute $sql$
    create table if not exists public.sustainment_app_history (
      id uuid primary key default gen_random_uuid(),
      sustainment_id uuid not null references public.sustainments(id) on delete cascade,
      kind text not null check (kind in ('data', 'code')),
      actor uuid,
      actor_name text,
      detail text not null default '',
      changes jsonb not null default '{}'::jsonb,
      created_at timestamptz not null default now()
    )
  $sql$;
  execute 'create index if not exists sustainment_app_history_idx on public.sustainment_app_history (sustainment_id, created_at desc)';
  execute 'alter table public.sustainment_app_history enable row level security';
  execute 'drop policy if exists sustainment_app_history_select on public.sustainment_app_history';
  execute $sql$create policy sustainment_app_history_select on public.sustainment_app_history for select
    using (exists (select 1 from public.sustainments s where s.id = sustainment_id
      and public.is_activity_space_member(s.activity_space_id)))$sql$;
  execute 'revoke all on public.sustainment_app_history from anon, authenticated';
  execute 'grant select on public.sustainment_app_history to authenticated';

  execute $sql$
    create or replace function public.record_sustainment_app_change()
    returns trigger language plpgsql security definer set search_path = public as $fn$
    declare
      v_name text;
      v_changes jsonb := '{}'::jsonb;
      v_key text;
    begin
      if to_regclass('public.profiles') is not null then
        select nullif(btrim(p.display_name), '') into v_name from public.profiles p where p.id = auth.uid();
      end if;
      if new.app_state is distinct from old.app_state then
        for v_key in
          select k from (
            select jsonb_object_keys(coalesce(old.app_state, '{}'::jsonb)) as k
            union select jsonb_object_keys(coalesce(new.app_state, '{}'::jsonb))
          ) keys
          where old.app_state -> k is distinct from new.app_state -> k
        loop
          v_changes := v_changes || jsonb_build_object(v_key, jsonb_build_object(
            'before', old.app_state -> v_key, 'after', new.app_state -> v_key));
        end loop;
        if v_changes <> '{}'::jsonb then
          insert into public.sustainment_app_history (sustainment_id, kind, actor, actor_name, detail, changes)
          values (new.id, 'data', auth.uid(), v_name,
            (select string_agg(k, ', ') from jsonb_object_keys(v_changes) k), v_changes);
        end if;
      end if;
      if new.app_revision is distinct from old.app_revision and new.app_source is not null then
        insert into public.sustainment_app_history (sustainment_id, kind, actor, actor_name, detail, changes)
        values (new.id, 'code', auth.uid(), v_name, 'v' || new.app_revision,
          jsonb_build_object('revision', new.app_revision));
      end if;
      return new;
    end
    $fn$
  $sql$;
  execute 'drop trigger if exists sustainments_record_app_change on public.sustainments';
  execute $sql$create trigger sustainments_record_app_change
    after update of app_state, app_revision on public.sustainments
    for each row execute function public.record_sustainment_app_change()$sql$;

  -- The data write, narrowed: a member who is not a viewer, and when the app
  -- says owners, only its maker or the Space's owner.
  execute $sql$
    create or replace function public.merge_sustainment_app_state(
      p_sustainment_id uuid,
      p_set jsonb default '{}'::jsonb,
      p_unset text[] default '{}'
    )
    returns jsonb language plpgsql security definer set search_path = public as $fn$
    declare v_state jsonb;
    begin
      if jsonb_typeof(coalesce(p_set, '{}'::jsonb)) <> 'object' then
        raise exception 'A patch must be an object';
      end if;
      update public.sustainments s
         set app_state = (s.app_state - coalesce(p_unset, '{}')) || coalesce(p_set, '{}'::jsonb)
       where s.id = p_sustainment_id
         and s.app_source is not null
         and exists (select 1 from public.activity_space_members m
           where m.activity_space_id = s.activity_space_id
             and m.user_id = (select auth.uid()) and m.role <> 'viewer')
         and (s.app_writers = 'members'
           or s.created_by = (select auth.uid())
           or public.is_activity_space_owner(s.activity_space_id))
      returning s.app_state into v_state;
      if v_state is null then
        raise exception 'This app was not found, or you may not write its data.';
      end if;
      return v_state;
    end
    $fn$
  $sql$;
end $$;
