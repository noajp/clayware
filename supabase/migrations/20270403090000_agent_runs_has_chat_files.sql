-- agent_runs says by itself whether its transcript still holds PDF uploads
-- to the Anthropic Files API (transcript.files), so the automations tick
-- can find the runs to sweep through an index. Filtering on the jsonb key
-- made it read and decompress every transcript each minute.
--
-- Guarded with to_regclass: preview branches replay supabase/migrations/ on
-- an EMPTY database, so the block no-ops when the table is missing.
do $$
begin
  if to_regclass('public.agent_runs') is null then
    raise notice 'agent_runs.has_chat_files skipped: agent_runs not present'; return;
  end if;
  execute $ddl$
    alter table public.agent_runs
      add column if not exists has_chat_files boolean
      generated always as (coalesce(transcript ? 'files', false)) stored
  $ddl$;
  execute $ddl$
    create index if not exists agent_runs_has_chat_files_idx
      on public.agent_runs (id) where has_chat_files
  $ddl$;
end $$;
