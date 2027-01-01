// Chat model request assembly, prompt caching breakpoints, diagnostics,
// and targeted 400 error classification (chat-request-v2 + thinking-binding Stage A).
//
// Pure module: clay/engine/drivers/chat.ts calls this, and web/tests pins it.

import type { Block, Msg } from "./agentLoop.ts";
import { supportsThinkingUpdates, type UsageMeta } from "./aiPricing.ts";
import { hasToolChangeBlocks, MID_CONVERSATION_TOOL_CHANGES_BETA } from "./chatContext.ts";

/** Effort for multi-step chat turns (chat-request-v2). */
export const CHAT_EFFORT = "medium" as const;

/** Prompt cache TTL for the conversation history: the breakpoints on the
 *  messages and the top-level automatic one (most follow-ups arrive within
 *  5m, and a 1h write costs 2x input against 1.25x). */
export const CHAT_CACHE_TTL = "5m" as const;

/** Prompt cache TTL for the frozen prefix (tools + system). Conversations of
 *  the same toolset share it byte for byte, so one 1h write serves every turn
 *  and every conversation within the hour, a turn that comes back after 5m
 *  included. The 1h breakpoint comes first in the prefix, before the 5m ones,
 *  as the API requires. */
export const CHAT_PREFIX_CACHE_TTL = "1h" as const;

type SystemCacheControl = { type: "ephemeral"; ttl?: typeof CHAT_PREFIX_CACHE_TTL };

/** Stage A/B beta for measuring/handling preserved-thinking prefix mismatches. */
export const THINKING_BINDING_BETA = "thinking-binding-controls-2026-08-01";

/** Beta for streaming progress notes (`thinking.display: 'updates'`, chat-progress-notes). */
export const THINKING_UPDATES_BETA = "thinking-display-updates-2026-08-18";

/** Beta and threshold for server-side chat compaction (chat-compaction). */
export const CHAT_COMPACT_BETA = "compact-2026-01-12";
export const CHAT_COMPACT_TRIGGER = 150_000;
export const CHAT_COMPACTION_INSTRUCTIONS =
  "要約には必ず次を残すこと: (1) 依頼の目的とこれまでに決めたこと、(2) 触った Element・Object・Portfolio・Table の名前と UUID、(3) 作成したファイル名と置き場所、(4) まだ Clayware に保存していないサンドボックス内のファイル名、(5) 進行中の承認待ちや人への質問、(6) 現在の Space・業務日付・口調。";

/** Beta for per-turn effort changes without invalidating the prefix cache (chat-effort-toggle). */
export const MID_OUTPUT_CONFIG_BETA = "mid-conversation-output-config-2026-07-01";

/** Beta for ephemeral system reminders cleared on the next user message (chat-turn-reminder). */
export const CLEAR_AT_SYSTEM_BETA = "mid-conversation-system-clear-at-2026-08-21";

/** Beta for Anthropic prebuilt Agent Skills inside chat code_execution containers (anthropic-prebuilt-skills-in-chat). */
export const CODE_EXECUTION_SKILLS_BETA = "skills-2025-10-02";

/** Fixed-version Anthropic prebuilt skills attached to new chat sessions only. */
export const ANTHROPIC_PREBUILT_SKILLS = [
  { type: "anthropic", skill_id: "pptx", version: "20251013" },
  { type: "anthropic", skill_id: "xlsx", version: "20251013" },
  { type: "anthropic", skill_id: "docx", version: "20251013" },
  { type: "anthropic", skill_id: "pdf", version: "20251013" },
] as const;

export type ChatFeatureKey =
  | "diagnostics"
  | "cache_control"
  | "cache_ttl"
  | "output_config"
  | "thinking"
  | "thinking_binding"
  | "display"
  | "block_binding"
  | "compaction"
  | "clear_at"
  | `beta:${string}`;

