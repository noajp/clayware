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
      -- An owned definition standing in a preset's slot: editing a
      -- preset changes that face in place for its person, no copy step.
      based_on_preset_key text check (based_on_preset_key is null or char_length(based_on_preset_key) between 1 and 60),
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
      -- Only registry models (_shared/modelProviders.ts: Anthropic,
      -- DeepSeek, Sakana Fugu). Naming an external one is not being
      -- able to run it — the driver refuses an unconfigured provider
      -- by name, never a silent swap. A retired model stays on the row
      -- and the loader refuses it, so the person chooses again.
      model text not null check (model in ('claude-sonnet-5-5', 'claude-opus-5-5', 'claude-haiku-5-5', 'deepseek-flash', 'deepseek-v4-pro', 'fugu-max-v2.0', 'fugu-ultra-v2.0')),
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
  execute 'alter table public.ai_definitions add column if not exists based_on_preset_key text';
  -- Preview replay: a table created before the registry widened keeps
  -- its old inline check, so the model check is restated by name.
  execute 'alter table public.ai_definition_revisions drop constraint if exists ai_definition_revisions_model_check';
  execute $ddl$
    alter table public.ai_definition_revisions add constraint ai_definition_revisions_model_check
      check (model in ('claude-sonnet-5-5', 'claude-opus-5-5', 'claude-haiku-5-5', 'deepseek-flash', 'deepseek-v4-pro', 'fugu-max-v2.0', 'fugu-ultra-v2.0'))
  $ddl$;
  execute 'create unique index if not exists ai_definitions_preset_slot on public.ai_definitions (owner_user_id, based_on_preset_key) where based_on_preset_key is not null and archived_at is null';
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
  -- only name a revision of this same definition. The check runs as
  -- definer: a policy on ai_definitions reading the revisions, whose
  -- own read policy reads ai_definitions back, is infinite recursion
  -- in Postgres (proven on a real Postgres, 2026-12-17 — every
  -- update, the pointer move included, failed).
  execute $f$
    create or replace function public.ai_revision_of_own_definition(_revision_id uuid, _definition_id uuid)
    returns boolean language sql stable security definer set search_path to 'public' as $fn$
      select exists (
        select 1 from public.ai_definition_revisions r
        join public.ai_definitions d on d.id = r.definition_id
        where r.id = _revision_id and r.definition_id = _definition_id
          and d.owner_user_id = auth.uid())
    $fn$
  $f$;
  execute 'revoke all on function public.ai_revision_of_own_definition(uuid, uuid) from public, anon';
  execute 'grant execute on function public.ai_revision_of_own_definition(uuid, uuid) to authenticated, service_role';
  execute 'drop policy if exists ai_definitions_update on public.ai_definitions';
  execute $p$
    create policy ai_definitions_update on public.ai_definitions for update to authenticated
      using (owner_user_id = (select auth.uid()))
      with check (
        owner_user_id = (select auth.uid()) and preset_key is null
        and (current_revision_id is null
          or public.ai_revision_of_own_definition(current_revision_id, ai_definitions.id))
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
      ('a1c1a000-0000-4000-8000-000000000004', 'listener'),
      ('a1c1a000-0000-4000-8000-000000000005', 'writer'),
      ('a1c1a000-0000-4000-8000-000000000006', 'analyst')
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
       'place', 'standard', '#c96f4a'),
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
       '{}',
       'conversation', 'standard', '#8a4ac9'),
      ('writer', 'a1c1a000-0000-4000-8000-000000000015'::uuid, '書き手', '文章と資料を仕上げる',
       '読む人のために書く。結論を先に置き、根拠のない言い切りをしない。頼まれたら、ダウンロードできる本物の文書にする。仕事の台帳は書き換えない。',
       'claude-sonnet-5-5', 'medium',
       '{"web":"read","files":"act","memory":"act","work":"read"}',
       'person', 'standard', '#c94a7a'),
      ('analyst', 'a1c1a000-0000-4000-8000-000000000016'::uuid, '分析員', '数字を計算して確かめる',
       '暗算で答えない。コードで計算し、使った数字と前提を一緒に出す。データにないことは、ないと書く。仕事の台帳は書き換えない。',
       'claude-sonnet-5-5', 'high',
       '{"web":"read","code":"act","files":"act","memory":"read","work":"read"}',
       'person', 'standard', '#4a9ec9')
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

  -- This AI's own memory: a personal row naming the AI it was kept
  -- for. No second store — the same rows, layers, expiry, promotion
  -- and settings screen, with one more home. Null is the person's
  -- own overall, or a Space's shared memory (which never names an
  -- AI: what an AI learns by itself is never shared). The preset
  -- slot keeps the preset's id however its person edits the face,
  -- and user_id still says whose row it is, so the personal RLS
  -- already keeps it that person's alone. Deleting a definition
  -- takes its memories with it rather than widening them to the
  -- person's overall.
  if to_regclass('public.memories') is not null then
    execute 'alter table public.memories add column if not exists ai_definition_id uuid references public.ai_definitions(id) on delete cascade';
    if not exists (select 1 from pg_constraint where conname = 'memories_ai_is_personal') then
      execute 'alter table public.memories add constraint memories_ai_is_personal '
        || 'check (ai_definition_id is null or scope = ''personal'')';
    end if;
    -- One fact per home, and an AI's home is its own: the same topic
    -- may stand for this AI, for the person overall, and for another
    -- AI, and none replaces another.
    execute 'drop index if exists public.memories_one_active_durable_personal';
    execute 'create unique index if not exists memories_one_active_durable_personal on public.memories (user_id, topic_key) where layer = ''durable'' and status = ''active'' and scope = ''personal'' and ai_definition_id is null and topic_key is not null';
    execute 'create unique index if not exists memories_one_active_durable_ai on public.memories (user_id, ai_definition_id, topic_key) where layer = ''durable'' and status = ''active'' and scope = ''personal'' and ai_definition_id is not null and topic_key is not null';
    execute 'create index if not exists memories_ai_recent_idx on public.memories (ai_definition_id, user_id, layer, status, created_at desc) where ai_definition_id is not null';

    -- Search keeps to the bound the caller runs under
    -- (memoryStore.ts memoryReadable, restated here so another AI's
    -- rows can never crowd this AI's out of the limit; the engines
    -- judge the rows again on the way in). No bound is a run without
    -- an AI: what it always read, except an AI's own rows, which are
    -- nobody else's. 'space' is an eval run's shared-only reading.
    -- The ranking is 20270305090000's, unchanged.
    execute 'drop function if exists public.search_memories(text, uuid, uuid, integer)';
    -- Replay: the six-argument form below is a different signature,
    -- so dropping only the old one left it standing and the create
    -- failed (proven on a real Postgres, 2026-12-17).
    execute 'drop function if exists public.search_memories(text, uuid, uuid, integer, uuid, text)';
    execute $f$
      create function public.search_memories(
        p_query text,
        p_space_id uuid default null,
        p_element_id uuid default null,
        p_limit integer default 20,
        p_ai_definition_id uuid default null,
        p_memory_bound text default null
      )
      returns table (
        id uuid, layer text, kind text, status text, scope text, activity_space_id uuid, user_id uuid,
        ai_definition_id uuid,
        title text, gist text, body text, topic_key text, element_id uuid, portfolio_id uuid,
        integration_name text, origin text, created_by uuid, pinned boolean, use_count integer,
        last_used_at timestamp with time zone, created_at timestamp with time zone, score real
      )
      language sql stable security invoker set search_path to 'public', 'extensions'
      as $fn$
        with q as (
          select
            trim(coalesce(p_query, '')) as raw,
            lower(trim(coalesce(p_query, ''))) as low,
            (
              select coalesce(array_agg(tok), '{}'::text[])
              from (
                select distinct t as tok
                from unnest(regexp_split_to_array(lower(trim(coalesce(p_query, ''))), '[\s　,、。・/]+')) as t
                where char_length(t) >= 2
              ) toks
            ) as tokens
        )
        select m.id, m.layer, m.kind, m.status, m.scope, m.activity_space_id, m.user_id,
          m.ai_definition_id,
          m.title, m.gist, m.body, m.topic_key, m.element_id, m.portfolio_id,
          m.integration_name, m.origin, m.created_by, m.pinned, m.use_count,
          m.last_used_at, m.created_at,
          (found.rank
            + case when p_element_id is not null and m.element_id = p_element_id then 0.25 else 0 end
            + case when m.layer = 'durable' then 0.05 else 0 end)::real as score
        from public.memories m
        cross join q
        cross join lateral (
          select greatest(
            case
              when q.low <> '' and (
                strpos(lower(m.title), q.low) > 0
                or strpos(lower(coalesce(m.gist, '')), q.low) > 0
                or strpos(lower(coalesce(m.search_text, '')), q.low) > 0
              ) then 1.0
              else 0.0
            end,
            extensions.word_similarity(q.raw, m.search_text),
            extensions.word_similarity(m.title, q.raw),
            extensions.word_similarity(m.title || ' ' || coalesce(m.gist, ''), q.raw),
            case
              when coalesce(array_length(q.tokens, 1), 0) > 0 then (
                select count(*)::double precision / array_length(q.tokens, 1)
                from unnest(q.tokens) as tok
                where strpos(lower(m.title || ' ' || coalesce(m.gist, '') || ' ' || coalesce(m.search_text, '')), tok) > 0
              )
              else 0.0
            end
          ) as rank
        ) found
        where m.status = 'active'
          and case
            when p_memory_bound = 'conversation' then false
            when p_memory_bound = 'ai' then
              m.scope = 'personal' and m.ai_definition_id = p_ai_definition_id
            when p_memory_bound = 'person' then
              m.scope = 'personal'
              and (m.ai_definition_id is null or m.ai_definition_id = p_ai_definition_id)
            when p_memory_bound = 'place' then
              (m.scope = 'personal'
                and (m.ai_definition_id is null or m.ai_definition_id = p_ai_definition_id))
              or (m.scope = 'space' and m.ai_definition_id is null
                and p_space_id is not null and m.activity_space_id = p_space_id)
            when p_memory_bound = 'space' then
              m.scope = 'space' and m.ai_definition_id is null
              and p_space_id is not null and m.activity_space_id = p_space_id
            else m.ai_definition_id is null
              and (p_space_id is null or m.activity_space_id = p_space_id or m.scope = 'personal')
          end
          and (q.raw = '' or found.rank >= 0.25)
        order by score desc, m.use_count desc, m.created_at desc
        limit greatest(1, least(coalesce(p_limit, 20), 100))
      $fn$
    $f$;
    execute 'revoke all on function public.search_memories(text, uuid, uuid, integer, uuid, text) from public, anon';
    execute 'grant execute on function public.search_memories(text, uuid, uuid, integer, uuid, text) to authenticated, service_role';
  end if;
end $$;
