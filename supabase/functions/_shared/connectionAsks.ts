import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  connectorNeeds,
  foldConnectorName,
  type ConnectorNeedKind,
  type ConnectorRowLike,
} from "./connectorNeeds.ts";

// Connection asks — the creators and the live fold (P-04).
//
// A connection ask is the Space-owned record of a connection a piece
// of work is waiting on, written when proposeConnection (the catalog
// tool) judges a proposal and the work still waits. It exists because
// the ask's previous homes could not be seen from outside themselves:
// the tool's return value (read by the caller alone) and, for the
// in-app drivers, one conversation's transcript. The record here is
// the twin of credentialRequests.ts, with the same disciplines:
//
//   - the server alone writes it (this module, through the service
//     role); members read it under RLS and Settings renders it;
//   - it carries display data only — a name, a need kind, the waiting
//     work in words. No secret is ever near it;
//   - one open ask per (Space, folded name): the table's partial
//     unique index is the backstop, this module's find-or-create is
//     the shape, and a second proposal refreshes the standing ask
//     (newest waiting work, asker and entry) instead of stacking;
//   - RESOLVED is never stored. Whether an ask still stands is
//     derived from the Space's live connections (connectionAskOpen),
//     the connect card's discipline: a connection landing by any
//     route — sign-in finish, credential save, draft activation —
//     clears the ask with no writer touching this table. The stored
//     transitions are only a person's dismissal (the owner's RPC)
//     and the clock (an ask past its expiry reads as closed; the
//     'expired' status is a future sweep's, not written here).

/** An open ask's life: a proposal refreshes it back to a full span. */
export const CONNECTION_ASK_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export type ConnectionAskEntry = "external" | "panel" | "conversation" | "system";

export interface ConnectionAskRow {
  id: string;
  activity_space_id: string;
  name: string;
  name_key: string;
  preset_key: string | null;
  integration_id: string | null;
  need_kind: ConnectorNeedKind;
  waiting_for: string;
  entry: ConnectionAskEntry;
  requested_by: string | null;
  status: string;
  expires_at: string;
  created_at: string;
  updated_at: string;
}

const ASK_COLUMNS =
  "id, activity_space_id, name, name_key, preset_key, integration_id, need_kind, waiting_for, entry, requested_by, status, expires_at, created_at, updated_at";

/**
 * Pure. Whether an ask still stands, read against the Space's live
 * connections: stored-pending, inside its life, and the name still a
 * need (missing or reauth) in the live rows. `rows` are the Space's
 * connections as connectorNeeds reads them (the caller filters to the
 * mcp/http kinds, as the judgement does).
 */
export function connectionAskOpen(
  ask: Pick<ConnectionAskRow, "name" | "status" | "expires_at">,
  rows: readonly ConnectorRowLike[],
  now: Date = new Date(),
): boolean {
  if (ask.status !== "pending") return false;
  if (new Date(ask.expires_at).getTime() <= now.getTime()) return false;
  return connectorNeeds([ask.name], rows).length > 0;
}

/** Pure. The asks that still stand, each with its need kind as the
 *  live rows judge it now (an ask born "missing" whose row has since
 *  been created but refused reads "reauth"). */
export function liveConnectionAsks(
  asks: readonly ConnectionAskRow[],
  rows: readonly ConnectorRowLike[],
  now: Date = new Date(),
): { ask: ConnectionAskRow; kind: ConnectorNeedKind }[] {
  const out: { ask: ConnectionAskRow; kind: ConnectorNeedKind }[] = [];
  for (const ask of asks) {
    if (ask.status !== "pending") continue;
    if (new Date(ask.expires_at).getTime() <= now.getTime()) continue;
    const need = connectorNeeds([ask.name], rows)[0];
    if (need) out.push({ ask, kind: need.kind });
  }
  return out;
}

async function findPendingAsk(
  admin: SupabaseClient,
  spaceId: string,
  nameKey: string,
): Promise<ConnectionAskRow | null> {
  const { data } = await admin.from("connection_asks")
    .select(ASK_COLUMNS)
    .eq("activity_space_id", spaceId)
    .eq("name_key", nameKey)
    .eq("status", "pending")
    .order("created_at", { ascending: false })
    .limit(1);
  return ((data ?? [])[0] as ConnectionAskRow | undefined) ?? null;
}

/**
 * Find-or-create the open ask for one name in one Space. A standing
 * ask is refreshed — the waiting work, asker and entry become the
 * newest proposal's, its life restarts, and a connection row learned
 * since is filled in — and reported as not created, unless it had
 * already lapsed: a lapsed ask revived by a fresh proposal counts as
 * created (its owners hear about it again, as they would a new ask).
 * A lost insert race (the partial unique index's 23505) re-reads the
 * winner and refreshes it, the draft starter's convergence.
 */
