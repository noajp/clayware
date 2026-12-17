// Capture: a finished piece of work is distilled into episodes. The
// drivers call in here at their natural seams — an Element run's
// sealed finish, a conversation turn's landing — with everything the
// distillation may see and a recordUsage to charge it to the run.
// Everything in here is best-effort by construction: capture never
// throws, never blocks the finish it rides on, and logs every attempt
// (including skip reason, candidate count, written count, stop_reason)
// onto run_events so 0-episode turns are mechanically observable.

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import type Anthropic from "npm:@anthropic-ai/sdk@0.110.0";
import type { ModelUsage, UsageMeta } from "../_shared/aiPricing.ts";
import { DISTILL_SCHEMA, DISTILL_SYSTEM, distillPrompt, readDistilledCandidates, type DistillMaterial } from "../_shared/memoryDistill.ts";
import { captureEnabled, writeDistilledEpisodes } from "../_shared/memoryDb.ts";
import type { MemoryScope } from "../_shared/memoryStore.ts";
import { recordRunEvent } from "../_shared/runEvents.ts";

/** Default fast model for episode distillation (memory-capture-repair). */
export const DISTILL_MODEL = "claude-haiku-5-5" as const;

/** Pure. Whose memory a run's work becomes: its Space's when it has
 *  one, its person's when it does not. A conversation's scope follows
 *  its boundary the same way — a personal Copilot chat never writes
 *  into a Space it was not held in. */
export function captureScopeOf(spaceId: string | null | undefined): MemoryScope {
  return spaceId ? "space" : "personal";
}

/** Pure. Whether a landed conversation turn is worth distilling: the
 *  threshold is substantive tool work — the turn changed or read the
 *  record, not just talked. Chatter leaves no episode. */
export const LANDING_TOOL_THRESHOLD = 2;
export function landingWorthDistilling(toolCallsThisTurn: number): boolean {
  return toolCallsThisTurn >= LANDING_TOOL_THRESHOLD;
}

export interface StepSummaryRow {
  type: string;
  title: string;
}

const TOOL_STEP_TYPES = new Set(["action", "write", "error"]);

/** Pure. Extracts the steps belonging to the current conversation turn
 *  (strictly after the last `message` step, or all steps if none). */
export function turnStepsSinceLastMessage<T extends StepSummaryRow>(steps: readonly T[]): T[] {
  let lastMessageIdx = -1;
  for (let i = steps.length - 1; i >= 0; i--) {
    if (steps[i].type === "message") {
      lastMessageIdx = i;
      break;
    }
  }
  return lastMessageIdx >= 0 ? steps.slice(lastMessageIdx + 1) : [...steps];
}

/** Pure. Counts substantive tool steps (action / write / error, including
 *  server tools such as web_search and code_execution) in the current turn. */
export function turnToolCount(steps: readonly StepSummaryRow[]): number {
  return turnStepsSinceLastMessage(steps).filter((s) => TOOL_STEP_TYPES.has(s.type)).length;
}

/** Loads the latest `limit` steps of a run in chronological order (type + title only). */
export async function loadTurnSteps(admin: SupabaseClient, runId: string, limit = 60): Promise<StepSummaryRow[]> {
  const { data } = await admin.from("agent_run_steps")
    .select("type, title").eq("run_id", runId).order("idx", { ascending: false }).limit(limit);
  return ((data ?? []) as StepSummaryRow[]).reverse();
}

/** Step titles of a run, in order — the only part of the steps a
 *  distillation may ever see. */
export async function loadStepTitles(admin: SupabaseClient, runId: string, limit = 60): Promise<string[]> {
  const steps = await loadTurnSteps(admin, runId, limit);
  return turnStepsSinceLastMessage(steps).map((s) => s.title);
}

export interface DistillCall {
  client: Anthropic;
  model?: string;
  recordUsage: (u: ModelUsage, meta?: UsageMeta) => Promise<void>;
  signal?: AbortSignal;
}

export interface DistillResult {
  candidates: ReturnType<typeof readDistilledCandidates>;
  stopReason: string | null;
}

/**
 * One distillation: Haiku 5.5 with thinking disabled reads the digest at low
 * effort and answers in the schema; the candidates come back validated
 * (capped, scrubbed, cleared of instruction shapes) by memoryDistill.
 */
