import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";

// P-05 / F6 (ATHP-006): the scheduled connection retest. Secret-based
// mcp/http connections silently rot (tokens revoked, endpoints moved);
// the only cure is to test them again before a person depends on them.
// The tick re-tests connections whose last_test is older than the
// Space's interval (default 7 days) through the existing
// integration-test function, with the Space owner's session — the
// verdict lands in last_test, and failures flow into the failure-mode
// ledger via the existing credential test_failed harvest (P-29).
// Model connections are excluded (their keys are quota, not sessions),
// and OAuth rows are excluded in this slice (their retest semantics
// are the providers' refresh, exercised by use).

export interface RetestIntegrationRow {
  id: string;
  activity_space_id: string;
  kind: string | null;
  auth_type: string | null;
  enabled: boolean;
  last_test: { at?: string; retest_claimed_at?: string } | null;
}

export interface RetestSpaceSetting {
  activity_space_id: string;
  enabled: boolean;
  intervalDays: number;
}

const CLAIM_STALE_MS = 15 * 60_000;

/** Pure. Which connections are due a retest, oldest test first. */
export function dueRetests(
  rows: RetestIntegrationRow[],
  settings: Map<string, RetestSpaceSetting>,
  now: Date,
  limit: number,
): RetestIntegrationRow[] {
  const due: { row: RetestIntegrationRow; at: number }[] = [];
  for (const row of rows) {
    if (!row.enabled) continue;
    if (row.kind !== "mcp" && row.kind !== "http") continue;
    if (!row.auth_type || row.auth_type === "none" || row.auth_type === "oauth") continue;
    const setting = settings.get(row.activity_space_id);
    if (!setting || !setting.enabled) continue;
    const claimedAt = row.last_test?.retest_claimed_at ? Date.parse(row.last_test.retest_claimed_at) : NaN;
    if (Number.isFinite(claimedAt) && now.getTime() - claimedAt < CLAIM_STALE_MS) continue;
    const at = row.last_test?.at ? Date.parse(row.last_test.at) : NaN;
    const dueAt = Number.isFinite(at) ? at + setting.intervalDays * 86_400_000 : 0;
    if (now.getTime() >= dueAt) due.push({ row, at: Number.isFinite(at) ? at : 0 });
  }
  due.sort((a, b) => a.at - b.at);
  return due.slice(0, limit).map((d) => d.row);
}

export interface RetestDeps {
  sessionFor: (userId: string) => Promise<{ jwt: string }>;
  callTest: (jwt: string, integrationId: string) => Promise<void>;
  spaceOwner: (spaceId: string) => Promise<string | null>;
}

export interface RetestResult {
  started: number;
  failed: number;
}

const MAX_RETESTS_PER_TICK = 5;

/**
 * One retest pass. Each due connection is claimed by stamping
 * retest_claimed_at into last_test with an optimistic-concurrency
 * update (the row must still carry the last_test we read), so two
 * ticks never test the same connection twice; the stamp ages out
 * after 15 minutes if the test call itself dies.
 */
export async function runConnectionRetests(
  admin: SupabaseClient,
  now: Date,
  deps: RetestDeps,
): Promise<RetestResult> {
  const result: RetestResult = { started: 0, failed: 0 };

  const { data: spaceRows } = await admin.from("activity_spaces")
    .select("id, connection_retest_enabled, connection_retest_owner_id, connection_retest_interval_days");
  const settings = new Map<string, RetestSpaceSetting>();
  const owners = new Map<string, string | null>();
  for (const s of (spaceRows ?? []) as { id: string; connection_retest_enabled: boolean; connection_retest_owner_id: string | null; connection_retest_interval_days: number }[]) {
    settings.set(s.id, {
      activity_space_id: s.id,
      enabled: s.connection_retest_enabled !== false,
      intervalDays: s.connection_retest_interval_days ?? 7,
    });
    owners.set(s.id, s.connection_retest_owner_id);
  }

  const { data: rows } = await admin.from("integrations")
    .select("id, activity_space_id, kind, auth_type, enabled, last_test")
    .eq("enabled", true).in("kind", ["mcp", "http"]).limit(200);
  const due = dueRetests((rows ?? []) as RetestIntegrationRow[], settings, now, MAX_RETESTS_PER_TICK);

  for (const row of due) {
    const claimed = { ...(row.last_test ?? {}), retest_claimed_at: now.toISOString() };
    let claimQuery = admin.from("integrations").update({ last_test: claimed }).eq("id", row.id);
    claimQuery = row.last_test == null
      ? claimQuery.is("last_test", null)
      : claimQuery.eq("last_test", row.last_test as never);
    const { data: claimedRows } = await claimQuery.select("id");
    if (!claimedRows?.length) continue;

    const ownerId = owners.get(row.activity_space_id) ?? (await deps.spaceOwner(row.activity_space_id));
    if (!ownerId) { result.failed += 1; continue; }
    try {
      const session = await deps.sessionFor(ownerId);
      await deps.callTest(session.jwt, row.id);
      result.started += 1;
    } catch (e) {
      result.failed += 1;
      console.error("connection retest failed", row.id, e instanceof Error ? e.message : e);
    }
  }
  return result;
}
