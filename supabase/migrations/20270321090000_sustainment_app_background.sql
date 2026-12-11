-- Building an app takes longer than a gateway will wait: the deeper CRM
-- crossed the MCP proxy's 30 seconds and came back 504, while the chat
-- slice is 110. So the request lands first, as a row that says it is being
-- built, and the builder finishes behind the response. A failure is kept
-- on the row, where the page can say it, instead of vanishing with the call.
-- Guarded: preview branches replay this on an empty database.

do $$
begin
  if to_regclass('public.sustainments') is null
     or to_regprocedure('public.create_sustainment_app(uuid, text, text, text, text, jsonb)') is null then
    raise notice 'sustainment app background skipped: free app not present'; return;
  end if;

  execute $sql$
    alter table public.sustainments
      add column if not exists app_building boolean not null default false,
      add column if not exists app_error text
  $sql$;

  -- The same creation, with the source allowed to be absent: no source yet
  -- means the builder is still writing it.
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
      if p_source is not null and jsonb_typeof(p_source) <> 'object' then
        raise exception 'An app is required.';
      end if;

      insert into public.sustainments (
        activity_space_id, name, icon, description, order_index, created_by,
        app_request, app_source, app_revision, app_building)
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
        case when p_source is null then 0 else 1 end,
        p_source is null)
      returning * into v_row;
      return v_row;
    end
    $fn$
  $sql$;
end $$;
