-- A chat with several Agents: who is in it, in order. The first is the one
-- the person's words go to unless they name another. Null for a chat with
-- one Agent, whose pick stays current_ai_definition_id. The ids are read
-- back under the person's own RLS (aiDefinitionDb.ts), so an id they cannot
-- see is simply nobody.
do $$
begin
  if to_regclass('public.ai_sessions') is null then return; end if;
  execute 'alter table public.ai_sessions add column if not exists ai_team uuid[]';
  execute 'alter table public.ai_sessions drop constraint if exists ai_sessions_ai_team_size';
  execute 'alter table public.ai_sessions add constraint ai_sessions_ai_team_size check (ai_team is null or cardinality(ai_team) between 2 and 6)';
end $$;
