// Chat prefix freeze, delta context injection, and byte-stable wire persistence
// (chat-prefix-freeze + CUX-00 + chat-wire-stable).
//
// Keeps system[0] and tool definitions identical across every turn and slice of
// a chat run so prompt caching and preserved thinking stay intact. Per-turn
// state (view, date, tone, connectors, memories) is appended as a mid-conversation
// role:'system' message right after the person's user message — only when it
// changed since what was already announced.

import { DEFAULT_AI_NAME } from "./aiDefinition.ts";
import type { Msg } from "./agentLoop.ts";
import { claySpeakingStyle, DEFAULT_CLAY_TONE, type ClayTone } from "./clayVoice.ts";
import { copilotContextHint, type CopilotContextLike } from "./copilotTurn.ts";

/** Bump when the core chat toolset changes in a way that warrants retiring idle runs. */
export const CHAT_TOOLSET_VERSION = 3;

/** Transcript context-injection shape version (2 = frozen system[0], <clay-memory> user block, role:'system' deltas). */
export const CONTEXT_SHAPE_VERSION = 2;

/** What dynamic context has already been announced into the conversation transcript. */
export interface ChatAnnounced {
  context?: string;
  date?: string;
  tone?: ClayTone;
  connectors?: string;
  /** The configured AI models last announced (aiModelChange.ts). */
  aiModels?: string;
  /** The AI definition section last announced (aiDefinition.ts).
   *  Absent on a transcript frozen before it was announced at all,
   *  so such a conversation hears who it is on its next message. */
  aiDefinition?: string;
  memoryIndexIds?: string[];
  memoryBodyIds?: string[];
  removedTools?: string[];
  /** Fingerprint of Space + personal clay_instructions already injected (clay-instructions). */
  instructionsFingerprint?: string;
  /** Harness IDs whose body was already injected via /harness slash invocation (harness-slash-invocation). */
  harnessAnnounced?: string[];
}

/** Pure. Splits context hint into location (view/space/entities) and business date
 *  so date changes and view changes can diff independently. */
export function splitContextHint(ctx: CopilotContextLike): { location: string; date: string } {
  const lines = copilotContextHint(ctx).split("\n").filter(Boolean);
  const dateIdx = lines.findIndex((l) => l.startsWith("ユーザーの業務日付:") || l.startsWith("今日の日付 (UTC):"));
  const date = dateIdx >= 0 ? lines[dateIdx] : "";
  const location = lines.filter((_, i) => i !== dateIdx).join("\n");
  return { location, date };
}

export interface TurnContextDeltaInput {
  context: CopilotContextLike;
  tone?: ClayTone;
  connectorsSection?: string;
  connectorsIndex?: string;
  aiModelsSection?: string;
  aiDefinitionSection?: string;
  memoriesText?: string;
  memoryIndexIds?: string[];
  memoryBodyIds?: string[];
  announced?: ChatAnnounced;
}

/** Pure. Builds the mid-conversation system text for what changed since `announced`.
 *  Returns deltaText = null when nothing changed (e.g. continuation or same context). */
