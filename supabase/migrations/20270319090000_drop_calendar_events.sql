-- The Calendar is gone from the app, and its events with it: drop the
-- events, their links to Elements and the trigger function that kept
-- updated_at. Nothing else reads these tables.
--
-- Guarded for preview replay: on an empty database there is nothing to drop.

do $$
begin
  if to_regclass('public.calendar_event_elements') is not null then
    execute 'drop table public.calendar_event_elements';
  end if;
  if to_regclass('public.calendar_events') is not null then
    execute 'drop table public.calendar_events';
  end if;
  if to_regprocedure('public.calendar_events_touch()') is not null then
    execute 'drop function public.calendar_events_touch()';
  end if;
end $$;
