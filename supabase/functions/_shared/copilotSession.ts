// What the Copilot's kept conversation (ai_sessions.messages) and its
// approvals share: the shapes the Agent's chat driver writes as it drives a
// turn — appending the person's message, persisting the approval it
// stops for, answering the paused turn once the person decides — and
// the automations tick reads when an approval lapses. Pure — no I/O,
// so the shapes are pinned by tests.
//
// The roles are fixed (the parity design): the display's truth is
// ai_sessions.messages, the model's context is the session run's
// transcript, the audit trail is the run's steps.

import { TEAM_MARK } from "./chatTeam.ts";
import type { Block, Msg, ToolResult } from "./agentLoop.ts";
import { HARNESS_CONTINUE_MARK, REVISION_MARK } from "./clayVoice.ts";
import type { CreatedEntity, DeletedBatch } from "./createdEntities.ts";
import type { PlanStep } from "./planSteps.ts";
import { renderArgsSummary } from "./runEvents.ts";

export type { PlanStep };

/** How long a Copilot approval waits for its person before it lapses.
 *  An Element's approval waits as long as it takes — it blocks one task.
 *  A Copilot approval blocks the person's whole conversation with the AI,
 *  and a stale one describes a moment that has passed, so it expires. */
export const COPILOT_APPROVAL_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** Pure. When an approval made at `from` lapses undecided. */
export function copilotApprovalExpiresAt(from: Date): string {
  return new Date(from.getTime() + COPILOT_APPROVAL_TTL_MS).toISOString();
}

/** Pure. The results an expired approval answers its paused turn with:
 *  nothing ran, and the model is told why, so the conversation can go on. */
export function expiredApprovalResults(calls: { id: string }[]): ToolResult[] {
  return calls.map((call) => ({
    type: "tool_result",
    tool_use_id: call.id,
    is_error: true,
    content: "承認の期限（7日）が過ぎたため、この操作は実行されませんでした。必要なら、チャットで依頼し直してください。",
  }));
}

// ── The kept conversation's shapes ─────────────────────────────────────────
// ai_sessions.messages is jsonb the panel renders: user turns are text,
// assistant turns carry their text, their tool steps and any approval
// cards. The server appends in exactly the panel's shapes, so a resumed
// turn reads like one that never stopped.

export interface PanelToolEvent {
  name: string;
  input?: Record<string, unknown>;
  result?: { ok: boolean; rows?: number; error?: string };
  /** What this call created in Clayware (the create family only), as card
   *  records — the turn's creations are part of its record, so what a
   *  stopped turn made before the stop stands as cards, not prose. */
  created?: CreatedEntity[];
  /** Undoable Element deletions from a delete-family call (G2). */
  deleted?: DeletedBatch;
}

/** How much of a step's detail the run's step rows hold (addStep's own
 *  slice, named here because the builder below composes to fit it). */
export const TOOL_STEP_DETAIL_LIMIT = 8000;

/** How many created records a step's detail carries. The detail is a
 *  live-display medium, not the record: the kept message's toolEvents
 *  carry the full list unsliced. Twelve is the panel's card cap — the
 *  first screenful is what the live turn needs to show. */
export const TOOL_STEP_CREATED_CAP = 12;

/**
 * Pure. One tool step's detail JSON, the shape the panel's live turn
 * parses (copilotSteps). Composed so the created records survive the
 * 8000-character slice addStep applies: created (capped, with the
 * full count kept as createdTotal) and the outcome are small and go
 * in whole; the call's input summary is the bulky part, so when the
 * whole would overflow, it is what is left out — a truncated JSON
 * would parse as nothing and take the created records down with it.
 *
 * The input stands as its mechanical summary (P-22 / HG-7), never
 * the raw arguments: this detail is a display surface other entries
 * also write, and a secret in a call's arguments must not be able to
 * stand on it. The summary keeps the {args: …} shape the log itself
 * records (runEvents.ts), so the panel reads the same account.
 */