export function buildTurnContextDelta(input: TurnContextDeltaInput): {
  deltaText: string | null;
  nextAnnounced: ChatAnnounced;
} {
  const prev = input.announced ?? {};
  const tone = input.tone ?? DEFAULT_CLAY_TONE;
  const { location, date } = splitContextHint(input.context);
  const connectors = [input.connectorsSection?.trim(), input.connectorsIndex?.trim()].filter(Boolean).join("\n\n");

  const parts: string[] = [];
  const next: ChatAnnounced = {
    context: prev.context,
    date: prev.date,
    tone: prev.tone,
    connectors: prev.connectors,
    aiModels: prev.aiModels,
    aiDefinition: prev.aiDefinition,
    memoryIndexIds: prev.memoryIndexIds ? [...prev.memoryIndexIds] : [],
    memoryBodyIds: prev.memoryBodyIds ? [...prev.memoryBodyIds] : [],
  };

  // Who this turn runs as, first: the static prefix is frozen and
  // shared, so a definition's name and role arrive only here — on
  // the first message, on a switch, on an edit, and on the next
  // message of a conversation frozen before this was announced
  // (the section says whose name is whose). A definition that went away is announced
  // too, or the old face would keep answering.
  const aiDefinition = input.aiDefinitionSection?.trim() ?? "";
  if (aiDefinition !== (prev.aiDefinition ?? "")) {
    parts.push(aiDefinition || [
      "# いまのAI（名前と役割の正本）",
      `AI定義は示されていません。あなたは「${DEFAULT_AI_NAME}」です。以前に示されたAI定義の名前・役割・振る舞いは引き継がないでください。`,
    ].join("\n"));
    next.aiDefinition = aiDefinition;
  }

  // Location / date block
  const ctxLines: string[] = [];
  if (location !== (prev.context ?? "")) {
    if (location) ctxLines.push(location);
    next.context = location;
  }
  if (date !== (prev.date ?? "")) {
    if (date) ctxLines.push(date);
    next.date = date;
  }
  if (ctxLines.length > 0) {
    parts.push(`# 現在の文脈\n${ctxLines.join("\n")}\n（明示されない限りこのスコープを優先してください）`);
  }

  // Speaking tone
  if (tone !== prev.tone) {
    parts.push(claySpeakingStyle(tone));
    next.tone = tone;
  }

  // Connectors (section + index)
  if (connectors !== (prev.connectors ?? "")) {
    if (connectors) {
      parts.push(connectors);
    } else if (prev.connectors) {
      parts.push("# この Space の連携\n現在利用可能な連携はありません。");
    }
    next.connectors = connectors;
  }

  // Configured AI models: tool definitions freeze, so this delta is
  // how a provider configured (or removed) later reaches an old
  // conversation. An empty section means no AI tool this turn, not
  // that every provider vanished, so it announces nothing.
  const aiModels = input.aiModelsSection?.trim() ?? "";
  if (aiModels && aiModels !== (prev.aiModels ?? "")) {
    parts.push(aiModels);
    next.aiModels = aiModels;
  }

  // Memories: announce only when there are unseen memory ids (or raw text on first pass)
  if (input.memoriesText?.trim()) {
    const prevIdx = new Set(prev.memoryIndexIds ?? []);
    const prevBody = new Set(prev.memoryBodyIds ?? []);
    const incomingIdx = input.memoryIndexIds ?? [];
    const incomingBody = input.memoryBodyIds ?? [];
    const hasNewIds = incomingIdx.some((id) => !prevIdx.has(id)) || incomingBody.some((id) => !prevBody.has(id));
    const hasIds = incomingIdx.length > 0 || incomingBody.length > 0;
    if (!hasIds || hasNewIds) {
      parts.push(input.memoriesText.trim());
      next.memoryIndexIds = [...new Set([...prevIdx, ...incomingIdx])];
      next.memoryBodyIds = [...new Set([...prevBody, ...incomingBody])];
    }
  }

  return {
    deltaText: parts.length > 0 ? parts.join("\n\n") : null,
    nextAnnounced: next,
  };
}

/** Pure. Appends a turn context delta right after the person's user message.
 *  When `fallbackToUser` is true (model rejected role:'system'), folds the text
 *  into the trailing user message instead. Never mutates input. */
export function appendTurnSystemMessage(messages: Msg[], deltaText: string | null, fallbackToUser = false): Msg[] {
  if (!deltaText?.trim()) return messages;
  if (!fallbackToUser) {
    return [...messages, { role: "system", content: [{ type: "text", text: deltaText }] }];
  }
  const out = messages.slice();
  const lastIdx = out.length - 1;
  if (lastIdx >= 0 && out[lastIdx].role === "user") {
    const last = out[lastIdx];
    const blocks = typeof last.content === "string"
      ? [{ type: "text", text: last.content }]
      : Array.isArray(last.content)
      ? last.content.slice()
      : [];
    out[lastIdx] = { ...last, content: [...blocks, { type: "text", text: deltaText }] };
    return out;
  }
  return [...out, { role: "user", content: [{ type: "text", text: deltaText }] }];
}

