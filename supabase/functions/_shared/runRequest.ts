// Unified request builder and prefix freeze for all non-chat run-agent drivers
// (run-request-freeze + run-tail-cache).
//
// Builds { body, betas } from a frozen RunRequestSnapshot stored on
// transcript.request so system, serverTools, betas, output_config, and
// context_management stay identical across slices.

import type { Msg } from "./agentLoop.ts";
import { stripToolCacheBreakpoints, THINKING_BINDING_BETA, withReadPoint } from "./chatRequest.ts";
import { explainRunError } from "./runErrorExplain.ts";
import { TOOL_SEARCH } from "./toolLoading.ts";

export interface RunRequestSnapshot {
  v: 1;
  system: string;
  // deno-lint-ignore no-explicit-any
  serverTools: any[];
  betas: string[];
  output_config?: { effort?: string };
  // deno-lint-ignore no-explicit-any
  context_management?: any;
  cacheTopLevel?: boolean;
  maxTokens?: number;
}

/** Pure. Model-aware clear_tool_uses_20250919 context management edit (run-tail-cache):
 *  - Haiku 5.5 triggers at 90K (stays under its 100K long-context price cliff)
 *  - Sonnet / Opus trigger at 300K with clear_at_least 50K to preserve prompt cache
 *  - Always excludes web_search, web_fetch, tool_search, recall_memory, and readHarness */
export function buildClearToolUsesConfig(model: string) {
  const isHaiku = /haiku/i.test(model);
  return {
    edits: [{
      type: "clear_tool_uses_20250919",
      trigger: { type: "input_tokens", value: isHaiku ? 90_000 : 300_000 },
      keep: { type: "tool_uses", value: 6 },
      clear_at_least: { type: "input_tokens", value: isHaiku ? 20_000 : 50_000 },
      exclude_tools: ["web_search", "web_fetch", TOOL_SEARCH.name, "recall_memory", "readHarness"],
    }],
  };
}

/** Parses CLAY_RUN_FEATURES kill-switch env var (comma-separated flags). */
export function parseRunFeatureKillSwitch(envVal: string | undefined | null): Set<string> {
  if (!envVal) return new Set();
  return new Set(envVal.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean));
}

/** Pure. Creates a frozen RunRequestSnapshot for slice 0 of a run. */
export function createRunRequestSnapshot(args: {
  model: string;
  systemText: string;
  // deno-lint-ignore no-explicit-any
  serverTools?: any[];
  effort?: "low" | "medium" | "high" | "max";
  enableContextEditing?: boolean;
  maxTokens?: number;
  external?: boolean;
  envFeatures?: string | null;
}): RunRequestSnapshot {
  const kill = parseRunFeatureKillSwitch(args.envFeatures);
  const baselineOnly = kill.has("baseline");
  const betas: string[] = [];
  if (!args.external && args.enableContextEditing) {
    betas.push("context-management-2025-06-27");
  }
  return {
    v: 1,
    system: args.systemText,
    serverTools: args.serverTools ?? [],
    betas,
    ...(!args.external && args.effort ? { output_config: { effort: args.effort } } : {}),
    ...(!args.external && args.enableContextEditing
      ? { context_management: buildClearToolUsesConfig(args.model) }
      : {}),
    cacheTopLevel: !args.external && !baselineOnly && !kill.has("no_tail_cache"),
    maxTokens: args.maxTokens ?? 16000,
  };
}

/** Pure. Builds the conservative baseline snapshot matching legacy driver behavior
 *  (no top-level cache_control, no extra betas beyond context-management). */
export function baselineSnapshotOf(snapshot: RunRequestSnapshot): RunRequestSnapshot {
  const safeBetas = snapshot.betas.filter((b) => b === "context-management-2025-06-27");
  return {
    v: 1,
    system: snapshot.system,
    serverTools: snapshot.serverTools,
    betas: safeBetas,
    ...(snapshot.output_config ? { output_config: snapshot.output_config } : {}),
    ...(snapshot.context_management ? { context_management: snapshot.context_management } : {}),
    cacheTopLevel: false,
    maxTokens: snapshot.maxTokens ?? 16000,
  };
}

