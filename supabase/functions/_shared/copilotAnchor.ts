// A Copilot session's run bookkeeping, shared by the two writers that
// touch it: Clay's chat driver in run-agent, which persists the
// approval a turn stops for and appends what turns say to the kept
// conversation, and the automations tick, which lapses undecided
// Copilot approvals and answers their paused turns. All writes here
// are the service role's — the run's own bookkeeping, as for every
// run; nothing reaches data the person could not reach themselves.

import {
  externalizePendingImages, externalizeTranscriptImages, stripPendingImages, stripToolResultImages,
  supabaseImageStore, type TranscriptImageStore,
} from "./toolResultImages.ts";
import { serializeMessagesWire } from "./chatContext.ts";
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { canonicalCalls, type Msg, type PendingApproval } from "./agentLoop.ts";
import { approvalSummary, type ApprovalDisplay } from "./integrationTools.ts";
import { sha256Hex } from "./googleOAuth.ts";
import { copilotApprovalExpiresAt, type PanelMessage } from "./copilotSession.ts";
import { recordRunEvent } from "./runEvents.ts";

/** How the Copilot signs its steps, comments and notifications. */
export const COPILOT_AGENT_NAME = "Clayware Copilot";

export interface PersistedApproval { actionId: string; inputHash: string; summary: string }

/**
 * A Copilot turn stopped for approval: the paused turn is saved on the
 * session's run (its transcript, as a run's own), the run goes to
 * awaiting_approval, the action is written with its expiry, and the
 * starter is told through the Inbox (the notification carries the
 * action, having no Element to carry). The caller owns the steps it
 * writes.
 */
export async function persistCopilotApproval(args: {
  admin: SupabaseClient;
  run: { id: string; triggered_by: string | null; activity_space_id?: string | null };
  pending: PendingApproval;
  messages: Msg[];
  turns: number;
  nudges: number;
  displays: ApprovalDisplay[];
  integrationId: string | null;
  now?: Date;
  /** Transcript fields the chat keeps beside its messages (its view
   *  context, its code execution container): carried through the pause,
   *  so the turn resumes where it was. */
  keep?: Record<string, unknown>;
  /** Optional storage adapter for append-only image refs (tools-15). */
  imageStore?: TranscriptImageStore;
  imageScope?: string;
}): Promise<PersistedApproval> {
  const { admin, run, pending } = args;
  const now = args.now ?? new Date();
  const summary = approvalSummary(args.displays);
  const inputHash = await sha256Hex(canonicalCalls(pending.calls));
  const store = args.imageStore ?? (admin.storage ? supabaseImageStore(admin) : null);
  const scope = args.imageScope ?? run.id;
  const persistedMessages = store
    ? await externalizeTranscriptImages(args.messages, store, scope)
    : stripToolResultImages(args.messages);
  const persistedPending = store
    ? await externalizePendingImages(pending, store, scope)
    : stripPendingImages(pending);
  // jsonb refuses NUL; tool output can carry it.
  const transcript = JSON.parse(
    JSON.stringify({
      ...(args.keep ?? {}),
      messages: persistedMessages,
      messagesJson: serializeMessagesWire(persistedMessages),
      turns: args.turns,
      nudges: args.nudges,
      pending: persistedPending,
    }).replace(/\\u0000/g, ""),
  );
  const { error: tErr } = await admin.from("agent_runs").update({ transcript }).eq("id", run.id);
  if (tErr) throw new Error(`経過を保存できませんでした: ${tErr.message}`);
  const { data: waiting } = await admin.from("agent_runs").update({ status: "awaiting_approval", summary })
    .eq("id", run.id).eq("status", "running").select("id").maybeSingle();
  if (!waiting) throw new Error("承認待ちに移れませんでした。");
  const { data: action, error: aErr } = await admin.from("agent_actions").insert({
    run_id: run.id, element_id: null, tool_use_id: pending.calls[0].id,
    tool: pending.calls.length === 1 ? pending.calls[0].name : "batch",
    input: { calls: pending.calls, display: args.displays }, input_hash: inputHash, summary,
    integration_id: args.integrationId, expires_at: copilotApprovalExpiresAt(now),
  }).select("id").single();
  if (aErr || !action) throw new Error(`承認依頼を保存できませんでした: ${aErr?.message ?? "unknown"}`);
  await recordRunEvent(admin, {
    runId: run.id,
    spaceId: run.activity_space_id ?? null,
    kind: "approval_stop",
    payload: {
      calls: pending.calls.map((c) => c.name),
      input_hash: inputHash,
    },
  });
  if (run.triggered_by) {
    await admin.from("notifications").insert({
      recipient_id: run.triggered_by, actor_name: COPILOT_AGENT_NAME, kind: "approval_requested",
      agent_run_id: run.id, agent_action_id: action.id, title: `${COPILOT_AGENT_NAME} が承認を求めています`, body: summary,
    }).then(() => {}, () => {});
  }
  return { actionId: action.id as string, inputHash, summary };
}

/** Reads the kept conversation, changes it, writes it back. The run's
 *  claim serialises the writers — one driver at a time — so a plain
 *  read-modify-write is the honest shape here. */
export async function updateCopilotSessionMessages(
  admin: SupabaseClient,
  sessionId: string,
  change: (messages: PanelMessage[]) => PanelMessage[],
): Promise<void> {
  const { data } = await admin.from("ai_sessions").select("messages").eq("id", sessionId).maybeSingle();
  const current = (Array.isArray(data?.messages) ? data.messages : []) as PanelMessage[];
  await admin.from("ai_sessions")
    .update({ messages: change(current), updated_at: new Date().toISOString() })
    .eq("id", sessionId);
}
