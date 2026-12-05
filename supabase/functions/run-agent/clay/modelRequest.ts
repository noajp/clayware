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
  freezeResolvedSkillVersions,
  shouldRetryRunWithBaseline,
  type RunRequestSnapshot,
} from "../../_shared/runRequest.ts";
import { isToolParameterJsonError } from "../../_shared/runErrorExplain.ts";
import { draftDue, partialStringField } from "../draft.ts";
import { responseUsageMeta } from "./usage.ts";

/** Appended (for the retry call only, never persisted) when the provider
 *  refused the model's tool call as unparseable JSON: the same work,
 *  retried at once with short arguments instead of pausing the run. */
export const TOOL_JSON_RETRY_NUDGE =
  "（システムからの差し戻し）直前の道具呼び出しは、引数が JSON として解釈できず実行されなかった。同じ作業を、引数を短くしてやり直すこと。完了報告（reportOutcome / finish）の summary と message には長い文章を入れない — 詳細は先にファイルや成果物に書き、引数には要約と参照だけを渡すこと。";

export interface RunStreamDraftHook {
  /** Called periodically with partial text while `save_artifact` or `finish` input streams. */
  onUpdate: (toolName: string, partialText: string) => Promise<void> | void;
  /** Called once when the stream ends, aborts, or errors, so any temporary draft step can be cleaned up. */
  onClose: () => Promise<void> | void;
}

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
  /** Optional streaming draft hook (run-stream-draft): when set on first-party calls,
   *  streams tool input_json_delta for save_artifact/finish and emits throttled updates. */
  streamDraft?: RunStreamDraftHook;
  /** Called if turn-0 400 fell back to the baseline snapshot so the driver
   *  persists the accepted snapshot and logs a status step. */
  onBaselineFallback?: (next: RunRequestSnapshot, reason: string) => Promise<void> | void;
  /** Called if an expired container id was cleared for a retry. */
  onContainerReset?: () => void;
  /** Called when the provider refused the model's tool call as
   *  unparseable JSON and the call is retried once with a
   *  shorten-your-arguments nudge appended. */
  onToolJsonRetry?: (reason: string) => Promise<void> | void;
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

  const invoke = async (snap: RunRequestSnapshot, container?: string, msgs: Msg[] = args.messages) => {
    const { body } = buildRunRequest(snap, {
      model: args.model,
      toolParams: args.toolParams,
      messages: msgs,
      containerId: container,
      lastMessageId: args.lastMessageId,
      external: args.external,
      includeDiagnostics: args.includeDiagnostics,
    });
    if (args.external) {
      // deno-lint-ignore no-explicit-any
      return await args.client.messages.create(body as any, { signal: args.signal });
    }
    if (args.streamDraft) {
      // deno-lint-ignore no-explicit-any
      const stream = args.client.beta.messages.stream(body as any, { signal: args.signal });
      const activeToolByIndex = new Map<number, { name: string; field: string; json: string }>();
      let flushedAt = 0;
      let flushedLength = 0;
      try {
        for await (const ev of stream) {
          // deno-lint-ignore no-explicit-any
          const e = ev as any;
          if (e.type === "content_block_start" && e.content_block?.type === "tool_use") {
            const toolName = String(e.content_block.name ?? "");
            const field = toolName === "save_artifact" ? "content" : toolName === "finish" ? "message" : null;
            if (field) activeToolByIndex.set(e.index, { name: toolName, field, json: "" });
          } else if (e.type === "content_block_delta" && e.delta?.type === "input_json_delta") {
            const entry = activeToolByIndex.get(e.index);
            if (entry && typeof e.delta.partial_json === "string") {
              entry.json += e.delta.partial_json;
              const extracted = partialStringField(entry.json, entry.field);
              if (extracted) {
                const now = Date.now();
                if (draftDue(flushedAt, flushedLength, now, extracted.length)) {
                  await args.streamDraft.onUpdate(entry.name, extracted);
                  flushedAt = now;
                  flushedLength = extracted.length;
                }
              }
            }
          }
        }
        return await stream.finalMessage();
      } finally {
        await args.streamDraft.onClose();
      }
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
    if (!args.external && isToolParameterJsonError(rawErr)) {
      // The model's own tool call did not parse (long free-text
      // arguments are the usual cause). Pausing here strands finished
      // work — the B3 proof run completed its research and died on the
      // completion report's JSON — so retry the same turn once with a
      // shorten-your-arguments nudge appended for this call only.
      await args.onToolJsonRetry?.(rawErr.slice(0, 500));
      res = await invoke(activeSnapshot, activeContainer, [
        ...args.messages,
        { role: "user", content: TOOL_JSON_RETRY_NUDGE },
      ]);
    } else if (!args.external && activeContainer && /\bcontainer\b/i.test(rawErr)) {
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

  // run-skills: pin resolved skill versions from response container so subsequent turns keep exact versions.
  activeSnapshot = freezeResolvedSkillVersions(activeSnapshot, res?.container);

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