export interface ChatCallState {
  /** Betas required by blocks already persisted in transcript.messages (never dropped). */
  requiredBetas?: string[];
  /** Individual optional features rejected with 400 in this conversation. */
  disabled?: string[];
  /** Previous response's message id, passed to diagnostics.previous_message_id. */
  lastMessageId?: string | null;
  /** True if the model rejected mid-conversation role:'system' messages. */
  noSystemMessages?: boolean;
  /** True if thinking block_binding drop_block fallback is active. */
  thinkingDrop?: boolean;
  /** Index from which thinking blocks were stripped during fallback recovery. */
  thinkingStrippedFrom?: number | null;
  /** Last per-turn effort announced via mid-conversation output_config (chat-effort-toggle). */
  effort?: "low" | "medium" | "high";
  /** True for new chat sessions started with Anthropic prebuilt skills (anthropic-prebuilt-skills-in-chat).
   *  Leaving this undefined on existing in-flight runs keeps their prefix untouched. */
  prebuiltSkills?: boolean;
}

export interface ChatRequestOptions {
  model: string;
  maxTokens?: number;
  systemText: string;
  // deno-lint-ignore no-explicit-any
  tools: any[];
  messages: Msg[];
  containerId?: string;
  callState?: ChatCallState;
  effort?: "low" | "medium" | "high" | "max";
  thinkingDisplay?: "updates" | "summarized" | "omitted";
  /** Enable server-side compaction at CHAT_COMPACT_TRIGGER (chat-compaction). */
  enableCompaction?: boolean;
  /** Attach fixed-version Anthropic prebuilt skills to container on new chat sessions. */
  prebuiltSkills?: boolean;
  extraBetas?: string[];
}

export interface BuiltChatRequest {
  model: string;
  max_tokens: number;
  system: { type: "text"; text: string; cache_control?: SystemCacheControl }[];
  // deno-lint-ignore no-explicit-any
  tools: any[];
  messages: Msg[];
  cache_control?: { type: "ephemeral" };
  thinking?: Record<string, unknown>;
  output_config?: { effort: string };
  // deno-lint-ignore no-explicit-any
  context_management?: any;
  diagnostics?: { previous_message_id: string | null };
  betas?: string[];
  container?: string | { id?: string; skills: readonly { type: string; skill_id: string; version: string }[] };
}

function stripCacheControlFromBlock(block: Block): Block {
  if (!("cache_control" in block)) return block;
  const copy = { ...block };
  delete copy.cache_control;
  return copy;
}

/** Pure, idempotent. Normalizes every message into block-array form (except
 *  empty-content system config messages) and removes stray message-level
 *  cache_control marks so repeated wire serializations match byte-for-byte. */
export function normalizeMessagesForWire(messages: Msg[]): Msg[] {
  return messages.map((m) => {
    if (typeof m.content === "string") {
      return { ...m, content: [{ type: "text", text: m.content }] };
    }
    if (!Array.isArray(m.content)) return { ...m };
    return {
      ...m,
      content: m.content.map((b) => (b && typeof b === "object" ? stripCacheControlFromBlock(b) : b)),
    };
  });
}

function isCacheableBlock(block: Block): boolean {
  if (!block || typeof block !== "object") return false;
  return block.type !== "thinking" && block.type !== "redacted_thinking";
}

/** Pure, idempotent. Returns a normalized copy of `messages` with a single
 *  explicit cache breakpoint placed on the last cacheable block before the
 *  most recent assistant message (the end of the previous call's input), so
 *  multi-block server-tool turns (>20 blocks) still hit the previous cache. */
export function withReadPoint(messages: Msg[]): Msg[] {
  const normalized = normalizeMessagesForWire(messages);
  let lastAssistantIdx = -1;
  for (let i = normalized.length - 1; i >= 0; i--) {
    if (normalized[i].role === "assistant") {
      lastAssistantIdx = i;
      break;
    }
  }
  if (lastAssistantIdx <= 0) return normalized;

  // Walk backward from right before the last assistant message to find a
  // cacheable block (skipping clear_at system messages and thinking-only turns).
  for (let i = lastAssistantIdx - 1; i >= 0; i--) {
    const msg = normalized[i];
    if (msg.role === "system" && msg.clear_at) continue;
    if (!Array.isArray(msg.content) || msg.content.length === 0) continue;
    for (let j = msg.content.length - 1; j >= 0; j--) {
      if (isCacheableBlock(msg.content[j])) {
        const nextContent = msg.content.slice();
        nextContent[j] = { ...nextContent[j], cache_control: { type: "ephemeral" } };
        const out = normalized.slice();
        out[i] = { ...msg, content: nextContent };
        return out;
      }
    }
  }
  return normalized;
}

