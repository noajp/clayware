-- Clay's Main chat: one kept conversation per person and Space, fixed at
-- the top of the Clay sidebar. It is never filed in a folder, renamed or
-- deleted from the app; the other conversations stay ordinary ones.
--
-- Guarded: preview branches replay this on an empty database.

do $$
begin
  if to_regclass('public.ai_sessions') is null then
    raise notice 'ai_sessions_main skipped: ai_sessions not present'; return;
  end if;
  execute 'alter table public.ai_sessions add column if not exists is_main boolean not null default false';
  execute 'create unique index if not exists ai_sessions_one_main
             on public.ai_sessions (user_id, activity_space_id) where is_main';
end $$;
