// Which tool definitions a run loads up front. The board, the definition's
// round, and the person's own runner are always there; a connection's tools
// are many (a GitHub server alone brings dozens) and most runs use a few.
// Past a handful they are deferred: the model sees only their names through
// the tool search tool and loads a definition when it searches for it.
// Deferred definitions stay out of the cached prefix, so a search appends
// and never invalidates the cache. Pure: index.ts and the tests share it.

import type { ToolDef } from "./boardTools.ts";
import { schemaHint, schemaViolationMessage, validateArgs, withoutRetiredArgs, type ArgCheck } from "./validateArgs.ts";

/** A tool as a run freezes it: whether it was deferred is part of the prefix. */
export type RunToolDef = ToolDef & {
  defer?: boolean;
  eagerInputStreaming?: boolean;
  /** Allowed programmatic callers (tools-11, read-only tools only). */
  allowedCallers?: readonly string[];
};

/** Connection tools beyond this many are deferred (the search step costs a
 *  turn, which pays only once there are more than a model needs at a glance). */
export const DEFER_AFTER = 10;

export const TOOL_SEARCH = { type: "tool_search_tool_bm25_20251119", name: "tool_search_tool_bm25" } as const;

/** Pure. The tools with deferral decided: the always-loaded ones untouched,
 *  the rest deferred together when there are more than `limit` of them. */
export function withDeferral(always: ToolDef[], deferrable: ToolDef[], limit = DEFER_AFTER): RunToolDef[] {
  const defer = deferrable.length > limit && always.length > 0;
  return [...always, ...deferrable.map((t) => (defer ? { ...t, defer: true } : t))];
}

/**
 * Pure. The loop's argument gate (LoopDeps.argumentsProblem) over the
 * definitions a request sends: a call naming a tool here is held to that
 * tool's input_schema, and a violation is answered with the definition
 * itself. `checkOf` names the tools held only to their required and
 * declared argument names (a remote MCP server's own schema). A call
 * naming no tool here passes: its executor answers it.
 */
export function toolArgsGate(
  defs: readonly { name: string; input_schema: unknown; examples?: readonly Record<string, unknown>[] }[],
  checkOf: (name: string) => ArgCheck = () => "full",
): (call: { name: string; input: Record<string, unknown> }) => string | null {
  const byName = new Map(defs.map((d) => [d.name, d]));
  return (call) => {
    const def = byName.get(call.name);
    if (!def) return null;
    const problems = validateArgs(def.input_schema, withoutRetiredArgs(call.name, call.input ?? {}), checkOf(call.name));
    return problems.length ? schemaViolationMessage(call.name, problems, schemaHint(call.name, def.input_schema, def.examples)) : null;
  };
}

/** Pure. True when the run needs the tool search tool. */
export function needsToolSearch(tools: RunToolDef[]): boolean {
  return tools.some((t) => t.defer);
}

/**
 * Pure. The `tools` entries the request sends: loaded tools first with the
 * cache mark on the last of them (a deferred tool may not carry one), then
 * the deferred ones. Another provider gets no deferral and no search.
 * When `opts.streaming` is true (tools-14), client tools emit
 * `eager_input_streaming: true` (never applied to server tools or external providers).
 */
export function toolParamsFor(
  tools: RunToolDef[],
  cache: Record<string, unknown>,
  external: boolean,
  opts?: { streaming?: boolean },
): Record<string, unknown>[] {
  const streaming = opts?.streaming === true;
  const plain = (t: RunToolDef) => ({
    name: t.name,
    description: t.description,
    input_schema: t.input_schema,
    ...(!external && (streaming || t.eagerInputStreaming) ? { eager_input_streaming: true } : {}),
    ...(!external && t.allowedCallers?.length ? { allowed_callers: [...t.allowedCallers] } : {}),
  });
  if (external) return tools.map((t, i) => ({ ...plain(t), ...(i === tools.length - 1 ? cache : {}) }));
  const loaded = tools.filter((t) => !t.defer);
  const deferred = tools.filter((t) => t.defer);
  return [
    ...loaded.map((t, i) => ({ ...plain(t), ...(i === loaded.length - 1 ? cache : {}) })),
    ...deferred.map((t) => ({ ...plain(t), defer_loading: true })),
  ];
}