/** Removes per-tool cache_control breakpoints so system + readPoint + top-level
 *  auto cache_control stay well within Anthropic's 4-breakpoint limit. */
// deno-lint-ignore no-explicit-any
export function stripToolCacheBreakpoints(tools: any[]): any[] {
  return tools.map((t) => {
    if (!t || typeof t !== "object" || !("cache_control" in t)) return t;
    const copy = { ...t };
    delete copy.cache_control;
    return copy;
  });
}

/** Pure. Counts every cache_control marker in a built request (must stay <= 4). */
export function countCacheBreakpoints(req: BuiltChatRequest): number {
  let count = 0;
  if (req.cache_control) count++;
  for (const s of req.system) if (s.cache_control) count++;
  for (const t of req.tools) if (t && typeof t === "object" && "cache_control" in t && t.cache_control) count++;
  for (const m of req.messages) {
    if (Array.isArray(m.content)) {
      for (const b of m.content) if (b && typeof b === "object" && "cache_control" in b && b.cache_control) count++;
    }
  }
  return count;
}

/** Pure (chat-thinking-binding Stage B). Strips thinking/redacted_thinking blocks
 *  starting from `strippedFrom` onward so manual fallback stays wire-consistent. */
export function applyThinkingStrip(messages: Msg[], strippedFrom: number | null | undefined): Msg[] {
  if (strippedFrom === null || strippedFrom === undefined || strippedFrom < 0) return messages;
  return messages.map((m, idx) => {
    if (idx < strippedFrom || m.role !== "assistant" || !Array.isArray(m.content)) return m;
    const filtered = m.content.filter((b) => b?.type !== "thinking" && b?.type !== "redacted_thinking");
    return filtered.length === m.content.length ? m : { ...m, content: filtered };
  });
}

/** Pure (chat-thinking-binding Stage B). Chooses thinking-binding 400 recovery:
 *  - If drop_block beta is usable -> enables `thinkingDrop: true`
 *  - Else if messages contain `role: "system"` or consecutive same-role runs -> strips ALL thinking (from 0)
 *  - Else strips thinking from the named message index in `errorText` onward (default 0). */
export function recoverThinkingBinding(
  messages: Msg[],
  errorText: string,
  opts: { hasSystemMsgs: boolean; hasSameRoleRuns: boolean; canUseDropBlock: boolean },
): { mode: "drop_block"; messages: Msg[]; thinkingDrop: true; thinkingStrippedFrom: null }
  | { mode: "strip"; messages: Msg[]; thinkingDrop: false; thinkingStrippedFrom: number } {
  if (opts.canUseDropBlock) {
    return { mode: "drop_block", messages, thinkingDrop: true, thinkingStrippedFrom: null };
  }
  if (opts.hasSystemMsgs || opts.hasSameRoleRuns) {
    return {
      mode: "strip",
      messages: applyThinkingStrip(messages, 0),
      thinkingDrop: false,
      thinkingStrippedFrom: 0,
    };
  }
  const idxMatch = /messages\[(\d+)\]/i.exec(errorText || "");
  const from = idxMatch ? Math.max(0, Number(idxMatch[1])) : 0;
  return {
    mode: "strip",
    messages: applyThinkingStrip(messages, from),
    thinkingDrop: false,
    thinkingStrippedFrom: from,
  };
}

/** Pure. Detects whether messages contain any role:'system' entries or consecutive same-role runs. */
export function messageShapeFlags(messages: readonly Msg[]): { hasSystemMsgs: boolean; hasSameRoleRuns: boolean } {
  let hasSystemMsgs = false;
  let hasSameRoleRuns = false;
  let prevRole: string | null = null;
  for (const m of messages) {
    if (m.role === "system") hasSystemMsgs = true;
    if (prevRole && prevRole === m.role) hasSameRoleRuns = true;
    prevRole = m.role;
  }
  return { hasSystemMsgs, hasSameRoleRuns };
}

