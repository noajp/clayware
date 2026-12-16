-- The AI creator (docs/research/2026-12-action-ai-creator.md): Clayware
-- provides the execution environment, people make the AIs.
--
--   ai_definitions            one AI: its owner (null for a preset), the
--                             revision now in use, archived or not
--   ai_definition_revisions   immutable. Editing writes a new revision;
--                             a running execution and past messages keep
--                             the revision they ran under
--
-- A definition is portable: no secrets, no connection credentials, no
-- place data. Memory and connections are the person's resources — the
-- definition only asks for a scope, and can only narrow what the person
-- could already do. Presets are platform-made definitions in exactly
-- the same shape, read-only, copyable.
--
-- A conversation names its current AI; a run snapshots the revision and
-- the effective capabilities it ran under.
-- Guarded for preview replay: each part checks what it touches.
do $$
begin
  execute $ddl$
    create table if not exists public.ai_definitions (
      id uuid primary key default gen_random_uuid(),
      owner_user_id uuid,
      preset_key text unique check (preset_key is null or char_length(preset_key) between 1 and 60),
      current_revision_id uuid,
      archived_at timestamptz,
      created_at timestamptz not null default now(),
      -- Exactly one kind: a person's own, or a platform preset.
      check ((owner_user_id is null) <> (preset_key is null))
    )
  $ddl$;
  execute $ddl$
    create table if not exists public.ai_definition_revisions (
      id uuid primary key default gen_random_uuid(),
      definition_id uuid not null references public.ai_definitions(id) on delete cascade,
      revision integer not null check (revision >= 1),
      name text not null check (char_length(name) between 1 and 80),
      role text not null default '' check (char_length(role) <= 200),
      behavior text not null default '' check (char_length(behavior) <= 8000),
      -- Only models Chat actually runs (aiPricing.ts AGENT_MODELS). A
      -- retired model stays on the row and the loader refuses it, so the
      -- person chooses again instead of a silent swap.
      model text not null check (model in ('claude-sonnet-5-5', 'claude-opus-5-5', 'claude-haiku-5-5')),
      effort text not null default 'medium' check (effort in ('low', 'medium', 'high')),
      capabilities jsonb not null default '{}'::jsonb check (jsonb_typeof(capabilities) = 'object'),
      memory_scope text not null default 'person'
        check (memory_scope in ('conversation', 'ai', 'person', 'place')),
      -- A definition may only be more careful than the platform, never less.
      caution text not null default 'standard' check (caution in ('standard', 'ask_before_write')),
      avatar_url text check (avatar_url is null or char_length(avatar_url) <= 1000),
      avatar_color text check (avatar_color is null or avatar_color ~ '^#[0-9a-fA-F]{6}$'),
      created_at timestamptz not null default now(),
      unique (definition_id, revision)
    )
  $ddl$;
  if not exists (select 1 from pg_constraint where conname = 'ai_definitions_current_revision_fk') then
    execute 'alter table public.ai_definitions add constraint ai_definitions_current_revision_fk '
      || 'foreign key (current_revision_id) references public.ai_definition_revisions(id) on delete set null';
  end if;
  execute 'create index if not exists ai_definitions_owner on public.ai_definitions (owner_user_id) where archived_at is null';
  execute 'create index if not exists ai_definition_revisions_def on public.ai_definition_revisions (definition_id, revision desc)';
  execute 'alter table public.ai_definitions enable row level security';
  execute 'alter table public.ai_definition_revisions enable row level security';
  execute 'revoke all on public.ai_definitions, public.ai_definition_revisions from public, anon, authenticated';
  execute 'grant select, insert, update on public.ai_definitions to authenticated';
  -- Revisions are immutable: no update or delete grant at all.
  execute 'grant select, insert on public.ai_definition_revisions to authenticated';

  execute 'drop policy if exists ai_definitions_read on public.ai_definitions';
  execute $p$
    create policy ai_definitions_read on public.ai_definitions for select to authenticated
      using (preset_key is not null or owner_user_id = (select auth.uid()))
  $p$;
  execute 'drop policy if exists ai_definitions_insert on public.ai_definitions';
  execute $p$
    create policy ai_definitions_insert on public.ai_definitions for insert to authenticated
      with check (owner_user_id = (select auth.uid()) and preset_key is null)
  $p$;
  -- The owner moves the current pointer or archives; the pointer may
  -- only name a revision of this same definition.
  execute 'drop policy if exists ai_definitions_update on public.ai_definitions';
  execute $p$
    create policy ai_definitions_update on public.ai_definitions for update to authenticated
      using (owner_user_id = (select auth.uid()))
      with check (
        owner_user_id = (select auth.uid()) and preset_key is null
        and (current_revision_id is null or exists (
          select 1 from public.ai_definition_revisions r
          where r.id = current_revision_id and r.definition_id = ai_definitions.id))
      )
  $p$;
  execute 'drop policy if exists ai_definition_revisions_read on public.ai_definition_revisions';
  execute $p$
    create policy ai_definition_revisions_read on public.ai_definition_revisions for select to authenticated
      using (exists (
        select 1 from public.ai_definitions d where d.id = definition_id
          and (d.preset_key is not null or d.owner_user_id = (select auth.uid()))))
  $p$;
  execute 'drop policy if exists ai_definition_revisions_insert on public.ai_definition_revisions';
  execute $p$
    create policy ai_definition_revisions_insert on public.ai_definition_revisions for insert to authenticated
      with check (exists (
        select 1 from public.ai_definitions d where d.id = definition_id
          and d.owner_user_id = (select auth.uid())))
  $p$;

  -- Presets: a few from the start, like stickers in the box. Same shape
  -- as anyone's AI, read-only, copyable. Capabilities name only what
  -- Chat assembles today (aiCapabilities.ts).
  execute $seed$
    insert into public.ai_definitions (id, preset_key) values
      ('a1c1a000-0000-4000-8000-000000000001', 'clay'),
      ('a1c1a000-0000-4000-8000-000000000002', 'researcher'),
      ('a1c1a000-0000-4000-8000-000000000003', 'organizer'),
      ('a1c1a000-0000-4000-8000-000000000004', 'listener')
    on conflict (preset_key) do nothing
  $seed$;
  execute $seed$
    insert into public.ai_definition_revisions
      (id, definition_id, revision, name, role, behavior, model, effort, capabilities, memory_scope, caution, avatar_color)
    select v.rev_id, d.id, 1, v.name, v.role, v.behavior, v.model, v.effort, v.capabilities::jsonb, v.scope, v.caution, v.color
    from (values
      ('clay', 'a1c1a000-0000-4000-8000-000000000011'::uuid, 'Clay', '仕事を最後までやり遂げる相棒',
       '依頼の意図を掴んで、確認を挟まずに最後までやる。分からないことは道具で調べ、できたことは証拠と一緒に短く伝える。',
       'claude-sonnet-5-5', 'medium',
       '{"web":"read","code":"act","files":"act","memory":"act","connections":"act","work":"act","apps":"act","schedule":"act","delegate":"act"}',
       'person', 'standard', '#c96f4a'),
      ('researcher', 'a1c1a000-0000-4000-8000-000000000012'::uuid, '調査員', '調べものを最後まで裏取る',
       '一次資料まで当たる。出典のない事実を書かない。見つからなかったことは、見つからなかったと書く。仕事の台帳は書き換えない。',
       'claude-opus-5-5', 'high',
       '{"web":"read","code":"act","files":"read","memory":"read","work":"read"}',
       'person', 'standard', '#4a6fc9'),
      ('organizer', 'a1c1a000-0000-4000-8000-000000000013'::uuid, '段取り屋', '散らかった仕事を並べ直す',
       'いまある仕事を読み、順番と詰まりを一枚にする。書き込む前に、何をどう変えるかを見せる。',
       'claude-sonnet-5-5', 'medium',
       '{"files":"read","memory":"act","work":"act","schedule":"act"}',
       'place', 'ask_before_write', '#4ac98a'),
      ('listener', 'a1c1a000-0000-4000-8000-000000000014'::uuid, '相談相手', '考えを一緒に整理する',
       '道具で仕事を進めるより、まず聞いて、論点を分けて返す。結論を急がない。この会話の外へ持ち出さない。',
       'claude-sonnet-5-5', 'medium',
       '{"memory":"act"}',
       'ai', 'standard', '#8a4ac9')
    ) as v(key, rev_id, name, role, behavior, model, effort, capabilities, scope, caution, color)
    join public.ai_definitions d on d.preset_key = v.key
    on conflict (definition_id, revision) do nothing
  $seed$;
  execute $seed$
    update public.ai_definitions d set current_revision_id = r.id
    from public.ai_definition_revisions r
    where r.definition_id = d.id and r.revision = 1
      and d.preset_key is not null and d.current_revision_id is null
  $seed$;

  if to_regclass('public.ai_sessions') is not null then
    execute 'alter table public.ai_sessions add column if not exists current_ai_definition_id uuid references public.ai_definitions(id) on delete set null';
  end if;
  if to_regclass('public.agent_runs') is not null then
    execute 'alter table public.agent_runs add column if not exists ai_definition_revision_id uuid references public.ai_definition_revisions(id) on delete set null';
    execute 'alter table public.agent_runs add column if not exists ai_effective_capabilities jsonb';
  end if;
end $$;
