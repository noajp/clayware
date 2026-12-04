// Prefix stability & append-only transcript checker (EVO-03).
//
// Implements Anthropic's preserved-thinking prefix-binding comparison rules
// and prompt-cache prefix rules as pure functions so CI tests can catch any
// silent history rewrite or prefix drift before deployment.

import type { Block, Msg } from "./agentLoop.ts";

export type BindingBreakPattern =
  | "system_rerendered"
  | "tool_set_changed"
  | "tool_schema_changed"
  | "first_message_rewritten"
  | "tool_results_rewritten"
  | "tool_use_rewritten"
  | "reserialized"
  | "blocks_removed";

export interface BindingBreak {
  pattern: BindingBreakPattern;
  path: string;
  detail?: string;
}

export interface RequestSnapshotLike {
  system?: unknown;
  // deno-lint-ignore no-explicit-any
  tools?: any[];
  messages?: Msg[];
  context_management?: unknown;
}

/** Canonicalizes a JSON-like value ignoring object key ordering and cache_control keys. */
function canonical(v: unknown, stripCache = true): unknown {
  if (v === null || typeof v !== "object") return v;
  if (Array.isArray(v)) return v.map((x) => canonical(x, stripCache));
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(v as Record<string, unknown>).sort()) {
    if (stripCache && k === "cache_control") continue;
    const val = (v as Record<string, unknown>)[k];
    if (val === undefined) continue;
    out[k] = canonical(val, stripCache);
  }
  return out;
}

function normalizeSystemText(system: unknown): string {
  if (typeof system === "string") return system.trim();
  if (!Array.isArray(system)) return "";
  return system
    .map((b) => (b && typeof b === "object" && typeof (b as { text?: unknown }).text === "string"
      ? (b as { text: string }).text.trim()
      : ""))
    .filter(Boolean)
    .join("\n\n");
}

function normalizeMessageBlocks(msg: Msg): Block[] {
  if (typeof msg.content === "string") {
    const trimmed = msg.content.trim();
    return trimmed ? [canonical({ type: "text", text: trimmed }, true) as Block] : [];
  }
  if (!Array.isArray(msg.content)) return [];
  const out: Block[] = [];
  for (const b of msg.content) {
    if (!b || typeof b !== "object") continue;
    // Thinking blocks themselves are excluded from prefix comparison (checked via thinkingChainIntact).
    if (b.type === "thinking" || b.type === "redacted_thinking") continue;
    const copy = canonical(b, true) as Block;
    if (copy.type === "text" && typeof copy.text === "string") {
      copy.text = copy.text.trim();
    }
    out.push(copy);
  }
  return out;
}

/** Collects names of tools referenced in tool_use or tool_search results so
 *  deferred tools become part of the compared set once discovered/referenced. */
function referencedToolNames(messages: Msg[]): Set<string> {
  const names = new Set<string>();
  const scan = (v: unknown) => {
    if (!v || typeof v !== "object") return;
    if (Array.isArray(v)) { for (const x of v) scan(x); return; }
    const o = v as Record<string, unknown>;
    if (o.type === "tool_use" && typeof o.name === "string") names.add(o.name);
    if (o.type === "tool_reference" && typeof o.tool_name === "string") names.add(o.tool_name);
    if (o.type === "tool_search_tool_result" && o.content) scan(o.content);
    if (o.type === "tool_search_tool_search_result" && Array.isArray(o.tool_references)) {
      for (const ref of o.tool_references) scan(ref);
    }
    if (Array.isArray(o.content)) scan(o.content);
  };
  for (const m of messages) scan(m.content);
  return names;
}

// deno-lint-ignore no-explicit-any
function activeToolsMap(tools: any[] | undefined, referenced: Set<string>): Map<string, string> {
  const map = new Map<string, string>();
  for (const t of tools ?? []) {
    if (!t || typeof t !== "object") continue;
    const name = typeof t.name === "string" ? t.name : typeof t.type === "string" ? t.type : null;
    if (!name) continue;
    // Unreferenced deferred tools are excluded from preserved-thinking prefix checks.
    if (t.defer_loading === true && !referenced.has(name)) continue;
    map.set(name, JSON.stringify(canonical(t, true)));
  }
  return map;
}

/** Pure. Detects preserved-thinking prefix-binding breaks between two consecutive
 *  requests in the same conversation/run (ignores cache_control, key order,
 *  whitespace, string-vs-single-block, tool order, unreferenced deferred tools,
 *  and context_management parameters). */