/** Pure. Merges frozen tool definitions with current live tool definitions:
 *  - Every frozen entry stays byte-for-byte in its original position.
 *  - Any newly added named tool is appended with `defer_loading: true`.
 *  - Tracks frozen names that are no longer live so the executor refuses them
 *    cleanly ("今は使えません") before approval or catalog dispatch. */
export function mergeFrozenTools(
  // deno-lint-ignore no-explicit-any
  frozenTools: any[] | null | undefined,
  // deno-lint-ignore no-explicit-any
  liveTools: any[],
): {
  // deno-lint-ignore no-explicit-any
  toolParams: any[];
  addedNames: string[];
  frozenNames: Set<string>;
  unavailableNames: Set<string>;
} {
  const nameOf = (t: unknown): string | null =>
    t && typeof t === "object" && typeof (t as { name?: unknown }).name === "string"
      ? (t as { name: string }).name
      : null;

  const liveNames = new Set<string>();
  for (const t of liveTools) {
    const n = nameOf(t);
    if (n) liveNames.add(n);
  }

  if (!frozenTools || frozenTools.length === 0) {
    return {
      toolParams: liveTools,
      addedNames: [],
      frozenNames: new Set(liveNames),
      unavailableNames: new Set<string>(),
    };
  }

  const frozenNames = new Set<string>();
  const unavailableNames = new Set<string>();
  for (const t of frozenTools) {
    const n = nameOf(t);
    if (!n) continue;
    frozenNames.add(n);
    if (!liveNames.has(n)) unavailableNames.add(n);
  }

  // Append newly appeared named tools as deferred so existing prefix stays intact.
  // Server tools without a client `input_schema` are not re-appended.
  // deno-lint-ignore no-explicit-any
  const appended: any[] = [];
  const addedNames: string[] = [];
  for (const t of liveTools) {
    const n = nameOf(t);
    if (!n || frozenNames.has(n)) continue;
    if (!("input_schema" in t)) continue;
    const copy = { ...t, defer_loading: true };
    delete copy.cache_control;
    appended.push(copy);
    addedNames.push(n);
    frozenNames.add(n);
  }

  return {
    toolParams: appended.length > 0 ? [...frozenTools, ...appended] : frozenTools,
    addedNames,
    frozenNames,
    unavailableNames,
  };
}

/** Beta header for mid-conversation tool_addition / tool_removal blocks (tools-05 Part B). */
export const MID_CONVERSATION_TOOL_CHANGES_BETA = "mid-conversation-tool-changes-2026-07-01";

export type ToolChangeBlock =
  | { type: "tool_addition"; tool: { type: "tool_reference"; name: string } }
  | { type: "tool_removal"; tool: { type: "tool_reference"; name: string } };

/** Pure. Builds tool_addition / tool_removal blocks for mid-conversation changes. */
export function buildToolChangeBlocks(added: readonly string[], removed: readonly string[]): ToolChangeBlock[] {
  const blocks: ToolChangeBlock[] = [];
  for (const name of added) {
    if (name) blocks.push({ type: "tool_addition", tool: { type: "tool_reference", name } });
  }
  for (const name of removed) {
    if (name) blocks.push({ type: "tool_removal", tool: { type: "tool_reference", name } });
  }
  return blocks;
}

/** Pure. True when any message in `messages` contains a tool_addition or tool_removal block. */
export function hasToolChangeBlocks(messages: readonly Msg[]): boolean {
  for (const m of messages) {
    if (m.role !== "system" || !Array.isArray(m.content)) continue;
    for (const b of m.content) {
      if (b && (b.type === "tool_addition" || b.type === "tool_removal")) return true;
    }
  }
  return false;
}

/** Pure. True if the tail of `messages` is safe to append mid-conversation
 *  tool_addition / tool_removal blocks (must follow a user message or a
 *  preceding mid-conversation system message after a user message; never
 *  immediately after an assistant turn ending in server tool / pause_turn). */
export function canAppendToolChanges(messages: readonly Msg[]): boolean {
  if (messages.length === 0) return false;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role === "user") return true;
    if (m.role === "system") continue;
    return false;
  }
  return false;
}

/** Pure. Appends mid-conversation tool_addition / tool_removal blocks (when
 *  beta is enabled and placement is valid) or a plain note fallback. Never
 *  mutates `messages`. */
