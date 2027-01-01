-- What a chat with an Agent is about: one Portfolio or one Object, picked by
-- the person, or nothing. The Agent is told it at each turn (chatWork.ts),
-- read back under the person's own RLS, so an id they cannot see is nothing.
do $$
begin
  if to_regclass('public.ai_sessions') is null
    or to_regclass('public.portfolios') is null
    or to_regclass('public.objects') is null then return; end if;
  execute 'alter table public.ai_sessions add column if not exists portfolio_id uuid references public.portfolios(id) on delete set null';
  execute 'alter table public.ai_sessions add column if not exists object_id uuid references public.objects(id) on delete set null';
  execute 'alter table public.ai_sessions drop constraint if exists ai_sessions_one_work';
  execute 'alter table public.ai_sessions add constraint ai_sessions_one_work check (portfolio_id is null or object_id is null)';
  execute 'create index if not exists ai_sessions_portfolio on public.ai_sessions (portfolio_id) where portfolio_id is not null';
  execute 'create index if not exists ai_sessions_object on public.ai_sessions (object_id) where object_id is not null';
end $$;
