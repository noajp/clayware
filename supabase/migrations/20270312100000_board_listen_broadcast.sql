-- The self-build loop's board listener (.claude/ops/board-listen.mjs) hears
-- the board on the private channel ops:board instead of through
-- postgres_changes.
--
-- postgres_changes keeps Realtime polling the database for changes for as
-- long as anything has used it; the listener, started in every development
-- session, was what kept it running when nobody had the app open. Here each
-- change to the five tables it follows is sent once, as the row (the shape
-- postgres_changes had: record, old_record, operation, table), by
-- realtime.broadcast_changes. The channel is private and has no policy: only
-- the service role, which the listener uses, may join it.
--
-- Guarded: preview branches replay migrations on a database without Realtime
-- or the development tables.

do $mig$
declare
  t text;
begin
  if to_regprocedure('realtime.broadcast_changes(text,text,text,text,text,record,record,text)') is null then
    raise notice 'board listen broadcast skipped: realtime.broadcast_changes not present';
    return;
  end if;

  execute $f$
    create or replace function alcon_internal.rt_board_changed()
    returns trigger language plpgsql security definer set search_path = '' as $body$
    begin
      perform realtime.broadcast_changes('ops:board', 'change', tg_op, tg_table_name, tg_table_schema, new, old);
      return null;
    end
    $body$
  $f$;
  execute 'revoke all on function alcon_internal.rt_board_changed() from public, anon, authenticated';

  foreach t in array array['elements', 'element_comments', 'strategy_comments', 'dev_events', 'dev_control'] loop
    if to_regclass('public.' || t) is null then
      raise notice 'board listen broadcast: % not present', t;
      continue;
    end if;
    execute format('drop trigger if exists rt_board_%1$s on public.%1$I', t);
    execute format('create trigger rt_board_%1$s after insert or update or delete on public.%1$I for each row execute function alcon_internal.rt_board_changed()', t);
  end loop;
end
$mig$;