export async function ensureConnectionAsk(
  admin: SupabaseClient,
  args: {
    spaceId: string;
    name: string;
    presetKey: string | null;
    integrationId: string | null;
    needKind: ConnectorNeedKind;
    waitingFor: string;
    entry: ConnectionAskEntry;
    requestedBy: string | null;
  },
): Promise<{ ask: ConnectionAskRow; created: boolean } | null> {
  const nameKey = foldConnectorName(args.name);
  if (!nameKey || !args.spaceId) return null;
  const now = new Date();
  const expiresAt = new Date(now.getTime() + CONNECTION_ASK_TTL_MS).toISOString();
  const refresh = {
    name: args.name,
    preset_key: args.presetKey,
    need_kind: args.needKind,
    waiting_for: args.waitingFor.slice(0, 300),
    entry: args.entry,
    requested_by: args.requestedBy,
    expires_at: expiresAt,
    updated_at: now.toISOString(),
  };

  const existing = await findPendingAsk(admin, args.spaceId, nameKey);
  if (existing) {
    // Read the standing ask's life before refreshing it: the refresh
    // rewrites expires_at, and whether it had already run out is
    // what makes this a revival rather than a touch.
    const lapsed = new Date(existing.expires_at).getTime() <= now.getTime();
    const { data: updated, error } = await admin.from("connection_asks")
      .update({
        ...refresh,
        preset_key: args.presetKey ?? existing.preset_key,
        integration_id: args.integrationId ?? existing.integration_id,
        requested_by: args.requestedBy ?? existing.requested_by,
      })
      .eq("id", existing.id)
      .select(ASK_COLUMNS)
      .single();
    if (error || !updated) return null;
    return { ask: updated as ConnectionAskRow, created: lapsed };
  }

  const { data: inserted, error } = await admin.from("connection_asks")
    .insert({
      activity_space_id: args.spaceId,
      name_key: nameKey,
      integration_id: args.integrationId,
      ...refresh,
    })
    .select(ASK_COLUMNS)
    .single();
  if (!error && inserted) return { ask: inserted as ConnectionAskRow, created: true };
  if (error?.code !== "23505") return null;
  // A concurrent proposal won the insert: converge on its row.
  const winner = await findPendingAsk(admin, args.spaceId, nameKey);
  if (!winner) return null;
  const { data: updated } = await admin.from("connection_asks")
    .update({
      ...refresh,
      preset_key: args.presetKey ?? winner.preset_key,
      integration_id: args.integrationId ?? winner.integration_id,
      requested_by: args.requestedBy ?? winner.requested_by,
    })
    .eq("id", winner.id)
    .select(ASK_COLUMNS)
    .single();
  return updated ? { ask: updated as ConnectionAskRow, created: false } : null;
}

const ENTRY_LABELS: Record<ConnectionAskEntry, string> = {
  external: "外部（MCP）からの提案",
  panel: "Copilot パネルからの提案",
  conversation: "会話からの提案",
  system: "定期チェックからの検知",
};

/**
 * Tell the Space's owners a connection is being waited on (the
 * owners' Inbox is the notifications table). Called only when an ask
 * is created — a refreshed ask sends nothing, so repeat proposals
 * cannot flood the Inbox. Unlike the credential capture's letter,
 * this one goes even when the asker is an owner: the surface an
 * owner asks from (an MCP client, above all) is not a Clayware
 * surface, so the letter is the bridge back to Settings, where the
 * ask stands until the connection lands. Best-effort, like every
 * notification here.
 */
export async function notifyConnectionAskOwners(
  admin: SupabaseClient,
  args: { spaceId: string; name: string; waitingFor: string; entry: ConnectionAskEntry },
): Promise<number> {
  const { data: owners } = await admin.from("activity_space_members")
    .select("user_id")
    .eq("activity_space_id", args.spaceId)
    .eq("role", "owner");
  let sent = 0;
  for (const o of owners ?? []) {
    const { error } = await admin.from("notifications").insert({
      recipient_id: (o as { user_id: string }).user_id,
      actor_name: "Clayware Agent",
      kind: "status_change",
      title: args.name,
      body: `${args.waitingFor.slice(0, 300)} — ${ENTRY_LABELS[args.entry]}。接続はオーナーが行います。Settings › Connectors の確認事項から接続できます。`,
    });
    if (!error) sent += 1;
  }
  return sent;
}

/**
 * The one call proposeConnection makes per waiting name: ensure the
 * ask, and on creation alone, send its owners the letter. Returns
 * null when the record could not be written — the proposal's own
 * answer never depends on its ask being recorded, but the caller
 * says so in its note rather than swallowing the failure.
 */
export async function recordConnectionAsk(
  admin: SupabaseClient,
  args: {
    spaceId: string;
    name: string;
    presetKey: string | null;
    integrationId: string | null;
    needKind: ConnectorNeedKind;
    waitingFor: string;
    entry: ConnectionAskEntry;
    requestedBy: string | null;
  },
): Promise<{ ask: ConnectionAskRow; created: boolean } | null> {
  const got = await ensureConnectionAsk(admin, args).catch(() => null);
  if (!got) return null;
  if (got.created) {
    await notifyConnectionAskOwners(admin, {
      spaceId: args.spaceId, name: args.name, waitingFor: args.waitingFor, entry: args.entry,
    }).catch(() => 0);
  }
  return got;
}
