-- Fields on Objects and Portfolios.
--
-- A Space defines its own fields for each kind of thing: an Element field
-- (as before), an Object field, or a Portfolio field. `custom_columns.applies_to`
-- says which. Object and Portfolio fields belong to the Space
-- (activity_space_id) and show on every Object or Portfolio of that Space;
-- they need no placement.
--
-- Values: an Object's value is keyed by object_id (the column already
-- exists), a Portfolio's by the new strategy_id. Exactly one of element_id,
-- object_id and strategy_id is set.
--
-- Who may write: an Element value as before (custom_column_fits). An Object
-- value, whoever can see the Object; a Portfolio value, whoever can edit the
-- Portfolio. The field must be of that kind and of the thing's Space
-- (custom_column_fits_record).
--
-- Guarded with to_regclass: preview branches replay supabase/migrations/ on
-- an EMPTY database, so the block no-ops when the base tables are missing.
do $$
begin
  if to_regclass('public.custom_columns') is null
     or to_regclass('public.custom_column_values') is null
     or to_regclass('public.strategies') is null
     or to_regclass('public.objects') is null then
    raise notice 'base tables missing - skipping portfolio/object fields (preview replay)';
    return;
  end if;

  -- ── What a field is for ──────────────────────────────────────────────
  execute $sql$
    alter table public.custom_columns
      add column if not exists applies_to text not null default 'element'
  $sql$;
  execute 'alter table public.custom_columns drop constraint if exists custom_columns_applies_to_check';
  execute $sql$
    alter table public.custom_columns add constraint custom_columns_applies_to_check check (
      applies_to in ('element', 'object', 'portfolio')
      and (applies_to = 'element' or activity_space_id is not null)
    )
  $sql$;
  execute $sql$
    create index if not exists idx_custom_columns_space_applies
      on public.custom_columns(activity_space_id, applies_to) where activity_space_id is not null
  $sql$;

  -- ── Portfolio values ─────────────────────────────────────────────────
  execute $sql$
    alter table public.custom_column_values
      add column if not exists strategy_id uuid references public.strategies(id) on delete cascade
  $sql$;
  execute 'alter table public.custom_column_values drop constraint if exists custom_column_values_target_check';
  execute $sql$
    alter table public.custom_column_values add constraint custom_column_values_target_check
      check (num_nonnulls(element_id, object_id, strategy_id) = 1)
  $sql$;
  execute $sql$
    create unique index if not exists custom_column_values_column_strategy_uidx
      on public.custom_column_values(column_id, strategy_id) where strategy_id is not null
  $sql$;
  execute $sql$
    create index if not exists custom_column_values_strategy_id_idx
      on public.custom_column_values(strategy_id) where strategy_id is not null
  $sql$;

  -- ── Which field fits which thing ─────────────────────────────────────
  -- An Element value takes only an Element field.
  execute $sql$
    create or replace function alcon_internal.custom_column_fits(p_column uuid, p_element uuid, p_object uuid)
     RETURNS boolean
     LANGUAGE sql
     STABLE SECURITY DEFINER
     SET search_path TO 'public'
    as $fn$
      select auth.uid() is not null and p_element is not null and exists (
        select 1 from public.custom_columns c
         where c.id = p_column and c.applies_to = 'element' and (
           (c.owner_user_id is not null and c.owner_user_id = auth.uid())
           or (c.object_id is not null and alcon_internal.element_homed_in(p_element, c.object_id))
           or (c.activity_space_id is not null and exists (
                select 1 from public.custom_column_placements pl
                 where pl.column_id = c.id
                   and ((pl.object_id is not null and alcon_internal.element_homed_in(p_element, pl.object_id))
                        or (pl.owner_user_id is not null and pl.owner_user_id = auth.uid()))))));
    $fn$
  $sql$;
  -- An Object or Portfolio value takes a field of that kind from its Space.
  execute $sql$
    create or replace function alcon_internal.custom_column_fits_record(p_column uuid, p_object uuid, p_strategy uuid)
     RETURNS boolean
     LANGUAGE sql
     STABLE SECURITY DEFINER
     SET search_path TO 'public'
    as $fn$
      select auth.uid() is not null and exists (
        select 1 from public.custom_columns c
         where c.id = p_column and c.activity_space_id is not null and (
           (p_object is not null and p_strategy is null and c.applies_to = 'object'
              and c.activity_space_id = alcon_internal.object_home_space(p_object))
           or (p_strategy is not null and p_object is null and c.applies_to = 'portfolio'
              and c.activity_space_id = alcon_internal.strategy_space(p_strategy))));
    $fn$
  $sql$;
  execute 'revoke all on function alcon_internal.custom_column_fits_record(uuid, uuid, uuid) from public, anon';
  execute 'grant execute on function alcon_internal.custom_column_fits_record(uuid, uuid, uuid) to authenticated';

  -- ── Who reads and writes a value ─────────────────────────────────────
  execute 'drop policy if exists custom_column_values_select on public.custom_column_values';
  execute $sql$
    create policy custom_column_values_select on public.custom_column_values for select using (
      column_id in (select alcon_internal.readable_column_ids())
      and (
        (element_id is not null and element_id in (select alcon_internal.visible_element_ids()))
        or (object_id is not null and object_id in (select alcon_internal.visible_object_ids()))
        or (strategy_id is not null and public.user_can_read_strategy(strategy_id))
      )
    )
  $sql$;
  execute 'drop policy if exists custom_column_values_insert on public.custom_column_values';
  execute $sql$
    create policy custom_column_values_insert on public.custom_column_values for insert with check (
      alcon_internal.user_can_see_custom_column(column_id)
      and (
        (element_id is not null and public.user_can_see_element(element_id)
           and alcon_internal.custom_column_fits(column_id, element_id, object_id))
        or (object_id is not null and public.user_can_see_object(object_id)
           and alcon_internal.custom_column_fits_record(column_id, object_id, null))
        or (strategy_id is not null and alcon_internal.user_can_edit_strategy(strategy_id)
           and alcon_internal.custom_column_fits_record(column_id, null, strategy_id))
      )
    )
  $sql$;
  execute 'drop policy if exists custom_column_values_update on public.custom_column_values';
  execute $sql$
    create policy custom_column_values_update on public.custom_column_values for update using (
      column_id in (select alcon_internal.readable_column_ids())
      and (
        (element_id is not null and element_id in (select alcon_internal.visible_element_ids())
           and public.user_can_see_element(element_id))
        or (object_id is not null and object_id in (select alcon_internal.visible_object_ids())
           and public.user_can_see_object(object_id))
        or (strategy_id is not null and alcon_internal.user_can_edit_strategy(strategy_id))
      )
    ) with check (
      alcon_internal.user_can_see_custom_column(column_id)
      and (
        (element_id is not null and public.user_can_see_element(element_id)
           and alcon_internal.custom_column_fits(column_id, element_id, object_id))
        or (object_id is not null and public.user_can_see_object(object_id)
           and alcon_internal.custom_column_fits_record(column_id, object_id, null))
        or (strategy_id is not null and alcon_internal.user_can_edit_strategy(strategy_id)
           and alcon_internal.custom_column_fits_record(column_id, null, strategy_id))
      )
    )
  $sql$;
  execute 'drop policy if exists custom_column_values_delete on public.custom_column_values';
  execute $sql$
    create policy custom_column_values_delete on public.custom_column_values for delete using (
      column_id in (select alcon_internal.readable_column_ids())
      and (
        (element_id is not null and element_id in (select alcon_internal.visible_element_ids())
           and public.user_can_see_element(element_id))
        or (object_id is not null and object_id in (select alcon_internal.visible_object_ids())
           and public.user_can_see_object(object_id))
        or (strategy_id is not null and alcon_internal.user_can_edit_strategy(strategy_id))
      )
    )
  $sql$;

  -- ── A Person value names someone of the thing's Space ─────────────────
  execute $sql$
    create or replace function alcon_internal.custom_column_values_check_person()
     RETURNS trigger
     LANGUAGE plpgsql
     SECURITY DEFINER
     SET search_path TO 'public'
    AS $fn$
    declare
      v_type text;
      v_ids text[];
      v_id text;
      v_worker uuid;
      v_space uuid;
      v_person uuid;
      v_ok boolean;
    begin
      if auth.uid() is null then return new; end if;  -- service role
      if tg_op = 'UPDATE'
         and new.value is not distinct from old.value
         and new.column_id is not distinct from old.column_id
         and new.element_id is not distinct from old.element_id
         and new.object_id is not distinct from old.object_id
         and new.strategy_id is not distinct from old.strategy_id then
        return new;
      end if;
      select c.column_type into v_type from public.custom_columns c where c.id = new.column_id;
      if v_type is distinct from 'person' or new.value is null or jsonb_typeof(new.value) = 'null' then
        return new;
      end if;
      if jsonb_typeof(new.value) = 'string' then
        v_ids := array[new.value #>> '{}'];
      elsif jsonb_typeof(new.value) = 'array'
            and not exists (select 1 from jsonb_array_elements(new.value) x where jsonb_typeof(x) <> 'string') then
        select coalesce(array_agg(x), '{}') into v_ids from jsonb_array_elements_text(new.value) x;
      else
        raise exception 'a Person value is a Worker id or a list of Worker ids' using errcode = '22023';
      end if;
      if new.strategy_id is not null then
        v_space := alcon_internal.strategy_space(new.strategy_id);
      elsif new.element_id is null then
        v_space := alcon_internal.object_home_space(new.object_id);
      end if;
      foreach v_id in array v_ids loop
        v_worker := null;
        if v_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
          v_worker := v_id::uuid;
        end if;
        if v_worker is null then
          v_ok := false;
        elsif new.element_id is not null then
          v_ok := public.worker_assignable(v_worker, new.element_id);
        elsif v_space is not null then
          v_ok := alcon_internal.user_can_list_worker(v_worker)
                  and alcon_internal.worker_in_space(v_worker, v_space);
        elsif new.object_id is not null then
          select w.user_id into v_person from public.workers w where w.id = v_worker;
          v_ok := alcon_internal.user_can_list_worker(v_worker)
                  and (v_person is null or alcon_internal.user_can_see_object_as(new.object_id, v_person));
        else
          v_ok := false;
        end if;
        if not coalesce(v_ok, false) then
          raise exception 'this Worker cannot be set here: they are outside its Space or cannot see it'
            using errcode = '42501', hint = 'alcon:person_outside_boundary';
        end if;
      end loop;
      return new;
    end
    $fn$
  $sql$;
end $$;
