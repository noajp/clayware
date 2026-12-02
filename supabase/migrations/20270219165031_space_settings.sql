-- A Space's settings: one row for the Space, instead of one copy per Domain.
--
-- Element and Object types with their icons, label colours and the risk
-- thresholds were columns of every Domain and shown as one list, merged in
-- the order Domains come (order_index, then the older, then the id). They are
-- space_settings now, one row per Space; Element templates name their Space
-- (element_templates.activity_space_id).
--
-- 1. space_settings. Read by the Space's members and by the people invited to
--    one of its Objects or Domains, who work with its types and labels.
--    Changed by the people who own the Space (its admins too, should a Space
--    ever have any). Every Space has its row: made with it, and here for
--    those there are.
-- 2. The rows take what the Domains hold, by the rules the screen merged them
--    with (Function/settings/spaceCatalog.ts): a type once whatever its case,
--    under its first spelling and with its first icon; a label's first
--    colour; a threshold's first value. A Space that has its row keeps it, so
--    running this again changes nothing.
-- 3. A change names only the keys it is about and is applied by the database
--    (merge_space_setting, change_space_types), so two at once both land.
--    merge_domain_label_colors, which Clay calls, changes the Space's colours
--    too.
-- 4. element_templates: the first of those equal in every field is the
--    Space's; the rest stay on their Domain, and go with it. A row is of a
--    Space or of a Domain.
-- 5. generate_due_soon_notifications reads the Space's thresholds.
--
-- Guarded: preview branches replay this on an empty database.

