import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { recordConnectionAsk } from "./connectionAsks.ts";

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
  name?: string;
  kind: string | null;
  auth_type: string | null;
  secret_id?: string | null;
  enabled: boolean;
  last_test: { at?: string; retest_claimed_at?: string; code?: string; ok?: boolean } | null;
}

export interface RetestSpaceSetting {
  activity_space_id: string;
  enabled: boolean;
  intervalDays: number;
}

const CLAIM_STALE_MS = 15 * 60_000;
/** CM-06: OAuth connections carrying a stored token are re-tested daily so
 *  expired/revoked grants surface before a job depends on them. */
export const OAUTH_RETEST_INTERVAL_DAYS = 1;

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
    if (!row.auth_type || row.auth_type === "none") continue;
    const isOauth = row.auth_type === "oauth";
    // CM-06: OAuth rows are included ONLY when a secret/token has actually been stored.
    if (isOauth && !row.secret_id) continue;
    const setting = settings.get(row.activity_space_id);
    if (!setting || !setting.enabled) continue;
    const claimedAt = row.last_test?.retest_claimed_at ? Date.parse(row.last_test.retest_claimed_at) : NaN;
    if (Number.isFinite(claimedAt) && now.getTime() - claimedAt < CLAIM_STALE_MS) continue;
    const at = row.last_test?.at ? Date.parse(row.last_test.at) : NaN;
    const intervalDays = isOauth ? Math.min(setting.intervalDays, OAUTH_RETEST_INTERVAL_DAYS) : setting.intervalDays;
    const dueAt = Number.isFinite(at) ? at + intervalDays * 86_400_000 : 0;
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

/** Pure. The optimistic-concurrency filters for claiming one row:
 *  the test stamp and the claim stamp we read must still be the ones
 *  on the row. JSON paths, never the whole last_test object —
 *  supabase-js stringifies an object filter value as
 *  "[object Object]", which PostgREST refuses as invalid JSON, so
 *  the claim never landed and the same five rows failed every tick.
 *  A null value means the path must still be absent/null. */
export function retestClaimFilters(
  lastTest: RetestIntegrationRow["last_test"],
): { column: string; value: string | null }[] {
  return [
    { column: "last_test->>at", value: lastTest?.at ?? null },
    { column: "last_test->>retest_claimed_at", value: lastTest?.retest_claimed_at ?? null },
  ];
}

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
    .select("id, activity_space_id, name, kind, auth_type, secret_id, enabled, last_test")
    .eq("enabled", true).in("kind", ["mcp", "http"]).limit(200);
  const due = dueRetests((rows ?? []) as RetestIntegrationRow[], settings, now, MAX_RETESTS_PER_TICK);

  for (const row of due) {
    const claimed = { ...(row.last_test ?? {}), retest_claimed_at: now.toISOString() };
    let claimQuery = admin.from("integrations").update({ last_test: claimed }).eq("id", row.id);
    for (const f of retestClaimFilters(row.last_test)) {
      claimQuery = f.value === null ? claimQuery.is(f.column, null) : claimQuery.eq(f.column, f.value);
    }
    const { data: claimedRows, error: claimError } = await claimQuery.select("id");
    if (claimError) {
      result.failed += 1;
      console.error("connection retest claim failed", row.id, claimError.message);
      continue;
    }
    if (!claimedRows?.length) continue;

    const ownerId = owners.get(row.activity_space_id) ?? (await deps.spaceOwner(row.activity_space_id));
    if (!ownerId) { result.failed += 1; continue; }
    try {
      const session = await deps.sessionFor(ownerId);
      await deps.callTest(session.jwt, row.id);
      result.started += 1;
      // CM-06: if the retest just surfaced an expired/refused credential, raise
      // a Space-level system reauth ask so Settings › Connectors surfaces it early.
      const { data: after } = await admin.from("integrations")
        .select("name, preset, last_test").eq("id", row.id).maybeSingle();
      const afterTest = (after as { last_test?: { ok?: boolean; code?: string } } | null)?.last_test;
      if (afterTest && afterTest.ok === false && (afterTest.code === "auth_failed" || afterTest.code === "oauth_expired")) {
        const label = (after as { name?: string } | null)?.name ?? row.name ?? "接続";
        await recordConnectionAsk(admin, {
          spaceId: row.activity_space_id,
          name: label,
          presetKey: (after as { preset?: string | null } | null)?.preset ?? null,
          integrationId: row.id,
          needKind: "reauth",
          waitingFor: "定期の接続チェックで再認証が必要になりました",
          entry: "system",
          requestedBy: null,
        }).catch(() => {});
      }
    } catch (e) {
      result.failed += 1;
      console.error("connection retest failed", row.id, e instanceof Error ? e.message : e);
    }
  }
  return result;
}
