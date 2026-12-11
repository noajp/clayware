-- The display ids already written twice in one Space get one owner each.
--
-- Where two Objects of a Space share a prefix, the oldest keeps it and the
-- ids its Elements carry. Each later one takes the next free suffix of that
-- prefix (OBJ -> OBJ2, HIRE -> HIRE2), and those of its Elements whose id
-- another Element of the Space also shows take the new prefix with the same
-- number (ELE_OBJ-005 -> ELE_OBJ2-005). Each such Element's history says
-- which id it had, so an id quoted before this can still be traced. If an id
-- is still shown twice in a Space afterwards (an Element moved out of the
-- later Object), the migration stops rather than guess which one to change.
--
-- Runs after 20270318090000, whose triggers keep these from coming back.
--
-- Guarded: preview branches replay this folder on an EMPTY database.
do $migration$
declare
  v_obj record;
  v_taken text[];
  v_new text;
  v_n int;
  v_el record;
  v_new_id text;
begin
  if to_regclass('public.objects') is null or to_regclass('public.elements') is null
     or to_regclass('public.element_activity') is null
     or to_regprocedure('alcon_internal.element_display_number(text, text)') is null then
    raise notice 'duplicate element id renumbering skipped: base schema not present';
    return;
  end if;
  set local lock_timeout = '5s';

  for v_obj in
    select o.id, o.prefix, o.activity_space_id
    from (
      select o.*, row_number() over (partition by o.activity_space_id, upper(o.prefix)
                                     order by o.created_at, o.id) as rn
      from public.objects o
      where o.prefix is not null and o.prefix <> '' and o.activity_space_id is not null
    ) o
    where o.rn > 1
    order by o.activity_space_id, upper(o.prefix), o.rn
  loop
    select array_agg(upper(x.prefix)) into v_taken
    from public.objects x
    where x.activity_space_id = v_obj.activity_space_id and x.prefix is not null and x.prefix <> '';

    -- The next suffix no Object of the Space uses and no Element of it shows.
    v_n := 2;
    loop
      v_new := upper(v_obj.prefix) || v_n::text;
      exit when not (v_new = any(v_taken))
        and not exists (
          select 1 from public.elements e join public.objects x on x.id = e.object_id
          where x.activity_space_id = v_obj.activity_space_id
            and alcon_internal.element_display_number(e.display_id, v_new) is not null);
      v_n := v_n + 1;
    end loop;

    update public.objects set prefix = v_new where id = v_obj.id;

    for v_el in
      select e.id, e.display_id, alcon_internal.element_display_number(e.display_id, v_obj.prefix) as n
      from public.elements e
      where e.object_id = v_obj.id
        and alcon_internal.element_display_number(e.display_id, v_obj.prefix) is not null
        and exists (
          select 1 from public.elements x join public.objects xo on xo.id = x.object_id
          where x.id <> e.id
            and xo.activity_space_id = v_obj.activity_space_id
            and alcon_internal.element_display_number(x.display_id, v_obj.prefix)
                = alcon_internal.element_display_number(e.display_id, v_obj.prefix))
    loop
      v_new_id := 'ELE_' || v_new || '-' || lpad(v_el.n::text, 3, '0');
      update public.elements set display_id = v_new_id where id = v_el.id;
      insert into public.element_activity (element_id, kind, detail, author, actor_id)
      values (v_el.id, 'note',
              'ID changed from ' || regexp_replace(v_el.display_id, '^(ELE|el)_', '')
                || ' to ' || v_new || '-' || lpad(v_el.n::text, 3, '0')
                || ' (another Element of this Space had the same ID)',
              'System', null);
    end loop;

    raise notice 'Object % prefix % -> %', v_obj.id, v_obj.prefix, v_new;
  end loop;

  if exists (
    select 1 from public.elements e join public.objects o on o.id = e.object_id
    where o.activity_space_id is not null
    group by o.activity_space_id, upper(regexp_replace(e.display_id, '^(ELE|el)_', ''))
    having count(*) > 1
  ) then
    raise exception 'An Element display id is still shown twice in one Space; renumber it by hand';
  end if;
end
$migration$;