do $mig$
begin
  if to_regclass('public.activity_spaces') is null or to_regclass('public.activity_space_members') is null
     or to_regclass('public.domains') is null or to_regclass('public.domain_members') is null
     or to_regclass('public.objects') is null or to_regclass('public.object_members') is null
     or to_regclass('public.element_templates') is null or to_regclass('public.notifications') is null
     or to_regprocedure('public.is_activity_space_member(uuid)') is null
     or to_regprocedure('alcon_internal.element_in_archived_work(uuid)') is null
     or to_regprocedure('alcon_internal.user_can_see_element_as(uuid, uuid)') is null
     or to_regprocedure('alcon_internal.my_space_ids()') is null then
    raise notice 'space_settings skipped: base schema not present'; return;
  end if;
  set local lock_timeout = '5s';

  -- 1.
  execute $sql$
    create table if not exists public.space_settings (
      activity_space_id uuid primary key references public.activity_spaces(id) on delete cascade,
      element_types text[] not null default '{}',
      object_types text[] not null default '{}',
      element_type_icons jsonb not null default '{}'::jsonb,
      object_type_icons jsonb not null default '{}'::jsonb,
      label_colors jsonb not null default '{}'::jsonb,
      risk_thresholds jsonb not null default '{}'::jsonb,
      updated_at timestamptz not null default now(),
      check (jsonb_typeof(element_type_icons) = 'object' and jsonb_typeof(object_type_icons) = 'object'
             and jsonb_typeof(label_colors) = 'object' and jsonb_typeof(risk_thresholds) = 'object')
    )
  $sql$;

  execute $sql$
    create or replace function alcon_internal.user_manages_space_settings(p_space uuid)
    returns boolean language sql stable security definer set search_path = '' as $f$
      select exists (select 1 from public.activity_space_members m
                      where m.activity_space_id = p_space and m.user_id = auth.uid() and m.role in ('owner', 'admin'))
    $f$
  $sql$;
  execute $sql$
    create or replace function alcon_internal.user_reads_space_settings(p_space uuid)
    returns boolean language sql stable security definer set search_path = '' as $f$
      select exists (select 1 from public.activity_space_members m
                      where m.activity_space_id = p_space and m.user_id = auth.uid())
          or exists (select 1 from public.object_members om join public.objects o on o.id = om.object_id
                      where om.user_id = auth.uid() and o.activity_space_id = p_space)
          or exists (select 1 from public.domain_members dm join public.domains d on d.id = dm.domain_id
                      where dm.user_id = auth.uid() and d.activity_space_id = p_space)
    $f$
  $sql$;
  execute 'revoke all on function alcon_internal.user_manages_space_settings(uuid) from public, anon';
  execute 'revoke all on function alcon_internal.user_reads_space_settings(uuid) from public, anon';
  execute 'grant execute on function alcon_internal.user_manages_space_settings(uuid) to authenticated, service_role';
  execute 'grant execute on function alcon_internal.user_reads_space_settings(uuid) to authenticated, service_role';

  execute 'alter table public.space_settings enable row level security';
  execute 'revoke all on public.space_settings from public, anon, authenticated';
  execute 'grant select, update on public.space_settings to authenticated';
  execute 'grant all on public.space_settings to service_role';
  execute 'drop policy if exists space_settings_select on public.space_settings';
  execute 'create policy space_settings_select on public.space_settings for select to authenticated
    using (alcon_internal.user_reads_space_settings(activity_space_id))';
  execute 'drop policy if exists space_settings_update on public.space_settings';
  execute 'create policy space_settings_update on public.space_settings for update to authenticated
    using (alcon_internal.user_manages_space_settings(activity_space_id))
    with check (alcon_internal.user_manages_space_settings(activity_space_id))';

  execute $sql$
    create or replace function alcon_internal.activity_spaces_have_settings()
    returns trigger language plpgsql security definer set search_path = '' as $f$
    begin
      insert into public.space_settings (activity_space_id) values (new.id) on conflict do nothing;
      return null;
    end
    $f$
  $sql$;
  execute 'revoke all on function alcon_internal.activity_spaces_have_settings() from public';
  execute 'drop trigger if exists activity_spaces_have_settings on public.activity_spaces';
  execute 'create trigger activity_spaces_have_settings after insert on public.activity_spaces
    for each row execute function alcon_internal.activity_spaces_have_settings()';

  -- 2. `d` numbers a Space's Domains in their order; the first to have a
  -- name, an icon, a colour or a value has it.
  execute $sql$
    with d as (
      select dm.*, row_number() over (partition by dm.activity_space_id
               order by coalesce(dm.order_index, 0), dm.created_at, dm.id) as nth
        from public.domains dm
       where dm.activity_space_id is not null
         and not exists (select 1 from public.space_settings s where s.activity_space_id = dm.activity_space_id)
    ),
    listed as (
      select d.activity_space_id as space, 'element' as kind, d.nth, x.ord, x.value #>> '{}' as name
        from d cross join lateral jsonb_array_elements(
          case when jsonb_typeof(d.element_types) = 'array' then d.element_types else '[]'::jsonb end) with ordinality as x(value, ord)
       where jsonb_typeof(x.value) = 'string'
      union all
      select d.activity_space_id, 'object', d.nth, x.ord, x.name
        from d cross join lateral unnest(d.object_types) with ordinality as x(name, ord)
       where x.name is not null
    ),
    types as (
      select distinct on (space, kind, lower(name)) space, kind, name, nth, ord
        from listed order by space, kind, lower(name), nth, ord
    ),
    drawn as (
      select d.activity_space_id as space, 'element' as kind, d.nth, x.key, x.value
        from d cross join lateral jsonb_each(
          case when jsonb_typeof(d.element_type_icons) = 'object' then d.element_type_icons else '{}'::jsonb end) as x
      union all
      select d.activity_space_id, 'object', d.nth, x.key, x.value
        from d cross join lateral jsonb_each(
          case when jsonb_typeof(d.object_type_icons) = 'object' then d.object_type_icons else '{}'::jsonb end) as x
    ),
    icons as (
      select distinct on (i.space, i.kind, lower(i.key)) i.space, i.kind, t.name, i.value
        from drawn i join types t on t.space = i.space and t.kind = i.kind and lower(t.name) = lower(i.key)
       where jsonb_typeof(i.value) = 'string' and i.value #>> '{}' <> ''
       order by i.space, i.kind, lower(i.key), i.nth, length(i.key), i.key
    ),
    colors as (
      select distinct on (d.activity_space_id, x.key) d.activity_space_id as space, x.key, x.value
        from d cross join lateral jsonb_each(
          case when jsonb_typeof(d.label_colors) = 'object' then d.label_colors else '{}'::jsonb end) as x
       order by d.activity_space_id, x.key, d.nth
    ),
    thresholds as (
      select distinct on (d.activity_space_id, x.key) d.activity_space_id as space, x.key, x.value
        from d cross join lateral jsonb_each(
          case when jsonb_typeof(d.risk_thresholds) = 'object' then d.risk_thresholds else '{}'::jsonb end) as x
       where jsonb_typeof(x.value) <> 'null'
       order by d.activity_space_id, x.key, d.nth
    )
    insert into public.space_settings
      (activity_space_id, element_types, object_types, element_type_icons, object_type_icons, label_colors, risk_thresholds)
    select s.id,
      coalesce((select array_agg(t.name order by t.nth, t.ord) from types t where t.space = s.id and t.kind = 'element'), '{}'),
      coalesce((select array_agg(t.name order by t.nth, t.ord) from types t where t.space = s.id and t.kind = 'object'), '{}'),
      coalesce((select jsonb_object_agg(i.name, i.value) from icons i where i.space = s.id and i.kind = 'element'), '{}'),
      coalesce((select jsonb_object_agg(i.name, i.value) from icons i where i.space = s.id and i.kind = 'object'), '{}'),
      coalesce((select jsonb_object_agg(c.key, c.value) from colors c where c.space = s.id), '{}'),
      coalesce((select jsonb_object_agg(r.key, r.value) from thresholds r where r.space = s.id), '{}')
    from public.activity_spaces s
    on conflict (activity_space_id) do nothing
  $sql$;

  -- 3. Both run as the caller: the row's own policies say who may.
  execute $sql$
    create or replace function public.merge_space_setting(p_space_id uuid, p_key text, p_set jsonb, p_remove text[])
    returns jsonb language plpgsql set search_path = '' as $f$
    declare
      v_result jsonb;
    begin
      if p_key is null or p_key not in ('element_type_icons', 'object_type_icons', 'label_colors', 'risk_thresholds') then
        raise exception 'Unknown setting' using errcode = '22023';
      end if;
      execute format('update public.space_settings
        set %1$I = (%1$I || coalesce($2, ''{}''::jsonb)) - coalesce($3, ''{}''::text[]), updated_at = now()
        where activity_space_id = $1 returning %1$I', p_key)
        into v_result using p_space_id, p_set, p_remove;
      if v_result is null then
        raise exception 'Only an owner of this Space can change its settings' using errcode = '42501';
      end if;
      return v_result;
    end
    $f$
  $sql$;
  -- A type added (once, whatever its case) or removed with its icon.
  execute $sql$
    create or replace function public.change_space_types(p_space_id uuid, p_kind text, p_add text, p_remove text)
    returns text[] language plpgsql set search_path = '' as $f$
    declare
      v_types text[];
      v_icons jsonb;
      v_add text := nullif(btrim(p_add), '');
    begin
      if p_kind is null or p_kind not in ('element', 'object') then
        raise exception 'Unknown kind of type' using errcode = '22023';
      end if;
      execute format('select %I, %I from public.space_settings where activity_space_id = $1 for update',
                     p_kind || '_types', p_kind || '_type_icons')
        into v_types, v_icons using p_space_id;
      if v_types is null then
        raise exception 'Only an owner of this Space can change its settings' using errcode = '42501';
      end if;
      if p_remove is not null then
        select coalesce(array_agg(x.name order by x.ord), '{}') into v_types
          from unnest(v_types) with ordinality as x(name, ord) where lower(x.name) <> lower(p_remove);
        select coalesce(jsonb_object_agg(x.key, x.value), '{}') into v_icons
          from jsonb_each(v_icons) as x where lower(x.key) <> lower(p_remove);
      end if;
      if v_add is not null and not exists (select 1 from unnest(v_types) as x(name) where lower(x.name) = lower(v_add)) then
        v_types := v_types || (upper(left(v_add, 1)) || substr(v_add, 2));
      end if;
      execute format('update public.space_settings set %I = $2, %I = $3, updated_at = now() where activity_space_id = $1',
                     p_kind || '_types', p_kind || '_type_icons')
        using p_space_id, v_types, v_icons;
      return v_types;
    end
    $f$
  $sql$;
  execute 'revoke all on function public.merge_space_setting(uuid, text, jsonb, text[]) from public, anon';
  execute 'revoke all on function public.change_space_types(uuid, text, text, text) from public, anon';
  execute 'grant execute on function public.merge_space_setting(uuid, text, jsonb, text[]) to authenticated, service_role';
  execute 'grant execute on function public.change_space_types(uuid, text, text, text) to authenticated, service_role';

  execute $sql$
    create or replace function public.merge_domain_label_colors(p_domain_id uuid, p_set jsonb, p_remove text[])
    returns jsonb language plpgsql set search_path = public, pg_catalog as $f$
    declare
      v_result jsonb;
      v_space uuid;
    begin
      update domains
      set label_colors = (coalesce(label_colors, '{}'::jsonb) || coalesce(p_set, '{}'::jsonb))
                          - coalesce(p_remove, '{}'::text[]),
          updated_at = now()
      where id = p_domain_id
      returning label_colors, activity_space_id into v_result, v_space;

      if v_result is null then
        raise exception 'Domain not found or not accessible'
          using errcode = 'P0002';
      end if;
      -- The colours shown are the Space's.
      if v_space is not null then
        return public.merge_space_setting(v_space, 'label_colors', p_set, p_remove);
      end if;
      return v_result;
    end
    $f$
  $sql$;

  -- 4.
  execute 'alter table public.element_templates add column if not exists activity_space_id uuid
    references public.activity_spaces(id) on delete cascade';
  execute 'alter table public.element_templates alter column domain_id drop not null';
  execute 'create index if not exists element_templates_activity_space_id_idx on public.element_templates (activity_space_id)';
  execute $sql$
    with alike as (
      select t.id, t.activity_space_id as held, coalesce(t.activity_space_id, d.activity_space_id) as space,
        row_number() over (
          partition by coalesce(t.activity_space_id, d.activity_space_id), lower(btrim(t.name, E' \t\n\r')),
            t.type, t.status, t.priority, t.description, t.estimated_hours,
            (select array_agg(x order by x) from jsonb_array_elements_text(
               case when jsonb_typeof(t.labels) = 'array' then t.labels else '[]'::jsonb end) as x),
            (select array_agg(x order by x) from jsonb_array_elements_text(
               case when jsonb_typeof(t.assignee_worker_ids) = 'array' then t.assignee_worker_ids else '[]'::jsonb end) as x)
          order by t.activity_space_id nulls last, coalesce(d.order_index, 0), d.created_at, d.id, t.order_index, t.name, t.id) as nth
        from public.element_templates t left join public.domains d on d.id = t.domain_id
    )
    update public.element_templates t set activity_space_id = a.space, domain_id = null
      from alike a where a.id = t.id and a.nth = 1 and a.held is null and a.space is not null
  $sql$;
  execute 'alter table public.element_templates drop constraint if exists element_templates_one_home';
  execute 'alter table public.element_templates add constraint element_templates_one_home
    check (num_nonnulls(activity_space_id, domain_id) = 1)';
  execute 'drop policy if exists element_templates_select on public.element_templates';
  execute 'create policy element_templates_select on public.element_templates for select to authenticated
    using (activity_space_id in (select alcon_internal.my_space_ids()) or user_can_read_domain(domain_id))';
  execute 'drop policy if exists element_templates_insert on public.element_templates';
  execute $p$create policy element_templates_insert on public.element_templates for insert to authenticated
    with check (alcon_internal.user_manages_space_settings(activity_space_id)
                or user_has_domain_role(domain_id, array['owner', 'admin']))$p$;
  execute 'drop policy if exists element_templates_update on public.element_templates';
  execute $p$create policy element_templates_update on public.element_templates for update to authenticated
    using (alcon_internal.user_manages_space_settings(activity_space_id)
           or user_has_domain_role(domain_id, array['owner', 'admin']))
    with check (alcon_internal.user_manages_space_settings(activity_space_id)
                or user_has_domain_role(domain_id, array['owner', 'admin']))$p$;
  execute 'drop policy if exists element_templates_delete on public.element_templates';
  execute $p$create policy element_templates_delete on public.element_templates for delete to authenticated
    using (alcon_internal.user_manages_space_settings(activity_space_id)
           or user_has_domain_role(domain_id, array['owner', 'admin']))$p$;

  -- 5.
  execute $sql$
    create or replace function public.generate_due_soon_notifications()
    returns void language plpgsql security definer set search_path = public, pg_catalog as $f$
    begin
      insert into notifications (recipient_id, kind, element_id, title, body)
      select c.recipient_id, 'due_soon', c.element_id, c.title, c.body
      from (
        select distinct
          e.id as element_id,
          w.user_id as recipient_id,
          coalesce(e.title, 'Untitled') || ' is due ' || to_char(e.due_date, 'YYYY-MM-DD') as title,
          'Due ' || to_char(e.due_date, 'YYYY-MM-DD') as body
        from elements e
        join objects o on o.id = e.object_id
        left join space_settings s on s.activity_space_id = o.activity_space_id
        join lateral (
          select case
            when jsonb_typeof(s.risk_thresholds -> 'due_soon_days') = 'number'
                 and (s.risk_thresholds ->> 'due_soon_days')::numeric > 0
                 and (s.risk_thresholds ->> 'due_soon_days')::numeric <= 3650
            then (s.risk_thresholds ->> 'due_soon_days')::numeric
            else 3
          end as due_soon_days
        ) t on true
        join element_assignees ea on ea.element_id = e.id
        join workers w on w.id = ea.worker_id
        where w.user_id is not null
          and e.status in ('backlog', 'todo')
          and e.due_date is not null
          and e.due_date >= current_date
          and e.due_date <= current_date + make_interval(days => t.due_soon_days::int)
          and not alcon_internal.element_in_archived_work(e.id)
          and alcon_internal.user_can_see_element_as(e.id, w.user_id)
      ) c
      where c.body is distinct from (
        select n.body
        from notifications n
        where n.element_id = c.element_id
          and n.recipient_id = c.recipient_id
          and n.kind = 'due_soon'
        order by n.created_at desc
        limit 1
      );
    end
    $f$
  $sql$;
end $mig$;
