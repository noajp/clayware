-- Elements have no priority: drop the column from Elements and from Element
-- templates. The history function stops comparing it and its trigger is
-- recreated without priority first: the old AFTER UPDATE OF priority
-- trigger depends on the column, so Postgres refuses the drop while it
-- exists, and a function that still read new.priority would fail updates.
-- Earlier "Priority → …" history rows stay as they are; the app does not
-- show them. The insert policy on element_activity keeps 'priority' among
-- the kinds a client may not write, so none can be forged.
--
-- Guarded for preview replay: on an empty database there is nothing to change.

do $mig$
begin
  if to_regclass('public.elements') is not null
     and to_regprocedure('public.record_element_changes()') is not null then
    execute $sql$
      create or replace function public.record_element_changes()
        returns trigger
        language plpgsql
        security definer
        set search_path to 'public'
      as $fn$
        declare
          v_author text;
          v_rows text[][] := array[]::text[][];
          v_row text[];
          v_object text;
        begin
          if public.alcon_restoring() then return new; end if;
          if new.title is distinct from old.title then
            v_rows := v_rows || array[['renamed', 'Renamed to “' || coalesce(new.title, '') || '”']];
          end if;
          if new.description is distinct from old.description then
            v_rows := v_rows || array[['description', case when coalesce(btrim(new.description), '') = '' then 'Cleared description' else 'Updated description' end]];
          end if;
          if new.due_date is distinct from old.due_date then
            v_rows := v_rows || array[['due', coalesce('Due date → ' || new.due_date::text, 'Cleared due date')]];
          end if;
          if new.start_date is distinct from old.start_date then
            v_rows := v_rows || array[['due', coalesce('Start date → ' || new.start_date::text, 'Cleared start date')]];
          end if;
          if new.estimated_hours is distinct from old.estimated_hours then
            v_rows := v_rows || array[['estimate', coalesce('Estimate → ' || trim_scale(new.estimated_hours::numeric)::text || 'h', 'Cleared estimate')]];
          end if;
          if new.object_id is distinct from old.object_id then
            select o.name into v_object from public.objects o where o.id = new.object_id;
            v_rows := v_rows || array[['moved', coalesce('Moved to “' || v_object || '”', 'Moved out of its Object')]];
          end if;
          if coalesce(array_length(v_rows, 1), 0) = 0 then return new; end if;
          select nullif(btrim(p.display_name), '') into v_author from public.profiles p where p.id = auth.uid();
          foreach v_row slice 1 in array v_rows loop
            insert into public.element_activity (element_id, kind, detail, author, actor_id, created_at)
            values (new.id, v_row[1], v_row[2], coalesce(v_author, 'System'), auth.uid(), clock_timestamp());
          end loop;
          return new;
        end
      $fn$
    $sql$;
    execute 'drop trigger if exists elements_record_changes on public.elements';
    execute $sql$
      create trigger elements_record_changes
        after update of title, description, due_date, start_date, estimated_hours, object_id
        on public.elements
        for each row execute function public.record_element_changes()
    $sql$;
  end if;

  if to_regclass('public.elements') is not null then
    execute 'alter table public.elements drop column if exists priority';
  end if;
  if to_regclass('public.element_templates') is not null then
    execute 'alter table public.element_templates drop column if exists priority';
  end if;
end $mig$;
