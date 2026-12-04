import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { errorMessage, type BoardActor } from "./boardTools.ts";

// P-35 (ELE_ATHP-064): no completion without a successor — a deterministic
// tool-layer mechanism, not a model discipline. Every closing call
// (reportOutcome; updateElement / bulkUpdateElements moving an Element to
// a terminal status) must carry a `handoff` argument saying what happens
// next. The dispatch layer refuses the call when it is missing or
// malformed, so "the work just ended" is unrepresentable unless the
// caller either names a successor or explicitly declares the true end of
// the whole program with a terminal reason.
//
// The close order is mechanical and fixed:
//   (a) the handoff is recorded in task_handoffs,
//   (b) the successor is created (or resolved), claimed by the same
//       holder and moved to in_progress, with the start order posted on
//       it as a comment,
//   (c) only then does the caller's own close proceed.
// A failure before (c) leaves the task open and the handoff row at the
// state it reached — the ledger shows exactly where the chain broke.

export interface HandoffCreate {
  title: string;
  description?: string;
  priority?: string;
  action?: string;
  labels?: string[];
}

export interface Handoff {
  next: { elementId: string } | { create: HandoffCreate } | null;
  startOrder?: string;
  context?: string;
  terminalReason?: string;
}

export const HANDOFF_PROPERTY = {
  type: "object",
  description:
    "後継への引き継ぎ（必須）。仕事は後継なしに終われない。next に後継 Element の id か、" +
    "新規作成する後継の定義 {create:{title,...}} を入れ、startOrder（開始命令）と context（伝達事項）を必ず添える。" +
    "プログラム全体の本当の終端だけは next:null と terminalReason（終端の理由）で宣言できる。",
  properties: {
    next: {
      description: "後継: {elementId} か {create:{title, description?, priority?, action?, labels?}}。終端のときだけ null",
    },
    startOrder: { type: "string", description: "後継への開始命令（next があるとき必須）" },
    context: { type: "string", description: "後継への伝達事項（next があるとき必須）" },
    terminalReason: { type: "string", description: "終端の理由（next が null のとき必須）" },
  },
  additionalProperties: false,
} as const;

export const HANDOFF_REQUIRED_ERROR =
  "handoff is required: work cannot close without a successor. Pass handoff: {next: {elementId} or {create: {title, ...}}, startOrder, context} — " +
  "or, only when the whole program truly ends here, handoff: {next: null, terminalReason}.";

function str(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

/** Pure. Validate a raw handoff argument. */
export function parseHandoff(raw: unknown): { ok: true; handoff: Handoff } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: HANDOFF_REQUIRED_ERROR };
  const h = raw as Record<string, unknown>;
  const startOrder = str(h.startOrder);
  const context = str(h.context);
  const terminalReason = str(h.terminalReason);
  if (h.next === null || h.next === undefined) {
    if (h.next === undefined && (startOrder || context)) return { ok: false, error: HANDOFF_REQUIRED_ERROR };
    if (!terminalReason) {
      return { ok: false, error: "handoff.next is null (terminal) but terminalReason is missing. A terminal close must declare why the whole program ends here." };
    }
    return { ok: true, handoff: { next: null, terminalReason } };
  }
  const next = h.next as Record<string, unknown>;
  if (typeof next !== "object" || Array.isArray(next)) return { ok: false, error: HANDOFF_REQUIRED_ERROR };
  if (!startOrder) return { ok: false, error: "handoff.startOrder is required when a successor is named: the start order is what the successor begins from." };
  if (!context) return { ok: false, error: "handoff.context is required when a successor is named: hand over what the successor needs to know." };
  if (typeof next.elementId === "string" && next.elementId.trim()) {
    return { ok: true, handoff: { next: { elementId: next.elementId.trim() }, startOrder, context } };
  }
  const create = next.create as Record<string, unknown> | undefined;
  if (create && typeof create === "object" && !Array.isArray(create)) {
    const title = str(create.title);
    if (!title) return { ok: false, error: "handoff.next.create.title is required to create the successor." };
    const spec: HandoffCreate = { title };
    if (str(create.description)) spec.description = str(create.description);
    if (str(create.priority)) spec.priority = str(create.priority);
    if (str(create.action)) spec.action = str(create.action);
    if (Array.isArray(create.labels)) spec.labels = (create.labels as unknown[]).map(str).filter(Boolean);
    return { ok: true, handoff: { next: { create: spec }, startOrder, context } };
  }
  return { ok: false, error: "handoff.next must be {elementId}, {create: {title, ...}}, or null with a terminalReason." };
}

