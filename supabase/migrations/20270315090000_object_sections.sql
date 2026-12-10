-- Object sections: named, ordered bands an Object's Elements are filed under
-- (Asana's sections). A section belongs to one Object. Which section an
-- Element sits in is recorded on its link to that Object (element_objects),
-- so an Element that lives in several Objects sits in a section of each.
-- Every Object starts with one section, named 「セクション」, and while an
-- Object has sections each of its Elements sits in one of them: an Element
-- filed under none lands in the first, and deleting a section moves its
-- Elements to the first of the rest. Deleting the last section leaves the
-- Object's Elements outside any section (a plain list).
--
-- Guarded: preview branches replay this folder on an EMPTY database (the
-- base schema lives outside it), so bail out when the tables don't exist.
do $$
begin
  if to_regclass('public.objects') is null or to_regclass('public.element_objects') is null then
    raise notice 'object_sections skipped: objects / element_objects not present';
    return;
  end if;

  execute $ddl$
    create table if not exists public.object_sections (
      id uuid primary key default gen_random_uuid(),
      object_id uuid not null references public.objects(id) on delete cascade,
      name text not null default '',
      order_index integer not null default 0,
      created_by uuid default auth.uid() references auth.users(id) on delete set null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    )
  $ddl$;
  execute 'create index if not exists object_sections_object_id_idx on public.object_sections (object_id, order_index)';
  execute 'alter table public.object_sections enable row level security';
  execute 'grant select, insert, update, delete on public.object_sections to authenticated';

  -- Same reach as the Object's other parts (object_milestones): whoever can
  -- read the Object reads its sections; whoever can work in it changes them.
  execute 'drop policy if exists object_sections_select on public.object_sections';
  execute 'create policy object_sections_select on public.object_sections for select using (public.user_can_read_object(object_id))';
  execute 'drop policy if exists object_sections_insert on public.object_sections';
  execute 'create policy object_sections_insert on public.object_sections for insert with check (public.user_can_see_object(object_id))';
  execute 'drop policy if exists object_sections_update on public.object_sections';
  execute 'create policy object_sections_update on public.object_sections for update using (public.user_can_see_object(object_id)) with check (public.user_can_see_object(object_id))';
  execute 'drop policy if exists object_sections_delete on public.object_sections';
  execute 'create policy object_sections_delete on public.object_sections for delete using (public.user_can_see_object(object_id))';

  -- The section an Element sits in within this Object. A move to another
  -- Object replaces the link row, so the section never follows it there.
  execute 'alter table public.element_objects add column if not exists section_id uuid references public.object_sections(id) on delete set null';
  execute 'create index if not exists element_objects_section_id_idx on public.element_objects (section_id) where section_id is not null';
end $$;

-- An Element's link may only name a section of the Object it links to; one
-- that names none lands in the Object's first section. Restoring a deleted
-- Element replays its old links, whose section may be gone or moved on; those
-- land in the first section too instead of failing the restore.
do $$
begin
  if to_regclass('public.object_sections') is null then
    raise notice 'object section defaults skipped: object_sections not present';
    return;
  end if;

  execute $fn$
    create or replace function alcon_internal.element_objects_section_in_object()
    returns trigger
    language plpgsql
    security definer
    set search_path to ''
    as $body$
    begin
      if new.section_id is not null then
        if exists (select 1 from public.object_sections s where s.id = new.section_id and s.object_id = new.object_id) then
          return new;
        end if;
        if not public.alcon_restoring() and exists (select 1 from public.object_sections s where s.id = new.section_id) then
          raise exception 'That section belongs to another Object'
            using errcode = '23514', hint = 'section_of_another_object';
        end if;
        new.section_id := null;
      end if;
      if tg_op = 'INSERT' or public.alcon_restoring() then
        select s.id into new.section_id
          from public.object_sections s
         where s.object_id = new.object_id
         order by s.order_index, s.created_at
         limit 1;
      end if;
      return new;
    end
    $body$
  $fn$;
  execute 'drop trigger if exists element_objects_section_in_object on public.element_objects';
  execute 'create trigger element_objects_section_in_object before insert or update of section_id, object_id on public.element_objects for each row execute function alcon_internal.element_objects_section_in_object()';

  -- A deleted section's Elements move to the first of the Object's other
  -- sections (none left: the foreign key leaves them outside any section).
  execute $fn$
    create or replace function alcon_internal.object_sections_hand_over()
    returns trigger
    language plpgsql
    security definer
    set search_path to ''
    as $body$
    declare
      v_next uuid;
    begin
      -- The Object itself is being deleted: its links go with it.
      if not exists (select 1 from public.objects o where o.id = old.object_id) then
        return old;
      end if;
      select s.id into v_next
        from public.object_sections s
       where s.object_id = old.object_id and s.id <> old.id
       order by s.order_index, s.created_at
       limit 1;
      if v_next is not null then
        update public.element_objects set section_id = v_next where section_id = old.id;
      end if;
      return old;
    end
    $body$
  $fn$;
  execute 'drop trigger if exists object_sections_hand_over on public.object_sections';
  execute 'create trigger object_sections_hand_over before delete on public.object_sections for each row execute function alcon_internal.object_sections_hand_over()';

  -- Every new Object starts with one section.
  execute $fn$
    create or replace function alcon_internal.objects_default_section()
    returns trigger
    language plpgsql
    security definer
    set search_path to ''
    as $body$
    begin
      insert into public.object_sections (object_id, name, order_index)
      values (new.id, 'セクション', 1);
      return null;
    end
    $body$
  $fn$;
  execute 'drop trigger if exists objects_default_section on public.objects';
  execute 'create trigger objects_default_section after insert on public.objects for each row execute function alcon_internal.objects_default_section()';

  -- The Objects there already: each gets its section, and its Elements go in.
  insert into public.object_sections (object_id, name, order_index, created_by)
  select o.id, 'セクション', 1, null
    from public.objects o
   where not exists (select 1 from public.object_sections s where s.object_id = o.id);
  update public.element_objects eo
     set section_id = (select s.id from public.object_sections s
                        where s.object_id = eo.object_id
                        order by s.order_index, s.created_at limit 1)
   where eo.section_id is null;
end $$;
