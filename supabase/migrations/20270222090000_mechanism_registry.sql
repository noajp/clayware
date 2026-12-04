-- P-34 operations-kit adoption (ELE_ATHP-057): the two ledgers the kit's
-- three registries fold into — mechanism_registry (what mechanisms
-- exist, what failure each prevents, the machine-countable signal that
-- it works, its stop condition and its cost) and mechanism_judgments
-- (the six-verb effectiveness judgments: use / improve / strengthen /
-- merge / organize / retire, with harvest and cost side by side).
-- Design: athenya-parity/p34-operations-kit-mapping-design-20261203.md §2.
--
-- A mechanism whose working_signal cannot be stated in
-- machine-countable form is itself defective at registration time —
-- the column is NOT NULL on purpose.
--
-- Posture note (owner, 2026-12-03 23:48): retirement/merge execution is
-- no longer gated on a human `decided` by design premise; judgments
-- record state proposed / decided / executed, with `decided` kept as
-- the post-hoc reversal and exception surface. The mechanical log
-- keeps recording either way.
--
-- growth_events gains the two transition kinds the judgments append
-- (the fact of a judgment / a retirement — the body of record stays in
-- mechanism_judgments, so nothing is double-managed).

do $$
begin
  if to_regclass('public.activity_spaces') is null then
    raise notice 'mechanism_registry skipped: activity_spaces not present'; return;
  end if;

  create table if not exists public.mechanism_registry (
    id uuid primary key default gen_random_uuid(),
    name text not null,
    activity_space_id uuid references public.activity_spaces(id) on delete cascade,
    kind text not null check (kind in (
      'guard', 'ledger', 'tick_pass', 'driver', 'gate', 'surface', 'distillation', 'other')),
    owner_ref text not null,
    prevents text not null,
    working_signal text not null,
    stop_condition text not null,
    firing_bearer text not null check (firing_bearer in ('tick', 'dispatch', 'driver', 'human')),
    replaces text,
    fixed_cost_estimate text,
    state text not null default 'active' check (state in ('active', 'merged', 'retired')),
    created_at timestamptz not null default now(),
    unique (name, activity_space_id)
  );
  create index if not exists mechanism_registry_space_idx
    on public.mechanism_registry (activity_space_id, state);

  create table if not exists public.mechanism_judgments (
    id uuid primary key default gen_random_uuid(),
    mechanism_id uuid not null references public.mechanism_registry(id) on delete cascade,
    judged_at timestamptz not null default now(),
    judged_by text not null,
    verdict text not null check (verdict in (
      'use', 'improve', 'strengthen', 'merge', 'organize', 'retire')),
    harvest text,
    cost_class integer check (cost_class in (1, 2, 3, 4)),
    cost_measured text,
    evidence_refs jsonb not null default '[]'::jsonb,
    next_judgment_at timestamptz,
    state text not null default 'proposed' check (state in ('proposed', 'decided', 'executed')),
    created_at timestamptz not null default now()
  );
  create index if not exists mechanism_judgments_mechanism_idx
    on public.mechanism_judgments (mechanism_id, judged_at desc);
  create index if not exists mechanism_judgments_next_idx
    on public.mechanism_judgments (next_judgment_at);

  -- growth_events: widen the kind vocabulary with the two mechanism
  -- transition kinds (the check was created inline, unnamed).
  if to_regclass('public.growth_events') is not null then
    alter table public.growth_events drop constraint if exists growth_events_kind_check;
    alter table public.growth_events add constraint growth_events_kind_check
      check (kind in (
        'correction', 'failure_mode_opened', 'failure_mode_addressed', 'failure_mode_regressed',
        'candidate_opened', 'candidate_resolved', 'memory_promoted',
        'autonomy_promoted', 'autonomy_demoted', 'delegation_proposed',
        'mechanism_judged', 'mechanism_retired'));
  end if;

  alter table public.mechanism_registry enable row level security;
  alter table public.mechanism_judgments enable row level security;

  drop policy if exists mechanism_registry_select on public.mechanism_registry;
  execute $p$
    create policy mechanism_registry_select on public.mechanism_registry
      for select to authenticated
      using (activity_space_id is null or public.is_activity_space_member(activity_space_id))
  $p$;
  drop policy if exists mechanism_judgments_select on public.mechanism_judgments;
  execute $p$
    create policy mechanism_judgments_select on public.mechanism_judgments
      for select to authenticated
      using (exists (
        select 1 from public.mechanism_registry r
        where r.id = mechanism_id
          and (r.activity_space_id is null or public.is_activity_space_member(r.activity_space_id))
      ))
  $p$;

  revoke all on table public.mechanism_registry from public, anon, authenticated;
  grant select on table public.mechanism_registry to authenticated;
  grant select, insert, update, delete on table public.mechanism_registry to service_role;

  revoke all on table public.mechanism_judgments from public, anon, authenticated;
  grant select on table public.mechanism_judgments to authenticated;
  grant select, insert, update, delete on table public.mechanism_judgments to service_role;
end $$;