export function appendToolChanges(
  messages: Msg[],
  opts: {
    added: readonly string[];
    removed: readonly string[];
    useBetaToolChanges: boolean;
    noSystemMessages?: boolean;
  },
): { messages: Msg[]; usedBeta: boolean } {
  if (opts.added.length === 0 && opts.removed.length === 0) {
    return { messages, usedBeta: false };
  }
  if (opts.useBetaToolChanges && !opts.noSystemMessages && canAppendToolChanges(messages)) {
    const blocks = buildToolChangeBlocks(opts.added, opts.removed);
    if (blocks.length > 0) {
      return {
        // deno-lint-ignore no-explicit-any
        messages: [...messages, { role: "system", content: blocks as any }],
        usedBeta: true,
      };
    }
  }
  // Plain text fallback when beta is off or provider rejects role:'system'.
  const lines: string[] = [];
  if (opts.added.length > 0) lines.push(`追加された道具: ${opts.added.join(", ")}`);
  if (opts.removed.length > 0) lines.push(`外された道具（呼び出し不可）: ${opts.removed.join(", ")}`);
  return {
    messages: appendTurnSystemMessage(messages, `[道具の変化]\n${lines.join("\n")}`, !!opts.noSystemMessages),
    usedBeta: false,
  };
}

/** Pure. Diffs frozen vs live connector tool frames (CM-04 / tools-05). */
export function diffConnectionFrame(
  // deno-lint-ignore no-explicit-any
  frozenTools: readonly any[],
  // deno-lint-ignore no-explicit-any
  liveTools: readonly any[],
  prevConnectorsSection: string | undefined,
  liveConnectorsSection: string | undefined,
): {
  added: string[];
  removed: string[];
  statusChanged: boolean;
} {
  const merged = mergeFrozenTools([...frozenTools], [...liveTools]);
  return {
    added: merged.addedNames,
    removed: [...merged.unavailableNames],
    statusChanged: (liveConnectorsSection ?? "").trim() !== (prevConnectorsSection ?? "").trim(),
  };
}

/** Pure. Whether an idle chat run frozen on an older toolset version should be retired (CUX-00). */
export function shouldRetireFrozenRun(frozenVersion: number | undefined, currentVersion = CHAT_TOOLSET_VERSION): boolean {
  return typeof frozenVersion === "number" && frozenVersion < currentVersion;
}

/** Pure. Removes NUL characters (\u0000) from a string at tool-result ingestion time
 *  so jsonb persistence never needs to rewrite serialized transcript strings (chat-wire-stable). */
export function stripNulText(text: string): string {
  return text.includes("\u0000") ? text.replace(/\u0000/g, "") : text;
}

/** Pure. Recursively removes NUL characters from strings inside any JSON-like value. */
export function stripNulValue<T>(value: T): T {
  if (typeof value === "string") return stripNulText(value) as unknown as T;
  if (Array.isArray(value)) return value.map((item) => stripNulValue(item)) as unknown as T;
  if (value && typeof value === "object") {
    let changed = false;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const next = stripNulValue(v);
      if (next !== v) changed = true;
      out[k] = next;
    }
    return (changed ? out : value) as T;
  }
  return value;
}

/** Pure. Serializes transcript messages as a JSON string inside jsonb so PostgreSQL's
 *  jsonb object key reordering never alters wire serialization across slices (chat-wire-stable). */
export function serializeMessagesWire(messages: Msg[]): string {
  return JSON.stringify(messages);
}

/** Pure. Reads messages back in exact wire order from `messagesJson` when present,
 *  falling back to the legacy `messages` array for older rows. */
export function deserializeMessagesWire(
  transcript: { messagesJson?: string; messages?: Msg[] } | null | undefined,
): Msg[] {
  if (!transcript) return [];
  if (typeof transcript.messagesJson === "string" && transcript.messagesJson.length > 0) {
    try {
      const parsed = JSON.parse(transcript.messagesJson);
      if (Array.isArray(parsed)) return parsed as Msg[];
    } catch {
      // fall through to legacy array
    }
  }
  return Array.isArray(transcript.messages) ? transcript.messages : [];
}
