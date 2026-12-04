import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// P-29 Stage 0 ledgers: the migration's shape is part of the
// contract — failure_modes keyed per (Space, surface, class,
// subject), growth_events append-only with the fixed kind
// vocabulary, cursors for the aggregation pass, RLS on with member
// reads, explicit GRANTs, and NO write policy for anyone: the
// service role (the tick) is the only writer.
const sql = readFileSync(
  new URL("../../supabase/migrations/20270220090000_failure_modes_growth_events.sql", import.meta.url),
  "utf8",
);

describe("failure modes / growth events migration (P-29 Stage 0)", () => {
  it("is guarded and creates all three tables", () => {
    expect(sql).toContain("to_regclass('public.activity_spaces')");
    expect(sql).toContain("create table if not exists public.failure_modes");
    expect(sql).toContain("create table if not exists public.growth_events");
    expect(sql).toContain("create table if not exists public.failure_mode_cursors");
  });

  it("failure modes are keyed per Space, surface, class and subject", () => {
    expect(sql).toContain("unique (activity_space_id, surface, class, subject_key)");
    expect(sql).toContain("'run_event', 'failure_detail', 'draft', 'credential_test', 'definition_test', 'integration_test'");
    expect(sql).toContain("check (state in ('open', 'addressed', 'regressed'))");
    expect(sql).toContain("occurrence_count integer not null default 0");
    expect(sql).toContain("sample_refs jsonb not null default '[]'::jsonb");
  });

  it("growth events carry the fixed kind vocabulary", () => {
    for (const kind of [
      "correction", "failure_mode_opened", "failure_mode_addressed", "failure_mode_regressed",
      "candidate_opened", "candidate_resolved", "memory_promoted",
      "autonomy_promoted", "autonomy_demoted", "delegation_proposed",
    ]) {
      expect(sql).toContain(`'${kind}'`);
    }
  });

  it("RLS is on, members read their Space, and nobody writes through a policy", () => {
    expect(sql).toContain("alter table public.failure_modes enable row level security");
    expect(sql).toContain("alter table public.growth_events enable row level security");
    expect(sql).toContain("alter table public.failure_mode_cursors enable row level security");
    expect(sql).toContain("public.is_activity_space_member(activity_space_id)");
    expect(sql).not.toMatch(/for (insert|update|delete)/);
  });

  it("grants are explicit: members select, the service role writes", () => {
    expect(sql).toContain("grant select on table public.failure_modes to authenticated");
    expect(sql).toContain("grant select, insert, update, delete on table public.failure_modes to service_role");
    expect(sql).toContain("grant select on table public.growth_events to authenticated");
    expect(sql).toContain("grant select, insert, update, delete on table public.growth_events to service_role");
    // The cursor table is tick-internal: no member grant at all.
    expect(sql).not.toContain("on table public.failure_mode_cursors to authenticated");
  });
});
