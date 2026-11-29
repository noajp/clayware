-- Memory origin: the agent is Clay, so a memory it distilled says
-- origin = 'clay'. Any row not written by a person is the agent's and is
-- moved to 'clay' before the check is put back with the new name.
do $$
begin
  if to_regclass('public.memories') is null then
    raise notice 'memory origin rename skipped: memories not present'; return;
  end if;
  execute 'alter table public.memories drop constraint if exists memories_origin_check';
  execute 'update public.memories set origin = ''clay'' where origin <> ''person''';
  execute 'alter table public.memories alter column origin set default ''clay''';
  execute 'alter table public.memories add constraint memories_origin_check check (origin in (''clay'', ''person''))';
end $$;
