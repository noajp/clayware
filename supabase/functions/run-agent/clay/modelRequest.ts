// One model-call seam for every non-chat driver in run-agent
// (run-request-freeze + run-tail-cache + EVO-03).
//
// Builds the request from the run's frozen RunRequestSnapshot, retries once
// with baselineSnapshotOf() ONLY at turn 0 when a 400 names a snapshot feature,
// captures diagnostics & container id, and reports applied context edits.

import type Anthropic from "npm:@anthropic-ai/sdk@0.110.0";
import type { Msg, ModelTurn } from "../../_shared/agentLoop.ts";
import { errorMessage } from "../../_shared/boardTools.ts";
import { extractStreamDiagnostics } from "../../_shared/chatRequest.ts";
import {
  appliedEditsCount,
  baselineSnapshotOf,
  buildRunRequest,
  shouldRetryRunWithBaseline,
  type RunRequestSnapshot,
} from "../../_shared/runRequest.ts";
import { responseUsageMeta } from "./usage.ts";

export interface CallRunModelArgs {
  client: Anthropic;
  model: string;
  snapshot: RunRequestSnapshot;
  // deno-lint-ignore no-explicit-any
  toolParams: any[];
  messages: Msg[];
  signal: AbortSignal;
  external?: boolean;
  containerId?: string;
  lastMessageId?: string | null;
  includeDiagnostics?: boolean;
  /** Called if turn-0 400 fell back to the baseline snapshot so the driver
   *  persists the accepted snapshot and logs a status step. */
  onBaselineFallback?: (next: RunRequestSnapshot, reason: string) => Promise<void> | void;
  /** Called if an expired container id was cleared for a retry. */
  onContainerReset?: () => void;
  /** Called when context_management.applied_edits cleared older tool results. */
  onAppliedEdits?: (cleared: number) => Promise<void> | void;
  /** Called with the response's container id and message id when present. */
  onResponseIds?: (ids: { messageId?: string | null; containerId?: string | null }) => void;
}

/** Calls Anthropic's Messages API (beta for first-party, plain for external)
 *  through the single frozen-request builder. */
export async function callRunModel(args: CallRunModelArgs): Promise<{
  turn: ModelTurn;
  // deno-lint-ignore no-explicit-any
  raw: any;
  snapshot: RunRequestSnapshot;
}> {
  let activeSnapshot = args.snapshot;
  let activeContainer = args.containerId;
  const hasAssistantTurn = args.messages.some((m) => m.role === "assistant");

  const invoke = async (snap: RunRequestSnapshot, container?: string) => {
    const { body } = buildRunRequest(snap, {
      model: args.model,
      toolParams: args.toolParams,
      messages: args.messages,
      containerId: container,
      lastMessageId: args.lastMessageId,
      external: args.external,
      includeDiagnostics: args.includeDiagnostics,
    });
    if (args.external) {
      // deno-lint-ignore no-explicit-any
      return await args.client.messages.create(body as any, { signal: args.signal });
    }
    // deno-lint-ignore no-explicit-any
    return await args.client.beta.messages.create(body as any, { signal: args.signal });
  };

  // deno-lint-ignore no-explicit-any
  let res: any;
  try {
    res = await invoke(activeSnapshot, activeContainer);
  } catch (e) {
    const rawErr = errorMessage(e);
    if (!args.external && activeContainer && /\bcontainer\b/i.test(rawErr)) {
      activeContainer = undefined;
      args.onContainerReset?.();
      res = await invoke(activeSnapshot, undefined);
    } else if (!args.external && shouldRetryRunWithBaseline(rawErr, hasAssistantTurn, activeSnapshot)) {
      activeSnapshot = baselineSnapshotOf(activeSnapshot);
      await args.onBaselineFallback?.(activeSnapshot, rawErr.slice(0, 500));
      res = await invoke(activeSnapshot, activeContainer);
    } else {
      throw e;
    }
  }

  const edits = appliedEditsCount(res);
  if (edits > 0) await args.onAppliedEdits?.(edits);
  const diag = extractStreamDiagnostics(res);
  const meta = responseUsageMeta(res, { model: args.model, ...diag });
  const respContainer = typeof res?.container?.id === "string" ? res.container.id : null;
  args.onResponseIds?.({ messageId: meta.messageId ?? null, containerId: respContainer });

  return {
    turn: {
      content: res.content,
      stop_reason: res.stop_reason,
      usage: res.usage,
      meta,
    },
    raw: res,
    snapshot: activeSnapshot,
  };
}