export function toolStepDetail(args: {
  input?: Record<string, unknown>;
  rows?: number;
  error?: string;
  created?: CreatedEntity[];
  /** Undoable Element deletions from a delete-family call (G2). */
  deleted?: DeletedBatch;
}): string {
  const created = args.created?.length ? args.created.slice(0, TOOL_STEP_CREATED_CAP) : undefined;
  const base: Record<string, unknown> = {
    ...(created ? { created } : {}),
    ...(args.created && args.created.length > TOOL_STEP_CREATED_CAP
      ? { createdTotal: args.created.length }
      : {}),
    ...(args.deleted?.deletionIds.length ? { deleted: args.deleted } : {}),
    ...(args.rows !== undefined ? { rows: args.rows } : {}),
    ...(args.error ? { error: args.error } : {}),
  };
  if (!args.input) return JSON.stringify(base);
  const whole = JSON.stringify({ input: JSON.parse(renderArgsSummary(args.input)), ...base });
  if (whole.length <= TOOL_STEP_DETAIL_LIMIT) return whole;
  const withoutInput = JSON.stringify(base);
  return withoutInput.length <= TOOL_STEP_DETAIL_LIMIT
    ? withoutInput
    : withoutInput.slice(0, TOOL_STEP_DETAIL_LIMIT);
}

export interface PanelApproval {
  calls: unknown[];
  inputHash: string;
  status: string;
  /** The session's run and action a persisted approval is decided through;
   *  absent on a card kept before approvals were persisted. */
  runId?: string;
  actionId?: string;
  results?: { name: string; ok: boolean; content: string }[];
}

export interface PanelAiAttribution {
  definitionId: string;
  revisionId: string;
  revision: number;
  name: string;
  avatarUrl?: string | null;
  avatarColor?: string | null;
  runId: string;
}

export interface PanelMessage {
  role: string;
  content: string;
  done?: boolean;
  /** The turn was stopped by its person: its words and steps stand as
   *  they were when the stop landed, and the panel captions the turn
   *  stopped. A field beside the words, never a sentence in them — the
   *  model's words stay the model's, as with chartColors. */
  stopped?: boolean;
  toolEvents?: PanelToolEvent[];
  approvals?: PanelApproval[];
  /** Connection proposals the turn made (propose_connection), kept with
   *  the message so their cards render after the panel re-opens — the
   *  Portfolio conversation's connection_request step, in panel form. */
  connections?: { names: string[]; waitingFor: string }[];
  /** Credential capture requests the turn's proposals created, kept
   *  the same way: the card re-reads its request row live, so the
   *  kept form needs only the id and display data. */
  credentials?: { requestId: string; label: string; waitingFor: string }[];
  /** Delegated child runs this message is awaiting via awaitRuns (D4). */
  waitingRuns?: { runId: string; elementId?: string | null; title?: string | null; status?: string }[];
  /** Question tickets filed by ask_question during this turn (CUX-05). */
  questions?: { ticketId: string }[];
  /** Latest task plan declared via record_plan during this turn (CUX-06). */
  plan?: PlanStep[];
  /** Run-start proposals made via propose_run_start during this turn (CUX-08). */
  startRequests?: { elementIds: string[]; titles: string[] }[];
  /** Context & cost snapshot from the turn's last model call (chat-context-meter). */
  usage?: { contextTokens: number; compactAt: number; costUsd: number; compacted?: boolean };
  /** Effort level requested for this turn (chat-effort-toggle). */
  effort?: "low" | "medium" | "high";
  /** Web search / fetch sources consulted during this turn (CUX-14, capped at 12). */
  sources?: { url: string; host: string; title?: string; pageAge?: string; cited?: true }[];
  /** Explicit @mention / /harness references attached to a user turn (CUX-12 / CUX-13). */
  refs?: { kind: string; id: string; title: string }[];
  /** Who answered, as they stood then: definition, revision, face
   *  and name, and the run. Editing an AI never rewrites its past. */
  ai?: PanelAiAttribution;
  [k: string]: unknown;
}

/** Pure. Whether a completed or waiting chat turn should create a notification
 *  in the starter's Inbox (CUX-15): long turns (>=2 slices), stops that wait on
 *  the person (approval / question), or unattended child-completion turns. */
