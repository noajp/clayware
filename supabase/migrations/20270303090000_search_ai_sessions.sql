-- CUX-18: Full-text substring search across ai_sessions titles and message bodies.
-- Uses SECURITY INVOKER so existing ai_sessions RLS (user_id = auth.uid()) applies strictly.

do $$
begin
  if to_regclass('public.ai_sessions') is not null then
    execute $fn$
      create or replace function public.search_ai_sessions(
        p_space_id uuid,
        p_query text,
        p_limit integer default 20
      )
      returns table (
        id uuid,
        title text,
        updated_at timestamptz,
        snippet text
      )
      language sql
      stable
      security invoker
      set search_path = public
      as $body$
        with params as (
          select
            trim(coalesce(p_query, '')) as q,
            greatest(1, least(coalesce(p_limit, 20), 50)) as lim
        ),
        candidates as (
          select
            s.id,
            coalesce(s.title, '') as title,
            s.updated_at,
            (
              select m->>'content'
              from jsonb_array_elements(coalesce(s.messages, '[]'::jsonb)) as m
              where jsonb_typeof(m) = 'object'
                and coalesce(m->>'content', '') <> ''
                and strpos(lower(coalesce(m->>'content', '')), lower((select q from params))) > 0
              limit 1
            ) as matched_content
          from public.ai_sessions s
          where (p_space_id is null or s.activity_space_id = p_space_id)
            and (select q from params) <> ''
        )
        select
          c.id,
          c.title,
          c.updated_at,
          case
            when c.matched_content is not null then
              left(regexp_replace(c.matched_content, E'\\s+', ' ', 'g'), 140)
            else
              c.title
          end as snippet
        from candidates c
        where strpos(lower(c.title), lower((select q from params))) > 0
           or c.matched_content is not null
        order by c.updated_at desc
        limit (select lim from params);
      $body$;
    $fn$;
  end if;
end
$$;
