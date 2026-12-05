-- G8-permission-audit: agent_actions.decision_source learns 'delegation'
-- so full-delegation lifts in chat record an agent_actions row alongside
-- 'policy', 'track-record', 'plan', and 'compensation'.

do $$
begin
  if to_regclass('public.agent_actions') is null then
    raise notice 'agent_actions_delegation_source: agent_actions not present, skipping';
    return;
  end if;

  execute 'alter table public.agent_actions drop constraint if exists agent_actions_decision_source_check';
  execute 'alter table public.agent_actions add constraint agent_actions_decision_source_check check (decision_source is null or decision_source in (''policy'', ''track-record'', ''plan'', ''compensation'', ''delegation''))';
end
$$;