export function shouldNotifyChatTurn(args: {
  continuations: number;
  outcomeKind: string;
  unattended?: boolean;
}): boolean {
  if (args.unattended) return true;
  if (args.outcomeKind === "approval" || args.outcomeKind === "question") return true;
  return args.continuations >= 1;
}

/** Pure. The kept messages with one persisted approval's decision written
 *  onto its card: its new status, and what its calls answered when they
 *  ran. Cards for other actions, and messages without the card, pass
 *  through untouched (same references). */
export function withApprovalDecision(
  messages: PanelMessage[],
  actionId: string,
  patch: { status: string; results?: { name: string; ok: boolean; content: string }[] },
): PanelMessage[] {
  return messages.map((m) => {
    if (!m.approvals?.some((a) => a.actionId === actionId)) return m;
    return {
      ...m,
      approvals: m.approvals.map((a) => (a.actionId === actionId ? { ...a, ...patch } : a)),
    };
  });
}

/** Pure. The assistant turn a stopped Copilot turn appends to the kept
 *  conversation: the words it had written and the steps it had taken
 *  when the stop landed, marked stopped. What the turn made before the
 *  stop stays on the record — its tool events carry it — and no
 *  sentence is put in the model's mouth: the mark is a field, and the
 *  panel captions the turn from it. */
export function stoppedAssistantMessage(args: {
  text: string;
  toolEvents?: PanelToolEvent[];
  connections?: { names: string[]; waitingFor: string }[];
  credentials?: { requestId: string; label: string; waitingFor: string }[];
  plan?: PlanStep[];
  startRequests?: { elementIds: string[]; titles: string[] }[];
  ai?: PanelAiAttribution;
}): PanelMessage {
  return {
    role: "assistant",
    content: args.text,
    done: true,
    stopped: true,
    ...(args.ai ? { ai: args.ai } : {}),
    ...(args.toolEvents?.length ? { toolEvents: args.toolEvents } : {}),
    ...(args.connections?.length ? { connections: args.connections } : {}),
    ...(args.credentials?.length ? { credentials: args.credentials } : {}),
    ...(args.plan?.length ? { plan: args.plan } : {}),
    ...(args.startRequests?.length ? { startRequests: args.startRequests } : {}),
  };
}

/** Pure. The assistant turn a resumed Copilot turn appends to the kept
 *  conversation: its words, the steps it took, and the approval card it
 *  stopped for, if it stopped again. */
export function resumedAssistantMessage(args: {
  text: string;
  toolEvents?: PanelToolEvent[];
  approval?: PanelApproval | null;
  connections?: { names: string[]; waitingFor: string }[];
  credentials?: { requestId: string; label: string; waitingFor: string }[];
  questions?: { ticketId: string }[];
  plan?: PlanStep[];
  startRequests?: { elementIds: string[]; titles: string[] }[];
  usage?: { contextTokens: number; compactAt: number; costUsd: number; compacted?: boolean };
  effort?: "low" | "medium" | "high";
  sources?: { url: string; host: string; title?: string; pageAge?: string; cited?: true }[];
  ai?: PanelAiAttribution;
}): PanelMessage {
  return {
    role: "assistant",
    content: args.text,
    done: true,
    ...(args.toolEvents?.length ? { toolEvents: args.toolEvents } : {}),
    ...(args.approval ? { approvals: [args.approval] } : {}),
    ...(args.connections?.length ? { connections: args.connections } : {}),
    ...(args.credentials?.length ? { credentials: args.credentials } : {}),
    ...(args.questions?.length ? { questions: args.questions } : {}),
    ...(args.plan?.length ? { plan: args.plan } : {}),
    ...(args.startRequests?.length ? { startRequests: args.startRequests } : {}),
    ...(args.usage ? { usage: args.usage } : {}),
    ...(args.effort ? { effort: args.effort } : {}),
    ...(args.sources?.length ? { sources: args.sources.slice(0, 12) } : {}),
    ...(args.ai ? { ai: args.ai } : {}),
  };
}

/** Words in the transcript the engine wrote, not the person. */
const notPersons = (t: string) => t.startsWith(REVISION_MARK) || t.startsWith(HARNESS_CONTINUE_MARK) || t.startsWith(TEAM_MARK);