/** Pure (chat-effort-toggle). Returns an empty-content mid-conversation system
 *  message carrying `output_config: { effort }` ONLY when effort changed from
 *  the previous turn's effort, keeping top-level effort frozen for cache hits. */
export function buildEffortChangeMessage(
  prevEffort: "low" | "medium" | "high" | undefined,
  nextEffort: "low" | "medium" | "high" | undefined,
): Msg | null {
  if (!nextEffort) return null;
  const effectivePrev = prevEffort ?? CHAT_EFFORT;
  if (nextEffort === effectivePrev) return null;
  return { role: "system", content: [], output_config: { effort: nextEffort } };
}

/** Pure (chat-turn-reminder). Checks whether appending a message with `nextRole`
 *  preserves Anthropic's valid role-ordering rules (never append `user` directly
 *  after a `system` message without an intervening `assistant`; never append
 *  `system` at index 0). */
export function canAppendAfter(messages: readonly Msg[], nextRole: Msg["role"]): boolean {
  if (messages.length === 0) return nextRole === "user";
  const last = messages[messages.length - 1];
  if (nextRole === "user" && last.role === "system") return false;
  if (nextRole === "system" && last.role === "assistant") return false;
  return true;
}

/** Pure (chat-turn-reminder). Builds an ephemeral `clear_at: "next_user_message"`
 *  system reminder message when beta is enabled, else returns null. */
export function buildTurnReminderMessage(text: string, useClearAt: boolean): Msg | null {
  const trimmed = text.trim();
  if (!trimmed || !useClearAt) return null;
  return { role: "system", clear_at: "next_user_message", content: trimmed };
}

/** Pure. Builds the Anthropic beta.messages.stream request for the Agent's chat driver. */
export function buildChatRequest(opts: ChatRequestOptions): BuiltChatRequest {
  const call = opts.callState ?? {};
  const disabled = new Set(call.disabled ?? []);
  const cacheDisabled = disabled.has("cache_control");
  const tools = stripToolCacheBreakpoints(opts.tools);
  const strippedMsgs = applyThinkingStrip(opts.messages, call.thinkingStrippedFrom);
  const messages = cacheDisabled ? normalizeMessagesForWire(strippedMsgs) : withReadPoint(strippedMsgs);

  const betaSet = new Set<string>();
  for (const b of call.requiredBetas ?? []) betaSet.add(b);
  for (const b of opts.extraBetas ?? []) {
    if (!disabled.has(`beta:${b}`)) betaSet.add(b);
  }
  if (!disabled.has("thinking_binding") && !disabled.has(`beta:${THINKING_BINDING_BETA}`)) {
    betaSet.add(THINKING_BINDING_BETA);
  }
  if (hasToolChangeBlocks(messages)) {
    betaSet.add(MID_CONVERSATION_TOOL_CHANGES_BETA);
  }
  if (messages.some((m) => m.role === "system" && m.output_config) && !disabled.has(`beta:${MID_OUTPUT_CONFIG_BETA}`)) {
    betaSet.add(MID_OUTPUT_CONFIG_BETA);
  }
  if (messages.some((m) => m.role === "system" && m.clear_at) && !disabled.has("clear_at") && !disabled.has(`beta:${CLEAR_AT_SYSTEM_BETA}`)) {
    betaSet.add(CLEAR_AT_SYSTEM_BETA);
  }

  const req: BuiltChatRequest = {
    model: opts.model,
    max_tokens: opts.maxTokens ?? 16000,
    system: [
      cacheDisabled
        ? { type: "text", text: opts.systemText }
        : {
          type: "text",
          text: opts.systemText,
          cache_control: disabled.has("cache_ttl")
            ? { type: "ephemeral" }
            : { type: "ephemeral", ttl: CHAT_PREFIX_CACHE_TTL },
        },
    ],
    tools,
    messages,
  };

  if (!cacheDisabled) {
    req.cache_control = { type: "ephemeral" };
  }
  if (!disabled.has("thinking")) {
    const thinking: Record<string, unknown> = { type: "adaptive" };
    if (
      opts.thinkingDisplay === "updates" &&
      supportsThinkingUpdates(opts.model) &&
      !disabled.has("display") &&
      !disabled.has(`beta:${THINKING_UPDATES_BETA}`)
    ) {
      thinking.display = "updates";
      betaSet.add(THINKING_UPDATES_BETA);
    } else if (opts.thinkingDisplay && opts.thinkingDisplay !== "updates" && !disabled.has("display")) {
      thinking.display = opts.thinkingDisplay;
    }
    if (call.thinkingDrop && !disabled.has("block_binding") && betaSet.has(THINKING_BINDING_BETA)) {
      thinking.block_binding = { prefix_mismatch_behavior: "drop_block" };
    }
    req.thinking = thinking;
  }
  if (!disabled.has("output_config")) {
    req.output_config = { effort: opts.effort ?? CHAT_EFFORT };
  }
  if (
    opts.enableCompaction &&
    !disabled.has("compaction") &&
    !disabled.has(`beta:${CHAT_COMPACT_BETA}`)
  ) {
    betaSet.add(CHAT_COMPACT_BETA);
    req.context_management = {
      edits: [{
        type: "compact_20260112",
        trigger: { type: "input_tokens", value: CHAT_COMPACT_TRIGGER },
        pause_after_compaction: true,
        instructions: CHAT_COMPACTION_INSTRUCTIONS,
      }],
    };
  }
  if (!disabled.has("diagnostics")) {
    req.diagnostics = { previous_message_id: call.lastMessageId ?? null };
  }
  // A container belongs to the code execution tool, and skills only
  // ride inside one: Anthropic refuses the whole request (400,
  // "skills can only be used when a code execution tool is enabled")
  // when either is sent without that tool. An AI whose definition
  // cuts code, or a model that never carried it, therefore sends
  // neither — however fresh the conversation, and whatever sandbox
  // an earlier turn left behind.
  const withCode = tools.some((tool) => tool?.name === "code_execution");
  if (
    withCode &&
    opts.prebuiltSkills &&
    !disabled.has(`beta:${CODE_EXECUTION_SKILLS_BETA}`)
  ) {
    betaSet.add(CODE_EXECUTION_SKILLS_BETA);
    req.container = {
      ...(opts.containerId ? { id: opts.containerId } : {}),
      skills: ANTHROPIC_PREBUILT_SKILLS,
    };
  } else if (withCode && opts.containerId) {
    req.container = opts.containerId;
  }
  if (betaSet.size > 0) {
    req.betas = [...betaSet];
  }
  return req;
}

