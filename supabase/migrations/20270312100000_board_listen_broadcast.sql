-- The self-build loop's board listener (.claude/ops/board-listen.mjs) hears
-- the board on the private channel ops:board instead of through
-- postgres_changes.
--
-- postgres_changes keeps Realtime polling the database for changes for as
-- long as anything has used it; the listener, started in every development
-- session, was what kept it running when nobody had the app open. Here each
-- statement that changes one of the five tables it follows sends what it
-- changed: {table, operation, rows: [{record, old_record}]}, up to 20 rows a
-- message. record is the row as written (null on DELETE); old_record carries
-- the key only, as postgres_changes did.
--
-- One insert into realtime.messages per statement, guarded once: a message
-- that cannot be written (no partition for today yet, Realtime's table
-- missing) is dropped with a warning and never fails the write that caused it.
--
-- The channel is private and has no policy: only the service role, which the
-- listener uses, may join it.
--
-- Guarded: preview branches replay migrations on a database without Realtime
-- or the product's tables.

do $mig$
declare
  t text;
begin
  if to_regclass('realtime.messages') is null or to_regnamespace('alcon_internal') is null then
    raise notice 'board listen broadcast skipped: realtime.messages or alcon_internal not present';
    return;
  end if;

  execute $f$
    create or replace function alcon_internal.rt_board_changed()
    returns trigger language plpgsql security definer set search_path = '' as $body$
    begin
      begin
        if tg_op = 'DELETE' then
          insert into realtime.messages (topic, extension, event, payload, private)
          select 'ops:board', 'broadcast', 'change',
                 jsonb_build_object('table', tg_table_name, 'operation', tg_op,
                   'rows', jsonb_agg(jsonb_build_object('record', null, 'old_record', jsonb_build_object('id', r.id)))),
                 true
            from (select o.id, (row_number() over () - 1) / 20 as chunk from old_rows o) r
           group by r.chunk;
        else
          insert into realtime.messages (topic, extension, event, payload, private)
          select 'ops:board', 'broadcast', 'change',
                 jsonb_build_object('table', tg_table_name, 'operation', tg_op,
                   'rows', jsonb_agg(jsonb_build_object(
                     'record', r.rec,
                     'old_record', case when tg_op = 'UPDATE' then jsonb_build_object('id', r.rec->'id') end))),
                 true
            from (select to_jsonb(n) as rec, (row_number() over () - 1) / 20 as chunk from new_rows n) r
           group by r.chunk;
        end if;
      exception when others then
        raise warning 'ops:board not sent: %', sqlerrm;
      end;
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
    execute format('drop trigger if exists rt_board_%1$s_ins on public.%1$I', t);
    execute format('drop trigger if exists rt_board_%1$s_upd on public.%1$I', t);
    execute format('drop trigger if exists rt_board_%1$s_del on public.%1$I', t);
    execute format('create trigger rt_board_%1$s_ins after insert on public.%1$I referencing new table as new_rows for each statement execute function alcon_internal.rt_board_changed()', t);
    execute format('create trigger rt_board_%1$s_upd after update on public.%1$I referencing new table as new_rows for each statement execute function alcon_internal.rt_board_changed()', t);
    execute format('create trigger rt_board_%1$s_del after delete on public.%1$I referencing old table as old_rows for each statement execute function alcon_internal.rt_board_changed()', t);
  end loop;
end
$mig$;