function isPersonTranscriptMessage(m: Msg): boolean {
  if (m.role !== "user") return false;
  if (typeof m.content === "string") {
    const t = m.content.trim();
    if (!t) return false;
    if (notPersons(t)) return false;
    return true;
  }
  if (!Array.isArray(m.content) || m.content.length === 0) return false;
  // Tool-result user turns (even with trailing system text) are not fresh person messages
  if (m.content.every((b) => b?.type === "tool_result")) return false;
  if (m.content.some((b) => b?.type === "tool_result")) return false;
  const firstText = m.content.find((b) => b?.type === "text" && typeof b.text === "string")?.text ?? "";
  if (notPersons(firstText)) return false;
  return true;
}

function hasCompactionBlock(m: Msg): boolean {
  return m.role === "assistant" && Array.isArray(m.content) &&
    (m.content as Block[]).some((b) => b?.type === "compaction");
}

/**
 * Pure (chat-rewind). Cuts `messages` right BEFORE the `personIndex`-th genuine
 * person message (0-based), preserving the exact prefix (tool results, thinking
 * blocks, prompt cache). Returns `null` if `personIndex` is out of bounds or if
 * a `compaction` block sits at or after the cut point (in which case the caller
 * falls back to retiring the run and seeding from panel messages).
 */
export function cutTranscriptAtPersonMessage(messages: readonly Msg[], personIndex: number): Msg[] | null {
  if (!Number.isInteger(personIndex) || personIndex < 0) return null;
  const personPositions: number[] = [];
  for (let i = 0; i < messages.length; i++) {
    if (isPersonTranscriptMessage(messages[i])) personPositions.push(i);
  }
  if (personIndex >= personPositions.length) return null;
  let cutIdx = personPositions[personIndex];
  // If a mid-conversation effort system message was placed right before this
  // person message, trim it together with the rewound turn.
  if (cutIdx > 0 && messages[cutIdx - 1].role === "system" && messages[cutIdx - 1].output_config) {
    cutIdx -= 1;
  }
  // Never rewind across a compaction boundary (earlier blocks were already summarized).
  for (let i = 0; i < messages.length; i++) {
    if (hasCompactionBlock(messages[i]) && i >= cutIdx) return null;
  }
  return messages.slice(0, cutIdx);
}

/**
 * Pure. A transcript seeded from the kept conversation, for a session
 * whose run carries none yet (kept before the chat driver, or whose
 * run never rested a transcript). The panel's messages map the way
 * the panel itself used to send them: the person's turns as text, the
 * assistant's as a text block. Tool steps are not reconstructed — the
 * kept conversation holds their results, not their call ids — so a
 * seeded context is words only, exactly what the model saw when the
 * panel still carried the history. A transcript opens with the person:
 * leading assistant turns (an answer kept without its question) drop.
 * In a chat with several Agents, `self` is who is about to speak: what the
 * others answered comes as their words, never as its own.
 */
export function seedMessagesFromPanel(messages: PanelMessage[], self?: string): Msg[] {
  const seeded: Msg[] = [];
  for (const m of messages) {
    if (m.role === "user") {
      const names = (Array.isArray(m.attachments) ? m.attachments : [])
        .map((f) => (f as { name?: unknown } | null)?.name)
        .filter((n): n is string => typeof n === "string" && !!n);
      const text = m.content || (names.length ? `添付ファイル: ${names.join("、")}` : "");
      if (text) seeded.push({ role: "user", content: text });
    } else if (m.role === "assistant") {
      if (!m.content?.trim()) continue;
      if (self && m.ai && m.ai.definitionId !== self) {
        seeded.push({ role: "user", content: `${TEAM_MARK}\n「${m.ai.name.replace(/\s+/g, " ").trim()}」の返答:\n${m.content}\n</team-turn>` });
      } else seeded.push({ role: "assistant", content: [{ type: "text", text: m.content }] });
    }
  }
  while (seeded.length && seeded[0].role === "assistant") seeded.shift();
  return seeded;
}