export async function distillOnce(call: DistillCall, material: DistillMaterial): Promise<DistillResult> {
  const model = call.model || DISTILL_MODEL;
  // deno-lint-ignore no-explicit-any
  const res: any = await call.client.messages.create({
    model,
    max_tokens: 4000,
    thinking: { type: "disabled" },
    system: DISTILL_SYSTEM,
    messages: [{ role: "user", content: distillPrompt(material) }],
    output_config: { effort: "low", format: { type: "json_schema", schema: DISTILL_SCHEMA } },
  // deno-lint-ignore no-explicit-any
  } as any, call.signal ? { signal: call.signal } : undefined);
  const stopReason = typeof res.stop_reason === "string" ? res.stop_reason : null;
  await call.recordUsage((res.usage ?? {}) as ModelUsage, { model, stopReason });
  const text = ((res.content ?? []) as { type: string; text?: string }[])
    .find((b) => b.type === "text")?.text ?? "";
  return { candidates: readDistilledCandidates(text), stopReason };
}

export type CaptureSkipReason = "threshold" | "no_call" | "budget" | "toggle";

export interface CaptureArgs {
  admin: SupabaseClient;
  userId: string;
  scope: MemoryScope;
  spaceId: string | null;
  /** The AI that learned it by itself, when the talk ran as one:
   *  what an AI learns on its own is that AI's and its person's,
   *  never the shared memory and never another AI's. */
  aiDefinitionId?: string | null;
  material: DistillMaterial;
  call: DistillCall | null; // null: no Anthropic-shaped call available
  budgetOk: boolean;
  /** Optional pre-checked threshold flag (when false, logs skipped='threshold'). */
  thresholdOk?: boolean;
  sourceRunId: string | null;
  sourceSessionId: string | null;
  links: { elementId?: string | null; strategyId?: string | null };
  /** The driver's step writer, so the keeping is on the run's record. */
  noteKept?: (titles: string[]) => Promise<void>;
}

async function logDistillAttempt(
  args: Pick<CaptureArgs, "admin" | "sourceRunId" | "spaceId">,
  payload: { skipped?: CaptureSkipReason; candidates: number; written: number; stop_reason: string | null },
): Promise<void> {
  if (!args.sourceRunId) return;
  await recordRunEvent(args.admin, {
    runId: args.sourceRunId,
    spaceId: args.spaceId,
    kind: "usage",
    payload: { purpose: "memory_distill", ...payload },
  }).catch(() => {});
}

/**
 * The one capture path every driver shares: threshold, model, budget and toggle
 * gates, then distill and write episodes through the store's dedupe. Logs every
 * attempt to run_events with purpose='memory_distill'. Never throws.
 */
export async function captureMemories(args: CaptureArgs): Promise<number> {
  try {
    if (args.thresholdOk === false) {
      await logDistillAttempt(args, { skipped: "threshold", candidates: 0, written: 0, stop_reason: null });
      return 0;
    }
    if (!args.call) {
      await logDistillAttempt(args, { skipped: "no_call", candidates: 0, written: 0, stop_reason: null });
      return 0;
    }
    if (!args.budgetOk) {
      await logDistillAttempt(args, { skipped: "budget", candidates: 0, written: 0, stop_reason: null });
      return 0;
    }
    if (!(await captureEnabled(args.admin, args.scope, args.spaceId, args.userId))) {
      await logDistillAttempt(args, { skipped: "toggle", candidates: 0, written: 0, stop_reason: null });
      return 0;
    }
    const { candidates, stopReason } = await distillOnce(args.call, args.material);
    if (!candidates.length) {
      await logDistillAttempt(args, { candidates: 0, written: 0, stop_reason: stopReason });
      return 0;
    }
    const written = await writeDistilledEpisodes(args.admin, {
      scope: args.scope, spaceId: args.spaceId, userId: args.userId,
      aiDefinitionId: args.aiDefinitionId ?? null, candidates,
      sourceRunId: args.sourceRunId, sourceSessionId: args.sourceSessionId, links: args.links,
    });
    await logDistillAttempt(args, { candidates: candidates.length, written, stop_reason: stopReason });
    if (written > 0 && args.noteKept) {
      await args.noteKept(candidates.slice(0, written).map((c) => c.title)).catch(() => {});
    }
    return written;
  } catch (e) {
    console.error("clay: memory capture failed", e instanceof Error ? e.message : e);
    return 0;
  }
}