function lastAssistantBlockCount(messages: Msg[]): number {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role === "assistant") {
      return Array.isArray(m.content) ? m.content.length : 1;
    }
  }
  return 0;
}

/** Pure. Assembles the Messages API request body and betas from a frozen snapshot. */
export function buildRunRequest(
  snapshot: RunRequestSnapshot,
  args: {
    model: string;
    // deno-lint-ignore no-explicit-any
    toolParams: any[];
    messages: Msg[];
    containerId?: string;
    lastMessageId?: string | null;
    external?: boolean;
    includeDiagnostics?: boolean;
  },
): {
  // deno-lint-ignore no-explicit-any
  body: Record<string, any>;
  betas: string[];
} {
  const external = !!args.external;
  const cacheTop = !!snapshot.cacheTopLevel && !external;
  const tools = cacheTop
    ? [...snapshot.serverTools, ...stripToolCacheBreakpoints(args.toolParams)]
    : [...snapshot.serverTools, ...args.toolParams];

  // When a server-tool turn produces >20 content blocks, automatic lookback can
  // miss the previous cache entry; add an explicit read point (total <= 4).
  const needsExplicitReadPoint = cacheTop && lastAssistantBlockCount(args.messages) > 20;
  const wireMessages = needsExplicitReadPoint ? withReadPoint(args.messages) : args.messages;

  const betas = [...snapshot.betas];
  if (!external && args.includeDiagnostics && !betas.includes(THINKING_BINDING_BETA)) {
    betas.push(THINKING_BINDING_BETA);
  }

  // deno-lint-ignore no-explicit-any
  const body: Record<string, any> = {
    model: args.model,
    max_tokens: snapshot.maxTokens ?? 16000,
    system: external
      ? snapshot.system
      : [{ type: "text", text: snapshot.system, cache_control: { type: "ephemeral" } }],
    tools,
    messages: wireMessages,
  };

  if (!external) {
    if (cacheTop) body.cache_control = { type: "ephemeral" };
    if (snapshot.output_config) body.output_config = snapshot.output_config;
    if (snapshot.context_management) body.context_management = snapshot.context_management;
    if (betas.length > 0) body.betas = betas;
    if (args.includeDiagnostics) {
      body.diagnostics = { previous_message_id: args.lastMessageId ?? null };
    }
    if (args.containerId) body.container = args.containerId;
  }

  return { body, betas };
}

/** Pure. Whether a turn-0 400 error should retry once with baselineSnapshotOf().
 *  Strictly limited to turn 0 (no assistant turn yet) and errors naming a snapshot
 *  feature/beta — never retries on balance, key, rate limit, or thinking signature. */
export function shouldRetryRunWithBaseline(
  errorText: string,
  hasAssistantTurn: boolean,
  snapshot: RunRequestSnapshot,
): boolean {
  if (hasAssistantTurn) return false;
  const explained = explainRunError(errorText);
  if (explained.cause !== "unknown") return false;
  if (/bound to a different conversation|thinking.*signature|prefix_binding_mismatch/i.test(errorText)) {
    return false;
  }
  const t = errorText || "";
  const looks400 = /\b400\b|invalid_request_error|Extra inputs are not permitted|Unexpected value\(s\)/i.test(t);
  if (!looks400) return false;
  if (snapshot.cacheTopLevel && /\bcache_control\b/i.test(t)) return true;
  if (/\bdiagnostics\b|previous_message_id|anthropic-beta|clear_at_least|context_management|output_config/i.test(t)) {
    return true;
  }
  return snapshot.betas.some((b) => t.includes(b));
}

/** Pure. Counts applied context_management edits returned by the API. */
// deno-lint-ignore no-explicit-any
export function appliedEditsCount(res: any): number {
  const edits = res?.context_management?.applied_edits;
  if (!Array.isArray(edits) || edits.length === 0) return 0;
  let total = 0;
  for (const e of edits) {
    if (typeof e?.cleared_tool_uses === "number") total += e.cleared_tool_uses;
    else total += 1;
  }
  return total;
}
