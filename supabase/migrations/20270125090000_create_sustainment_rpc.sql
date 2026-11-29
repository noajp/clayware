-- create_sustainment: the one way a Sustainment comes into being.
--
-- Creating a Sustainment used to be two browser inserts: the row itself,
-- with an order_index computed from the client's possibly stale cache
-- (max + 1 over the rows it happened to have loaded), then its initial
-- functions, with a compensating delete if the second insert failed. The
-- stale cache could persist an order_index that sorted the new Sustainment
-- before existing ones, and the pair of inserts was never atomic.
--
-- This function closes both: order_index is numbered here, in the same
-- statement that inserts (the add_widget pattern), and the Sustainment
-- and its initial functions land in one transaction or not at all. It is
-- security invoker, so the existing RLS on sustainments and
-- sustainment_functions judges the caller exactly as it judges the
-- browser's direct inserts. Every entry — web, internal agent, MCP —
-- creates Sustainments through here.
--
-- Guarded: preview branches replay this on an empty database.

do $$
begin
  if to_regclass('public.sustainments') is null
     or to_regclass('public.sustainment_functions') is null then
    raise notice 'create_sustainment skipped: sustainments tables not present'; return;
  end if;

  execute $sql$
    create or replace function public.create_sustainment(
      p_space_id uuid,
      p_name text,
      p_icon text,
      p_description text,
      p_functions jsonb default '[]'::jsonb
    )
    returns public.sustainments
    language plpgsql
    security invoker
    set search_path = public
    as $fn$
    declare
      v_row public.sustainments;
      v_fn jsonb;
      v_idx integer := 0;
    begin
      if (select auth.uid()) is null then
        raise exception 'Not authenticated';
      end if;
      if p_name is null or length(btrim(p_name)) = 0 then
        raise exception 'A name is required.';
      end if;

      insert into public.sustainments (
        activity_space_id, name, icon, description, order_index, created_by)
      values (
        p_space_id,
        btrim(p_name),
        p_icon,
        nullif(btrim(coalesce(p_description, '')), ''),
        (select coalesce(max(s.order_index), 0) + 1
           from public.sustainments s
          where s.activity_space_id = p_space_id),
        (select auth.uid()))
      returning * into v_row;

      if p_functions is not null and jsonb_typeof(p_functions) = 'array' then
        for v_fn in select * from jsonb_array_elements(p_functions)
        loop
          v_idx := v_idx + 1;
          insert into public.sustainment_functions (
            activity_space_id, sustainment_id, name, icon, template_key,
            differences, definition, status, order_index, created_by)
          values (
            p_space_id,
            v_row.id,
            btrim(coalesce(v_fn->>'name', v_fn->>'template_key', '')),
            v_fn->>'icon',
            v_fn->>'template_key',
            nullif(btrim(coalesce(v_fn->>'differences', '')), ''),
            coalesce(v_fn->'definition', '{}'::jsonb),
            'draft',
            v_idx,
            (select auth.uid()));
        end loop;
      end if;

      return v_row;
    end
    $fn$
  $sql$;

  execute 'revoke all on function public.create_sustainment(uuid, text, text, text, jsonb) from public';
  execute 'grant execute on function public.create_sustainment(uuid, text, text, text, jsonb) to authenticated';
end $$;
