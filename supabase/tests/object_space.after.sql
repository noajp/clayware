set client_min_messages = warning;

-- The column changes nothing anyone is shown or may do.
select t.capture('after');
select t.ok((select count(*) > 5000 from t.answers where label = 'before'), 'the oracle asked');
select t.same();

-- The backfill: the Domain's Space, or a linked Domain's; nothing else moved.
select t.equal((select string_agg(t.n(id) || '=' || coalesce(t.n(activity_space_id), '-'), ' ' order by t.n(id)) from public.objects),
               'o_archived=s1 o_linked=s1 o_nolead=s1 o_nospace=- o_nowhere=- o_open=s1 o_other=s2 o_private=s1 o_shared=s1', 'the Objects'' Spaces');
select t.ok(not exists (select 1 from public.objects o join t.object_rows r on r.id = o.id
                         where md5((to_jsonb(o) - 'activity_space_id')::text) <> r.hash), 'the other columns of the Objects are as they were');
