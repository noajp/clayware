-- A Sustainment as a free-standing app. The person says what they want, a
-- builder writes one small web app for exactly that request, and the app
-- runs sandboxed in the page with one shared JSON state. No definition
-- document stands between the request and the app; the functions and their
-- ledger stay for the apps already built on them.
--
-- The app lives on the Sustainment row itself: the request it was built
-- from, its source (title, html, css, js, and how its data is laid out),
-- its state, and a revision that moves when the app is rebuilt. Reading
-- follows the row (every member); rebuilding follows the row too (whoever
-- made it, or the Space's owner). Saving data is every member's, so the
-- state merge is its own function: it checks membership itself and touches
-- nothing but the state, top-level key by key, so two people saving
-- different keys at once both keep theirs.
--
-- Guarded: preview branches replay this on an empty database.

do $$
begin
  if to_regclass('public.sustainments') is null
     or to_regprocedure('public.is_activity_space_member(uuid)') is null then
    raise notice 'sustainment free app skipped: sustainments or its membership functions not present'; return;
  end if;

  execute $sql$
    alter table public.sustainments
      add column if not exists app_request text,
      add column if not exists app_source jsonb
        check (app_source is null or (jsonb_typeof(app_source) = 'object' and octet_length(app_source::text) <= 200000)),
      add column if not exists app_state jsonb not null default '{}'::jsonb
        check (jsonb_typeof(app_state) = 'object' and octet_length(app_state::text) <= 200000),
      add column if not exists app_revision integer not null default 0
  $sql$;

  -- Creating one: numbered here, in the statement that inserts, as
  -- create_sustainment numbers. Security invoker, so the row's RLS judges
  -- the caller.
  execute $sql$
    create or replace function public.create_sustainment_app(
      p_space_id uuid,
      p_name text,
      p_icon text,
      p_description text,
      p_request text,
      p_source jsonb
    )
    returns public.sustainments
    language plpgsql
    security invoker
    set search_path = public
    as $fn$
    declare
      v_row public.sustainments;
    begin
      if (select auth.uid()) is null then
        raise exception 'Not authenticated';
      end if;
      if p_name is null or length(btrim(p_name)) = 0 then
        raise exception 'A name is required.';
      end if;
      if p_source is null or jsonb_typeof(p_source) <> 'object' then
        raise exception 'An app is required.';
      end if;

      insert into public.sustainments (
        activity_space_id, name, icon, description, order_index, created_by,
        app_request, app_source, app_revision)
      values (
        p_space_id,
        btrim(p_name),
        p_icon,
        nullif(btrim(coalesce(p_description, '')), ''),
        (select coalesce(max(s.order_index), 0) + 1
           from public.sustainments s
          where s.activity_space_id = p_space_id),
        (select auth.uid()),
        p_request,
        p_source,
        1)
      returning * into v_row;
      return v_row;
    end
    $fn$
  $sql$;
  execute 'revoke all on function public.create_sustainment_app(uuid, text, text, text, text, jsonb) from public';
  execute 'grant execute on function public.create_sustainment_app(uuid, text, text, text, text, jsonb) to authenticated';

  -- Sets and removes top-level keys of the state in one statement. The row's
  -- update policy is the maker's and the owner's, but the app's data is the
  -- whole team's to write, so this runs as its owner and checks membership
  -- itself; it can touch nothing but app_state.
  execute $sql$
    create or replace function public.merge_sustainment_app_state(
      p_sustainment_id uuid,
      p_set jsonb default '{}'::jsonb,
      p_unset text[] default '{}'
    )
    returns jsonb
    language plpgsql
    security definer
    set search_path = public
    as $fn$
    declare
      v_state jsonb;
    begin
      if jsonb_typeof(coalesce(p_set, '{}'::jsonb)) <> 'object' then
        raise exception 'A patch must be an object';
      end if;
      update public.sustainments s
         set app_state = (s.app_state - coalesce(p_unset, '{}')) || coalesce(p_set, '{}'::jsonb)
       where s.id = p_sustainment_id
         and s.app_source is not null
         and public.is_activity_space_member(s.activity_space_id)
      returning s.app_state into v_state;
      if v_state is null then
        raise exception 'This app was not found, or you are not a member of its Space.';
      end if;
      return v_state;
    end
    $fn$
  $sql$;
  execute 'revoke all on function public.merge_sustainment_app_state(uuid, jsonb, text[]) from public, anon';
  execute 'grant execute on function public.merge_sustainment_app_state(uuid, jsonb, text[]) to authenticated, service_role';
  -- What building an app spent, in the same rows the file reading counts
  -- against the Space's monthly AI budget. The app has no function, so the
  -- Space is named and membership checked here.
  if to_regclass('public.sustainment_ai_usage') is not null
     and to_regclass('public.activity_space_members') is not null then
    execute $sql$
      create or replace function public.record_sustainment_app_ai_usage(p_space_id uuid, p_model text, p_cost_usd numeric)
      returns void language plpgsql security definer set search_path = public as $f$
      begin
        if (select auth.uid()) is null then raise exception 'Not authenticated'; end if;
        if not exists (
          select 1 from public.activity_space_members m
          where m.activity_space_id = p_space_id and m.user_id = (select auth.uid()) and m.role <> 'viewer'
        ) then
          raise exception 'The Space does not exist, or you cannot see it.' using errcode = '42501';
        end if;
        insert into public.sustainment_ai_usage (activity_space_id, function_id, user_id, model, cost_usd)
        values (p_space_id, null, (select auth.uid()), left(p_model, 100), least(greatest(coalesce(p_cost_usd, 0), 0), 5));
      end
      $f$
    $sql$;
    execute 'revoke all on function public.record_sustainment_app_ai_usage(uuid, text, numeric) from public, anon';
    execute 'grant execute on function public.record_sustainment_app_ai_usage(uuid, text, numeric) to authenticated';
  end if;
end $$;
