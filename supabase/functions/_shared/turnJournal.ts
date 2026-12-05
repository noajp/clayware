// Turn journal & idempotent dangling-turn reconciliation (EVO-07):
//
// When a turn contains write/delete calls, the driver persists the assistant's
// tool_use message BEFORE running tools (`beforeTools`). If the process dies
// mid-turn and is later revived, the transcript ends on an assistant message
// with tool_use blocks and no `pending` / `question` / `children` pause state.
//
// Reconciliation consults:
// - `integration_call_log` for connector calls (strongest ledger)
// - `run_events` (`tool_call` / `tool_result` keyed by `payload.call_id`) for
//   catalog writes
// and produces a single append-only `user` message pairing every tool_use 1:1.

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { orderResults, toolCalls, type Msg, type ToolCall, type ToolResult } from "./agentLoop.ts";

export interface LandedCallStatus {
  /** Whether execution started (a tool_call or integration_call_log row exists). */
  called: boolean;
  /** Settled outcome when known: 'ok' | 'error' | null (started but unknown). */
  result: "ok" | "error" | null;
  /** Which ledger produced this fact. */
  source?: "integration_call_log" | "run_events";
}

export interface DanglingTurnCheck {
  dangling: boolean;
  calls: ToolCall[];
}

/**
 * Pure. True when the transcript ends with an assistant message containing
 * `tool_use` blocks AND the run is not resting on an approval, question, or
 * awaited child runs.
 */
export function isDanglingToolTurn(
  messages: readonly Msg[],
  hasPauseState: boolean,
): DanglingTurnCheck {
  if (hasPauseState || messages.length === 0) return { dangling: false, calls: [] };
  const last = messages[messages.length - 1];
  if (last.role !== "assistant" || !Array.isArray(last.content)) {
    return { dangling: false, calls: [] };
  }
  const calls = toolCalls(last.content);
  return calls.length > 0 ? { dangling: true, calls } : { dangling: false, calls: [] };
}

/**
 * Pure. True iff at least one call in the batch is a write/delete — `beforeTools`
 * persists the transcript only on mutating turns so read-only turns pay zero
 * extra transcript-write cost.
 */
export function hasMutatingCalls(
  calls: readonly ToolCall[],
  isWriteCall: (call: ToolCall) => boolean,
): boolean {
  return calls.some((c) => isWriteCall(c));
}

export interface ReconcilePlan {
  /** Calls safe to execute now (reads, or writes with no prior start / confirmed error). */
  toExecute: ToolCall[];
  /** Synthetic tool_results for writes that already succeeded or whose outcome is unknown. */
  syntheticResults: ToolResult[];
}

export const ALREADY_RAN_NOTE =
  "前の区切りで実行済みです。結果の本文は残っていないため、必要なら最新の状態を読み直してください。";

export const UNKNOWN_OUTCOME_NOTE =
  "前の区切りで実行が開始されましたが、完了したか確かめられません。状態を読んでから、必要なら呼び直してください。";

/**
 * Pure. Decides per dangling call whether to execute it or synthesize an
 * idempotent tool_result so a crashed turn never double-writes.
 *
 * 4 cases:
 *  1. Read call -> always safe to re-execute (`toExecute`).
 *  2. Write/delete with `result === 'ok'` -> already landed; return non-error
 *     synthetic result (`ALREADY_RAN_NOTE`).
 *  3. Write/delete with `called === true && result === null` -> started but
 *     unknown; return `is_error: true` synthetic result (`UNKNOWN_OUTCOME_NOTE`).
 *  4. Write/delete with no record (or `result === 'error'`) -> safe to execute.
 */
export function reconcileDanglingTurn(
  calls: readonly ToolCall[],
  landed: ReadonlyMap<string, LandedCallStatus>,
  isWriteCall: (call: ToolCall) => boolean,
): ReconcilePlan {
  const toExecute: ToolCall[] = [];
  const syntheticResults: ToolResult[] = [];

  for (const call of calls) {
    if (!isWriteCall(call)) {
      toExecute.push(call);
      continue;
    }
    const status = landed.get(call.id);
    if (!status || (!status.called && status.result === null) || status.result === "error") {
      toExecute.push(call);
    } else if (status.result === "ok") {
      syntheticResults.push({
        type: "tool_result",
        tool_use_id: call.id,
        content: ALREADY_RAN_NOTE,
      });
    } else {
      syntheticResults.push({
        type: "tool_result",
        tool_use_id: call.id,
        content: UNKNOWN_OUTCOME_NOTE,
        is_error: true,
      });
    }
  }

  return { toExecute, syntheticResults };
}

/**
 * Pure. Combines executed and synthetic results in exact `calls` order into a
 * single append-only `user` message (matching `appendDecisionResults` discipline).
 */
export function buildReconciledUserMessage(
  calls: ToolCall[],
  executedResults: readonly ToolResult[],
  syntheticResults: readonly ToolResult[],
): Msg {
  return {
    role: "user",
    content: orderResults(calls, [...syntheticResults, ...executedResults]),
  };
}

/**
 * Loads prior call outcomes for a run from `integration_call_log` (connector
 * calls) and `run_events` (`tool_call` / `tool_result` by `payload.call_id`).
 */
export async function loadLandedToolOutcomes(
  admin: SupabaseClient,
  runId: string,
  calls: readonly ToolCall[],
): Promise<Map<string, LandedCallStatus>> {
  const map = new Map<string, LandedCallStatus>();
  const callIds = new Set(calls.map((c) => c.id));
  if (!callIds.size) return map;

  const [{ data: events }, { data: intLogs }] = await Promise.all([
    admin.from("run_events")
      .select("kind, outcome, payload")
      .eq("run_id", runId)
      .in("kind", ["tool_call", "tool_result"])
      .order("seq", { ascending: true })
      .limit(500),
    admin.from("integration_call_log")
      .select("tool_name, ok, call_id")
      .eq("run_id", runId)
      .limit(200)
      .then((r) => r, () => ({ data: [] })),
  ]);

  // 1. run_events keyed by payload.call_id
  for (const row of (events ?? []) as { kind: string; outcome?: string | null; payload?: { call_id?: unknown } | null }[]) {
    const cid = typeof row.payload?.call_id === "string" ? row.payload.call_id : null;
    if (!cid || !callIds.has(cid)) continue;
    const prev = map.get(cid) ?? { called: false, result: null, source: "run_events" as const };
    if (row.kind === "tool_call") {
      prev.called = true;
    } else if (row.kind === "tool_result") {
      prev.called = true;
      prev.result = row.outcome === "ok" ? "ok" : "error";
    }
    map.set(cid, prev);
  }

  // 2. integration_call_log overrides for connector calls when call_id matches
  for (const row of (intLogs ?? []) as { call_id?: string | null; ok?: boolean | null }[]) {
    const cid = typeof row.call_id === "string" ? row.call_id : null;
    if (!cid || !callIds.has(cid)) continue;
    map.set(cid, {
      called: true,
      result: row.ok === true ? "ok" : row.ok === false ? "error" : null,
      source: "integration_call_log",
    });
  }

  return map;
}
