-- memory-search-lexical: Enhance search_memories with exact substring match (1.0),
-- title word_similarity, and token-match ratio while keeping the exact post-drop_domains
-- return table shape.

do $$
begin
  if to_regclass('public.memories') is not null then
    execute $sql$
      create or replace function public.search_memories(
        p_query text,
        p_space_id uuid DEFAULT NULL::uuid,
        p_element_id uuid DEFAULT NULL::uuid,
        p_limit integer DEFAULT 20
      )
      RETURNS TABLE(
        id uuid,
        layer text,
        kind text,
        status text,
        scope text,
        activity_space_id uuid,
        user_id uuid,
        title text,
        gist text,
        body text,
        topic_key text,
        element_id uuid,
        strategy_id uuid,
        integration_name text,
        origin text,
        created_by uuid,
        pinned boolean,
        use_count integer,
        last_used_at timestamp with time zone,
        created_at timestamp with time zone,
        score real
      )
      LANGUAGE sql
      STABLE
      SET search_path TO 'public', 'extensions'
      AS $fn$
        with q as (
          select
            trim(coalesce(p_query, '')) as raw,
            lower(trim(coalesce(p_query, ''))) as low,
            (
              select coalesce(array_agg(tok), '{}'::text[])
              from (
                select distinct t as tok
                from unnest(regexp_split_to_array(lower(trim(coalesce(p_query, ''))), '[\s　,、。・/]+')) as t
                where char_length(t) >= 2
              ) toks
            ) as tokens
        )
        select m.id, m.layer, m.kind, m.status, m.scope, m.activity_space_id, m.user_id,
          m.title, m.gist, m.body, m.topic_key, m.element_id, m.strategy_id,
          m.integration_name, m.origin, m.created_by, m.pinned, m.use_count,
          m.last_used_at, m.created_at,
          (found.rank
            + case when p_element_id is not null and m.element_id = p_element_id then 0.25 else 0 end
            + case when m.layer = 'durable' then 0.05 else 0 end)::real as score
        from public.memories m
        cross join q
        cross join lateral (
          select greatest(
            case
              when q.low <> '' and (
                strpos(lower(m.title), q.low) > 0
                or strpos(lower(coalesce(m.gist, '')), q.low) > 0
                or strpos(lower(coalesce(m.search_text, '')), q.low) > 0
              ) then 1.0
              else 0.0
            end,
            extensions.word_similarity(q.raw, m.search_text),
            extensions.word_similarity(m.title, q.raw),
            extensions.word_similarity(m.title || ' ' || coalesce(m.gist, ''), q.raw),
            case
              when coalesce(array_length(q.tokens, 1), 0) > 0 then (
                select count(*)::double precision / array_length(q.tokens, 1)
                from unnest(q.tokens) as tok
                where strpos(lower(m.title || ' ' || coalesce(m.gist, '') || ' ' || coalesce(m.search_text, '')), tok) > 0
              )
              else 0.0
            end
          ) as rank
        ) found
        where m.status = 'active'
          and (p_space_id is null or m.activity_space_id = p_space_id or m.scope = 'personal')
          and (q.raw = '' or found.rank >= 0.25)
        order by score desc, m.use_count desc, m.created_at desc
        limit greatest(1, least(coalesce(p_limit, 20), 100))
      $fn$;
    $sql$;

    revoke all on function public.search_memories(text, uuid, uuid, integer) from public, anon;
    grant execute on function public.search_memories(text, uuid, uuid, integer) to authenticated, service_role;
  end if;
end
$$;
