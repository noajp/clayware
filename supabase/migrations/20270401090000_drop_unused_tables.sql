-- Tables nothing reads or writes, and the functions that only served them.
--
--   mechanism_registry, mechanism_judgments  the operations-kit ledgers; no
--                                            Edge Function, page or job uses them
--   voice_meeting_minutes,                   meeting minutes and transcripts of a
--   voice_transcript_lines                   voice feature the app does not have
--   widget_boards                            Boards are kept in boards and
--                                            board_placements
--   work_import_receipts                     the receipts of import_existing_work /
--                                            resolve_work_import, which no code calls
--
-- touch_portfolios_updated_at goes too: no trigger calls it since the
-- portfolios table it kept went, and it holds the name the Portfolio
-- tables' own touch function takes next.
--
-- The tables go first, taking their triggers with them, then the functions
-- without cascade, so one still used elsewhere stops the migration.
-- Each drop is guarded, so a database without the table (a preview branch
-- replaying supabase/migrations/ on an empty database) skips it.
do $$
declare
  r record;
begin
  if to_regclass('public.mechanism_judgments') is not null then
    execute 'drop table public.mechanism_judgments';
  end if;
  if to_regclass('public.mechanism_registry') is not null then
    execute 'drop table public.mechanism_registry';
  end if;
  if to_regclass('public.voice_transcript_lines') is not null then
    execute 'drop table public.voice_transcript_lines';
  end if;
  if to_regclass('public.voice_meeting_minutes') is not null then
    execute 'drop table public.voice_meeting_minutes';
  end if;
  if to_regclass('public.widget_boards') is not null then
    execute 'drop table public.widget_boards';
  end if;
  if to_regclass('public.work_import_receipts') is not null then
    execute 'drop table public.work_import_receipts';
  end if;
  -- The tables' own triggers went with them; the functions go last.
  for r in
    select p.oid::regprocedure as fn
      from pg_proc p
     where p.pronamespace = 'public'::regnamespace
       and p.proname in ('import_existing_work', 'resolve_work_import',
                         'touch_voice_meeting_minutes_updated_at', 'widget_board_revision',
                         'touch_portfolios_updated_at')
  loop
    execute format('drop function %s', r.fn);
  end loop;
end $$;
