import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  DRAFT_OPEN_STATUSES, MAX_OPEN_DRAFTS_PER_REQUESTER, MAX_OPEN_DRAFTS_PER_SPACE, draftNameKey,
} from "../connectorDraft.ts";

// Starting a connection draft (G4), as a server-side component.
//
// Until now the only starter was the web's createDraft
// (web/src/AIP/connectors/draftData.ts, entry C): it writes the draft
// record, writes its drafting run, and sets the run going. This is
// the same three steps behind the catalog, so an agent — Clayware's
// own from the panel or a conversation, or an outside one over MCP —
// can start a draft the person then reviews in the same surfaces.
// The drafting itself, the testing and the activation are untouched:
// the driver (run-agent) works the record this writes, and
// activation stays the owner's RPC, never a tool.
//
// Everything runs on the caller's client, exactly as the web's does:
// RLS decides who may write a draft (a Space member, born
// 'drafting') and a run (its starter), and the run-agent invoke goes
// out with the caller's own JWT — the shape supabase.functions.invoke
// gives the web. The automations/heartbeat precedent (a fetch with a
// JWT the server holds for someone else) is for fires nobody is
// present for; here someone IS present — the caller — so their own
// JWT is the honest credential, and the run is driven, as every run
// is, only by the person who started it.
//
// The caps and the one-open-draft-per-name rule are the existing
// ones (connectorDraft.ts is their home; the web mirrors the caps in
// the open). A name that already has an open draft converges to it —
// starting twice never makes two — and the partial unique index is
// the hard backstop when two starts race.

export interface DraftStartAsk {
  name: string;
  purpose: string;
  docsUrl?: string | null;
  /** The surface asking: 'settings' on the web; the catalog entry's name here. */
  entry: string;
  /** The work waiting on this connection. The catalog tool's purpose serves as it. */
  waitingFor?: string | null;
  /** Set when the draft updates an existing connection instead of adding one. */
  targetIntegrationId?: string | null;
  sourceRunId?: string | null;
  sourceSessionId?: string | null;
  elementIds?: string[];
}

export interface DraftStartSummary {
  id: string;
  name: string;
  kind: string;
  status: string;
  targetIntegrationId: string | null;
  draftRunId: string | null;
  createdAt: string;
  updatedAt: string;
}

export type DraftStartResult =
  | { kind: "created"; draft: DraftStartSummary; runId: string | null; runStarted: boolean; note?: string }
  | { kind: "existing"; draft: DraftStartSummary }
  | { kind: "refused"; reason: string };

const SUMMARY_COLUMNS =
  "id, activity_space_id, name, name_key, kind, status, target_integration_id, draft_run_id, created_at, updated_at";