export type ChatErrorKind =
  | { kind: "thinking_binding" }
  | { kind: "container" }
  | { kind: "system_role" }
  | { kind: "feature_rejected"; feature: string }
  | { kind: "other" };

const FEATURE_FIELD_PATTERNS: [string, RegExp][] = [
  ["diagnostics", /\bdiagnostics\b|previous_message_id/i],
  ["block_binding", /\bblock_binding\b|prefix_mismatch_behavior/i],
  ["display", /\bthinking\.display\b|display.*updates|Invalid.*display/i],
  ["clear_at", /\bclear_at\b/i],
  ["output_config", /\boutput_config\b|\beffort\b/i],
  ["cache_ttl", /\bttl\b/i],
  ["cache_control", /\bcache_control\b/i],
  ["thinking", /\bthinking\b.*(?:adaptive|not supported|Extra inputs)/i],
];

/** Pure. Classifies a 400 / request error so the chat driver retries ONLY the
 *  exact rejected feature instead of downgrading the entire session. */
export function classifyChatError(errorText: string): ChatErrorKind {
  const t = errorText || "";
  if (/bound to a different conversation|prefix_binding_mismatch|thinking.*signature|invalid.*signature/i.test(t)) {
    return { kind: "thinking_binding" };
  }
  if (/\bcontainer\b/i.test(t)) {
    return { kind: "container" };
  }
  if (/role\s+['"]?system['"]?\s+is not supported|unexpected role.*system|mid[- ]conversation system/i.test(t)) {
    return { kind: "system_role" };
  }
  // Specific beta header value rejected
  const betaMatch = t.match(/Unexpected value\(s\)\s+['"`]?([a-z0-9-]+)['"`]?\s+for the\s+['"`]?anthropic-beta['"`]?/i)
    ?? t.match(/anthropic-beta[^a-z0-9-]*([a-z0-9]+-\d{4}-\d{2}-\d{2})/i);
  if (betaMatch?.[1]) {
    return { kind: "feature_rejected", feature: `beta:${betaMatch[1]}` };
  }
  // Specific field rejected by 400 invalid_request_error / Extra inputs
  const looks400 = /\b400\b|invalid_request_error|Extra inputs are not permitted|Unrecognized key|not supported/i.test(t);
  if (looks400) {
    for (const [feature, re] of FEATURE_FIELD_PATTERNS) {
      if (re.test(t)) return { kind: "feature_rejected", feature };
    }
  }
  return { kind: "other" };
}

/** Pure. Extracts cache diagnostics and preserved-thinking input_transformations
 *  from either a stream event (message_start / message_delta) or a final message. */
export function extractStreamDiagnostics(
  // deno-lint-ignore no-explicit-any
  obj: any,
): Pick<UsageMeta, "cacheMissReason" | "inputTransformations"> {
  if (!obj || typeof obj !== "object") return {};
  const candidate = obj.type === "message_start" && obj.message
    ? obj.message
    : obj.type === "message_delta" && obj.delta
    ? obj.delta
    : obj;
  const cacheMissReason = typeof candidate?.diagnostics?.cache_miss_reason === "string"
    ? candidate.diagnostics.cache_miss_reason
    : typeof candidate?.cache_miss_reason === "string"
    ? candidate.cache_miss_reason
    : typeof obj?.diagnostics?.cache_miss_reason === "string"
    ? obj.diagnostics.cache_miss_reason
    : null;
  const rawTransforms = Array.isArray(candidate?.input_transformations)
    ? candidate.input_transformations
    : Array.isArray(obj?.input_transformations)
    ? obj.input_transformations
    : null;
  const inputTransformations = rawTransforms && rawTransforms.length > 0
    ? {
        count: rawTransforms.length,
        firstPath: typeof rawTransforms[0]?.path === "string" ? rawTransforms[0].path : null,
        reason: typeof rawTransforms[0]?.reason === "string"
          ? rawTransforms[0].reason
          : typeof rawTransforms[0]?.type === "string"
          ? rawTransforms[0].type
          : null,
      }
    : null;
  return {
    ...(cacheMissReason ? { cacheMissReason } : {}),
    ...(inputTransformations ? { inputTransformations } : {}),
  };
}

/** Pure. Actionable Japanese message when the model stops with stop_reason='refusal'. */
export function chatRefusalNote(category?: string | null): string {
  switch (category) {
    case "reasoning_extraction":
      return "モデルが内部の推論手順の開示に関する制約で応答を止めました。知りたい結論や条件を具体的に言い換えて送り直してください。";
    case "general_harms":
      return "モデルが安全上の制約でこの依頼を断りました。業務上の目的や前提を添えて言い換えると進められることがあります。";
    case "cyber":
      return "モデルがセキュリティ上の制約でこの操作を断りました。防御・確認の目的を明記するか、対象を絞って言い換えてください。";
    case "cbrn":
    case "csam":
      return "モデルが安全ポリシーによりこの依頼を断りました。この内容には対応できません。";
    default:
      return "モデルがこの依頼を断ったため、続きは止まりました。目的や条件を言い換えてお試しください。";
  }
}

/** Pure. Builds a zero-cost `messages.countTokens` audit payload with strict
 *  preserved-thinking block-binding verification (`prefix_mismatch_behavior: 'error'`)
 *  so offline / tick audits can detect history rewrites without billing generation tokens (EVO-09). */
export function buildCountTokensAuditRequest(args: {
  model: string;
  systemText: string;
  // deno-lint-ignore no-explicit-any
  tools: any[];
  messages: Msg[];
  requiredBetas?: string[];
}) {
  const betas = [...new Set([...(args.requiredBetas ?? []), THINKING_BINDING_BETA])];
  return {
    model: args.model,
    system: [{ type: "text" as const, text: args.systemText }],
    tools: stripToolCacheBreakpoints(args.tools),
    messages: normalizeMessagesForWire(args.messages),
    thinking: {
      type: "adaptive" as const,
      block_binding: { prefix_mismatch_behavior: "error" as const },
    },
    betas,
  };
}
