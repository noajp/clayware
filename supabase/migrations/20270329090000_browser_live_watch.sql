-- Live view is moving video only while its owner is watching (C4 design):
-- the surface renews a ten-second watch lease; the runner runs Chrome
-- screencast at up to 8fps during that lease and stops otherwise.
do $$
begin
  if to_regclass('public.browser_live_sessions') is null then
    raise notice 'browser live watch skipped: sessions not present';
    return;
  end if;
  execute 'alter table public.browser_live_sessions add column if not exists watch_until timestamptz';
  execute $ddl$
    create or replace function public.watch_browser_live(p_asset_id uuid)
    returns void language plpgsql security definer set search_path = '' as $f$
    begin
      if not exists (select 1 from public.assets a where a.id = p_asset_id and a.status = 'active' and a.claimed_by = auth.uid()) then
        raise exception 'only the person who accepted this runner can watch it' using errcode = '42501';
      end if;
      update public.browser_live_sessions
         set watch_until = now() + interval '10 seconds'
       where asset_id = p_asset_id;
    end $f$
  $ddl$;
  execute 'revoke all on function public.watch_browser_live(uuid) from public, anon';
  execute 'grant execute on function public.watch_browser_live(uuid) to authenticated';
end $$;