interface DraftRowLite {
  id: string;
  activity_space_id: string;
  name: string;
  name_key: string;
  kind: string;
  status: string;
  target_integration_id: string | null;
  draft_run_id: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

function summarize(row: DraftRowLite): DraftStartSummary {
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    status: row.status,
    targetIntegrationId: row.target_integration_id,
    draftRunId: row.draft_run_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** An Edge Function error with the function's own `error` message
 *  when it sent one — the web's functionError, the same reading. */
async function invokeError(error: Error): Promise<string> {
  let message = error.message;
  if ("context" in error && error.context instanceof Response) {
    try { message = ((await error.context.json()) as { error?: string }).error ?? message; } catch { /* keep the transport error */ }
  }
  return message;
}

export async function startIntegrationDraft(
  db: SupabaseClient,
  spaceId: string,
  userId: string | null,
  ask: DraftStartAsk,
): Promise<DraftStartResult> {
  if (!userId) return { kind: "refused", reason: "Sign in to continue." };
  const name = ask.name.trim();
  if (!name) return { kind: "refused", reason: "A service name is required." };
  if (!ask.purpose.trim()) return { kind: "refused", reason: "A purpose is required." };

  // The open drafts of the Space: the convergence target and the
  // caps are both read from this one set, as the web reads its list.
  const { data: openData, error: openError } = await db
    .from("integration_drafts")
    .select(SUMMARY_COLUMNS + ", created_by")
    .eq("activity_space_id", spaceId)
    .in("status", [...DRAFT_OPEN_STATUSES])
    .order("created_at", { ascending: false });
  if (openError) return { kind: "refused", reason: openError.message };
  const open = (openData ?? []) as unknown as DraftRowLite[];

  const key = draftNameKey(name);
  const existing = open.find((d) => d.name_key === key);
  if (existing) return { kind: "existing", draft: summarize(existing) };

  if (open.length >= MAX_OPEN_DRAFTS_PER_SPACE) {
    return { kind: "refused", reason: "Too many drafts are open in this Space. Finish or close one before starting another." };
  }
  if (open.filter((d) => d.created_by === userId).length >= MAX_OPEN_DRAFTS_PER_REQUESTER) {
    return { kind: "refused", reason: "You have too many drafts open. Finish or close one before starting another." };
  }

  const { data: inserted, error: insertError } = await db
    .from("integration_drafts")
    .insert({
      activity_space_id: spaceId,
      name,
      name_key: key,
      kind: "http",
      status: "drafting",
      request_context: {
        entry: ask.entry,
        waitingFor: ask.waitingFor ?? null,
        purpose: ask.purpose,
        docsUrl: ask.docsUrl || null,
        sourceRunId: ask.sourceRunId ?? null,
        sourceSessionId: ask.sourceSessionId ?? null,
        elementIds: ask.elementIds ?? [],
      },
      target_integration_id: ask.targetIntegrationId ?? null,
      created_by: userId,
    })
    .select(SUMMARY_COLUMNS)
    .single();
  if (insertError || !inserted) {
    // The partial unique index is the backstop for the name: two
    // starts racing for one name land here on the losing side. Read
    // the winner back and converge to it rather than failing.
    if (insertError && (insertError as { code?: string }).code === "23505") {
      const { data: winner } = await db
        .from("integration_drafts")
        .select(SUMMARY_COLUMNS)
        .eq("activity_space_id", spaceId)
        .eq("name_key", key)
        .in("status", [...DRAFT_OPEN_STATUSES])
        .order("created_at", { ascending: false })
        .limit(1);
      const row = (winner ?? [])[0] as DraftRowLite | undefined;
      if (row) return { kind: "existing", draft: summarize(row) };
    }
    return { kind: "refused", reason: insertError?.message ?? "the draft could not be created" };
  }
  const draft = summarize(inserted as DraftRowLite);

  const { data: run, error: runError } = await db
    .from("agent_runs")
    .insert({
      integration_draft_id: draft.id, element_id: null, triggered_by: userId, triggered_from: ask.entry,
      status: "queued", mode: "draft",
    })
    .select("id")
    .single();
  if (runError || !run) {
    // The draft exists without its run — the state the web's own
    // failure would leave, said out loud rather than hidden. The
    // record is visible in Settings; nothing here pretends it runs.
    return {
      kind: "created", draft, runId: null, runStarted: false,
      note: `下書きは作られましたが、起草ランを作成できませんでした: ${runError?.message ?? "unknown error"}`,
    };
  }
  const runId = (run as { id: string }).id;

  // Set the run going, the web's startDraftRun: a bare { runId } —
  // the run's opening carries the request context. A failure here
  // leaves a queued run a person can still start from the draft's
  // screen (its message send invokes run-agent the same way).
  const { error: invokeErr } = await db.functions.invoke("run-agent", { body: { runId } });
  if (invokeErr) {
    return {
      kind: "created", draft, runId, runStarted: false,
      note: `下書きと起草ランは作られましたが、ランを開始できませんでした: ${await invokeError(invokeErr)}`,
    };
  }
  return { kind: "created", draft, runId, runStarted: true };
}