export interface HandoffBegan {
  handoffId: string | null;
  successorId: string | null;
}

/**
 * Steps (a) and (b): record the handoff, then start the successor.
 * Returns the row id (null when the task_handoffs table is absent in a
 * partial environment — the successor still starts) and the successor id.
 * Throws on failure, with the row marked failed when it exists.
 */
export async function beginHandoff(
  supabase: SupabaseClient,
  actor: BoardActor,
  holder: string,
  fromElement: { id: string; object_id?: string | null; display_id?: string | null; title?: string | null },
  handoff: Handoff,
): Promise<HandoffBegan> {
  let handoffId: string | null = null;
  try {
    const { data } = await supabase
      .from("task_handoffs")
      .insert({
        from_element_id: fromElement.id,
        next_spec: handoff.next as unknown as Record<string, unknown>,
        start_order: handoff.startOrder ?? null,
        context: handoff.context ?? null,
        terminal_reason: handoff.terminalReason ?? null,
        state: "recorded",
        created_by: holder,
      })
      .select("id")
      .single();
    handoffId = (data as { id?: string } | null)?.id ?? null;
  } catch {
    handoffId = null; // partial environment without the table: the chain still runs
  }

  try {
    if (!handoff.next) return { handoffId, successorId: null };

    let successorId: string;
    if ("elementId" in handoff.next) {
      successorId = handoff.next.elementId;
      const { data: found } = await supabase.from("elements").select("id").eq("id", successorId).maybeSingle();
      if (!found) throw new Error(`handoff successor not found: ${successorId}`);
    } else {
      const spec = handoff.next.create;
      if (!fromElement.object_id) throw new Error("cannot create the successor: the closing Element has no Object to create it on");
      const payload: Record<string, unknown> = {
        object_id: fromElement.object_id,
        title: spec.title,
        status: "todo",
      };
      if (spec.description) payload.description = spec.description;
      if (spec.priority) payload.priority = spec.priority;
      if (spec.action) payload.action = spec.action;
      if (spec.labels?.length) payload.labels = spec.labels;
      const { data, error } = await supabase
        .from("elements").insert(payload).select("id, display_id").single();
      if (error) throw error;
      successorId = (data as { id: string }).id;
    }

    // Start the successor: claim it for the same holder, move it to
    // in_progress when it has not started, and post the start order.
    await supabase.rpc("claim_element", { p_element_id: successorId, p_holder: holder, p_branch: null });
    const { data: succ } = await supabase.from("elements").select("status, display_id, title").eq("id", successorId).maybeSingle();
    const s = succ as { status?: string | null; display_id?: string | null; title?: string | null } | null;
    if (s && (s.status === "backlog" || s.status === "todo")) {
      await supabase.from("elements").update({ status: "in_progress", updated_at: new Date().toISOString() }).eq("id", successorId);
    }
    const fromLabel = [fromElement.display_id, fromElement.title].filter(Boolean).join(" ") || fromElement.id;
    await supabase.from("element_comments").insert({
      element_id: successorId,
      content: `**開始命令** — ${fromLabel} からの引き継ぎで開始。\n\n${handoff.startOrder}\n\n**伝達事項**\n${handoff.context}`,
      author_id: actor.userId,
      author_kind: "ai_agent",
      author_name: actor.agent,
    });

    if (handoffId) {
      await supabase.from("task_handoffs")
        .update({ to_element_id: successorId, state: "started", updated_at: new Date().toISOString() })
        .eq("id", handoffId);
    }
    return { handoffId, successorId };
  } catch (e) {
    if (handoffId) {
      await supabase.from("task_handoffs")
        .update({ state: "failed", detail: errorMessage(e), updated_at: new Date().toISOString() })
        .eq("id", handoffId)
        .then(() => undefined, () => undefined);
    }
    throw e;
  }
}

/** Step (c) bookkeeping: the caller's own close landed. */
export async function completeHandoff(supabase: SupabaseClient, handoffId: string | null): Promise<void> {
  if (!handoffId) return;
  await supabase.from("task_handoffs")
    .update({ state: "closed", updated_at: new Date().toISOString() })
    .eq("id", handoffId)
    .then(() => undefined, () => undefined);
}
