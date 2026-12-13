-- Browser live view frames never touch disk. The relay broadcasts each frame
-- on the private Realtime topic browser-live:<asset id>, and only the person
-- who accepted that runner may join it. browser_live_sessions keeps what the
-- browser is on (run, URL, title, size) and who controls it, written when
-- that changes. Holding the frames in a row rewrote a large value several
-- times a second and exhausted the database's disk throughput.
--
-- Guarded: preview branches replay migrations on a database without Realtime
-- or the product's tables.

do $mig$
begin
  if to_regclass('public.browser_live_sessions') is null then
    raise notice 'browser live frames skipped: sessions not present';
    return;
  end if;
  execute 'alter table public.browser_live_sessions drop column if exists frame_jpeg';

  if to_regclass('realtime.messages') is null
     or to_regprocedure('realtime.topic()') is null
     or to_regclass('public.assets') is null then
    raise notice 'browser live channel skipped: Realtime or assets not present';
    return;
  end if;
  execute 'drop policy if exists browser_live_receive on realtime.messages';
  execute $p$
    create policy browser_live_receive on realtime.messages for select to authenticated
      using (
        extension = 'broadcast'
        and (select realtime.topic()) like 'browser-live:%'
        and exists (
          select 1 from public.assets a
          where a.id::text = substr((select realtime.topic()), 14)
            and a.status = 'active' and a.claimed_by = (select auth.uid())
        )
      )
  $p$;
end $mig$;
