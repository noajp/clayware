-- agent_runs.updated_at: when the row last changed.
--
-- The engine and the tick were written against this column, but it never
-- existed: the tick's wake-up of conversations waiting on delegated runs
-- (D4), the chat's list of its delegated runs, the sandbox-file sweep and
-- the heartbeat's waiting-run signals each failed with "column
-- agent_runs.updated_at does not exist". It also gives the stale-run check
-- a clock that a claim restarts, so a conversation a message has just
-- claimed is not taken for a cut-off run.
do $$
begin
  if to_regclass('public.agent_runs') is null then
    raise notice 'agent_runs.updated_at skipped: agent_runs not present'; return;
  end if;

  execute 'alter table public.agent_runs add column if not exists updated_at timestamptz';
  execute 'update public.agent_runs set updated_at = coalesce(finished_at, started_at, created_at) where updated_at is null';
  execute 'alter table public.agent_runs alter column updated_at set default now()';
  execute 'alter table public.agent_runs alter column updated_at set not null';

  execute $f$
    create or replace function public.agent_runs_touch() returns trigger
    language plpgsql
    set search_path = ''
    as $body$
    begin
      new.updated_at := now();
      return new;
    end;
    $body$
  $f$;
  execute 'drop trigger if exists trg_agent_runs_touch on public.agent_runs';
  execute 'create trigger trg_agent_runs_touch before update on public.agent_runs for each row execute function public.agent_runs_touch()';

  execute 'create index if not exists agent_runs_status_updated_at_idx on public.agent_runs (status, updated_at)';
end $$;
