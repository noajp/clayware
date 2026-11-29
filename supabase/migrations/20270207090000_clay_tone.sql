-- How Clay talks to each person (Settings > Preferences): polite
-- (敬語) or casual (ためぐち). The chat driver reads it as the person
-- and passes it into the turn's context block; it changes the voice of
-- replies only, never what Clay may do.
do $$
begin
  if to_regclass('public.user_preferences') is null then
    return;
  end if;
  alter table public.user_preferences
    add column if not exists clay_tone text not null default 'polite';
  if not exists (
    select 1 from pg_constraint where conname = 'user_preferences_clay_tone_check'
  ) then
    alter table public.user_preferences
      add constraint user_preferences_clay_tone_check check (clay_tone in ('polite', 'casual'));
  end if;
end $$;