export function bindingBreaks(prev: RequestSnapshotLike, next: RequestSnapshotLike): BindingBreak[] {
  const breaks: BindingBreak[] = [];

  // 1. System prompt
  if (normalizeSystemText(prev.system) !== normalizeSystemText(next.system)) {
    breaks.push({ pattern: "system_rerendered", path: "system" });
  }

  // 2. Active tools (excluding unreferenced deferred tools)
  const prevMsgs = prev.messages ?? [];
  const nextMsgs = next.messages ?? [];
  const referenced = referencedToolNames(prevMsgs);
  const prevTools = activeToolsMap(prev.tools, referenced);
  const nextTools = activeToolsMap(next.tools, referenced);

  for (const [name, prevJson] of prevTools) {
    if (!nextTools.has(name)) {
      breaks.push({ pattern: "tool_set_changed", path: `tools.${name}`, detail: "removed" });
    } else if (nextTools.get(name) !== prevJson) {
      breaks.push({ pattern: "tool_schema_changed", path: `tools.${name}` });
    }
  }
  for (const name of nextTools.keys()) {
    if (!prevTools.has(name)) {
      breaks.push({ pattern: "tool_set_changed", path: `tools.${name}`, detail: "added" });
    }
  }

  // 3. Messages append-only prefix check
  if (nextMsgs.length < prevMsgs.length) {
    breaks.push({ pattern: "blocks_removed", path: `messages[${nextMsgs.length}]`, detail: "messages truncated" });
    return breaks;
  }

  for (let i = 0; i < prevMsgs.length; i++) {
    const pm = prevMsgs[i];
    const nm = nextMsgs[i];
    if (pm.role !== nm.role) {
      breaks.push({
        pattern: i === 0 ? "first_message_rewritten" : "reserialized",
        path: `messages[${i}].role`,
        detail: `${pm.role} -> ${nm.role}`,
      });
      continue;
    }
    const pb = normalizeMessageBlocks(pm);
    const nb = normalizeMessageBlocks(nm);
    if (JSON.stringify(pb) === JSON.stringify(nb)) continue;

    if (nb.length < pb.length) {
      breaks.push({ pattern: "blocks_removed", path: `messages[${i}]` });
    } else if (i === 0) {
      breaks.push({ pattern: "first_message_rewritten", path: "messages[0]" });
    } else if (pb.some((b) => b.type === "tool_result") || nb.some((b) => b.type === "tool_result")) {
      breaks.push({ pattern: "tool_results_rewritten", path: `messages[${i}]` });
    } else if (pb.some((b) => b.type === "tool_use") || nb.some((b) => b.type === "tool_use")) {
      breaks.push({ pattern: "tool_use_rewritten", path: `messages[${i}]` });
    } else {
      breaks.push({ pattern: "reserialized", path: `messages[${i}]` });
    }
  }

  return breaks;
}

/** Pure. Stricter prompt-cache prefix check: includes bindingBreaks PLUS exact
 *  tool array ordering and exact system block bytes (ignoring cache_control). */
export function cacheBreaks(prev: RequestSnapshotLike, next: RequestSnapshotLike): BindingBreak[] {
  const breaks = bindingBreaks(prev, next);
  const prevToolNames = (prev.tools ?? []).map((t) => (t && typeof t === "object" ? t.name ?? t.type ?? "" : ""));
  const nextToolNames = (next.tools ?? []).map((t) => (t && typeof t === "object" ? t.name ?? t.type ?? "" : ""));
  const commonLen = Math.min(prevToolNames.length, nextToolNames.length);
  for (let i = 0; i < commonLen; i++) {
    if (prevToolNames[i] !== nextToolNames[i]) {
      breaks.push({
        pattern: "tool_set_changed",
        path: `tools[${i}]`,
        detail: `order changed: ${prevToolNames[i]} -> ${nextToolNames[i]}`,
      });
      break;
    }
  }
  const prevSysBytes = JSON.stringify(canonical(prev.system ?? [], true));
  const nextSysBytes = JSON.stringify(canonical(next.system ?? [], true));
  if (prevSysBytes !== nextSysBytes && !breaks.some((b) => b.pattern === "system_rerendered")) {
    breaks.push({ pattern: "system_rerendered", path: "system", detail: "bytes changed" });
  }
  return breaks;
}

/** Pure. Extracts thinking/redacted_thinking block signatures in order. */
function thinkingChainOf(messages: Msg[]): string[] {
  const out: string[] = [];
  for (const m of messages) {
    if (m.role !== "assistant" || !Array.isArray(m.content)) continue;
    for (const b of m.content) {
      if (b?.type === "thinking") {
        out.push(`t:${String(b.signature ?? "")}:${String(b.thinking ?? "")}`);
      } else if (b?.type === "redacted_thinking") {
        out.push(`r:${String(b.data ?? "")}`);
      }
    }
  }
  return out;
}

/** Pure. Verifies that every thinking block present in `prev` still appears
 *  in exact contiguous order as a prefix (or preserved suffix window) in `next`. */
export function thinkingChainIntact(prevMessages: Msg[], nextMessages: Msg[]): boolean {
  const prev = thinkingChainOf(prevMessages);
  const next = thinkingChainOf(nextMessages);
  if (prev.length === 0) return true;
  if (next.length < prev.length) return false;
  for (let i = 0; i < prev.length; i++) {
    if (next[i] !== prev[i]) return false;
  }
  return true;
}
