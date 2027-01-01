'use client';

import { formatError } from '@/Function/shared/formatError';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { resyncAfterAgentWork } from '@/Function/sync/resync';
import { onRunPing, userStreamJoined } from '@/Function/sync/userStream';
import { translate } from '@/Function/i18n/I18nProvider';
import {
  decideAgentActionById, fetchAgentActionById, fetchAgentRunState, fetchAgentRunSteps, fetchLatestMessageStepIdx,
  fetchOpenCopilotRun, insertCopilotRun, retireCopilotRun, sendCopilotMessage,
  type CopilotRunRef,
} from './agentData';
import {
  dequeueMessage, enqueueMessage, findPendingApproval, readQueuedList, removeQueuedAt,
  routeComposerSubmit, shouldDrainQueuedMessage, writeQueuedList,
  type QueuedCopilotMessage,
} from './copilotQueue';
import type { ChatEffortLevel, ChatModelId } from './claySettings';
import type { ChatTurnUsage } from './chatMeter';
import type { ChatRef } from './composerTriggers';
import { AWAITING_RUNS_POLL_MS, AWAITING_RUNS_WATCH_MAX_MS, awaitingRunsNext, latestMessageStepIdx, nextPollDelayMs } from './copilotLiveSync';
import { liveTurnFromSteps, withStoppedTurn, type TurnBlock } from './copilotSteps';
import { runStopOf, type RunStop } from './runStop';

// ──────────────────────────────────────────────────────────────────────────
// Shape of a Copilot conversation turn.
//
// `user` messages are plain text. `assistant` messages collect:
//   - text — the answer's prose
//   - toolEvents — chronological log of tool_use → tool_result pairs the
//     model invoked while answering. Surfacing these in the UI is what lets
//     the user see "the Copilot ran listElements and got 12 rows", which is
//     the whole point of an explainable Copilot.
// ──────────────────────────────────────────────────────────────────────────

/** One entity a turn created in Clayware, as the server recorded it
 *  (createdEntities.ts): a snapshot as created — title, and for an
 *  Element its display_id and status at birth. The card reads the row
 *  live by id; this is its fallback while that read loads, and its
 *  text if the row has since been deleted. */
export interface CreatedEntity {
  kind: 'element' | 'object' | 'strategy' | 'pull_request' | 'file';
  id: string;
  title: string;
  displayId?: string;
  status?: string;
  objectId?: string;
  /** A pull request's own facts (coding capability PR3): its id is
   *  the code_changes row's — the durable record whose state the
   *  card re-reads live — and these are the snapshot the card falls
   *  back to while that read loads. */
  url?: string;
  repo?: string;
  number?: number;
  state?: string;
  /** A created file's metadata snapshot (CUX-16). */
  mimeType?: string;
  sizeBytes?: number;
  ownerKind?: string;
  ownerId?: string;
}

export interface DeletedBatch {
  /** element_deletions.id rows in parent-first restore order (G2). */
  deletionIds: string[];
  count: number;
  /** True when deleted via deleteObject (restores as personal Elements). */
  asPersonal?: boolean;
  /** Up to a few deleted Element titles as display context. */
  titles?: string[];
}

export interface ToolEvent {
  name: string;
  input?: Record<string, unknown>;
  /** Filled in when the matching tool_result event arrives. */
  result?: { ok: boolean; rows?: number; error?: string };
  /** What this call created in Clayware (creation tools only), drawn as
   *  cards under the answer. Kept inside toolEvents, so the kept
   *  conversation carries it whole with no extra whitelist entry. */
  created?: CreatedEntity[];
  /** Undoable Element deletions from a delete-family call (G2). */
  deleted?: DeletedBatch;
}

/** One call on an approval card, as the function described it: the same
 *  display contract as a run's approval card. */
export interface CopilotApprovalCall {
  id: string;
  name: string;
  input: Record<string, unknown>;
  display: {
    integration: string;
    operation: string;
    destination: string;
    detail: string | null;
    effect: 'read' | 'write';
    critical: string | null;
    rememberable: boolean;
    /** Display v2: the action sentence, its labeled fields, its content
     *  preview, and why the call is asked about — absent on cards the
     *  engine persisted before presentation data. */
    title?: string;
    fields?: { label: string; value: string }[];
    preview?: string | null;
    askReason?: string | null;
  };
}

/**
 * Integration writes the approval policy held, waiting for the person's
 * decision on a card in this chat. Nothing has run. Approving runs exactly
 * these calls with exactly this input (inputHash binds them); denying runs
 * nothing.
 *
 * A card with a runId/actionId is persisted: it is an agent_actions row on
 * the session's run, decidable here or in the Inbox, by the person
 * who started the conversation, whenever they decide — the decision goes
 * through the engine, the paused turn resumes, and what it goes on to say
 * is appended to the kept conversation. Left undecided it lapses after
 * seven days ('expired'). A card without them predates persisted
 * approvals: it is decided in this chat only, and approving can no longer
 * run it.
 */
export interface CopilotApproval {
  calls: CopilotApprovalCall[];
  inputHash: string;
  status: 'pending' | 'executing' | 'executed' | 'denied' | 'failed' | 'expired';
  /** The run and action this card is decided through, when persisted. */
  runId?: string;
  actionId?: string;
  /** What each call answered, once approval ran it. */
  results?: { name: string; ok: boolean; content: string }[];
}

/** A finished turn: done, and any step still waiting for its result marked
 *  as not run — the turn has ended, so no result is coming and the step
 *  should stop reading as in progress. Steps whose calls are waiting on an
 *  approval card say so instead: they are held, not skipped. */
function settle(message: CopilotMessage): CopilotMessage {
  const waiting = new Map<string, number>();
  for (const a of message.approvals ?? []) {
    if (a.status !== 'pending') continue;
    for (const c of a.calls) waiting.set(c.name, (waiting.get(c.name) ?? 0) + 1);
  }
  const events = message.toolEvents?.map((e) => {
    if (e.result) return e;
    const held = waiting.get(e.name) ?? 0;
    if (held > 0) {
      waiting.set(e.name, held - 1);
      return { ...e, result: { ok: false, error: translate('Awaiting approval') } };
    }
    return { ...e, result: { ok: false, error: translate('Not run') } };
  });
  return { ...message, done: true, ...(events ? { toolEvents: events } : {}) };
}

/** A file handed to the AI with a question. A PDF or a picture travels
 *  as base64; Markdown, text, CSV, JSON and the words taken out of an
 *  Office file as their text. A kept conversation keeps only the name:
 *  `data` is absent there, and the file is not sent again. */
export interface CopilotAttachment {
  name: string;
  mediaType: 'application/pdf' | 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp'
    | 'text/plain' | 'text/markdown' | 'text/csv' | 'text/tab-separated-values' | 'application/json';
  data?: string;
  /** Anthropic Files API file_id persisted on uploaded PDFs (CUX-17). */
  fileId?: string;
}

/** A connection the assistant proposed (propose_connection), kept with
 *  the message — the card the person connects from (ConnectRequestCard),
 *  rendered under the turn that proposed it. */
export interface CopilotConnectionProposal {
  names: string[];
  waitingFor: string;
}

/** A credential capture the turn's proposal created (secure-login
 *  PR2), kept with the message — the card the person enters the
 *  credential from (CredentialRequestCard). Only the request id and
 *  display data: the card re-reads the request row live, and a value
 *  exists in no message by construction. */
export interface CopilotCredentialAsk {
  requestId: string;
  label: string;
  waitingFor: string;
}

/** A question ticket filed by `ask_question` during a chat turn (CUX-05). */
export interface ChatQuestionRef {
  ticketId: string;
}

/** One step of a turn's declared task plan (`record_plan`, CUX-06). */
export interface ChatPlanStep {
  title: string;
  status: 'todo' | 'in_progress' | 'done';
}

/** A run-start proposal made by `propose_run_start` during a chat turn (CUX-08). */
export interface ChatStartProposal {
  elementIds: string[];
  titles: string[];
}

export interface CopilotMessage {
  role: 'user' | 'assistant';
  content: string;
  /** Files sent with a user turn. */
  attachments?: CopilotAttachment[];
  /** Tool-use timeline for assistant turns (one entry per tool call). */
  toolEvents?: ToolEvent[];
  /** Integration writes held for the person's decision on a card. */
  approvals?: CopilotApproval[];
  /** Delegated child runs this message is awaiting via awaitRuns (D4). */
  waitingRuns?: { runId: string; elementId?: string | null; title?: string | null; status?: string }[];
  /** Question tickets filed on this turn (CUX-05). */
  questions?: ChatQuestionRef[];
  /** Latest task plan declared on this turn (CUX-06). */
  plan?: ChatPlanStep[];
  /** Run-start proposals made on this turn (CUX-08). */
  startRequests?: ChatStartProposal[];
  /** Connection proposals made on this turn — cards the person acts on. */
  connections?: CopilotConnectionProposal[];
  /** Credential capture asks created on this turn — cards the person answers. */
  credentials?: CopilotCredentialAsk[];
  /** Person-chosen chart colors on this answer, by chart ordinal within
   *  the message, then by series key (pie: by row name). Hex strings.
   *  An annotation on the kept message — never part of `content`, so
   *  what the AI wrote, and what the model later reads, is unchanged. */
  chartColors?: Record<number, Record<string, string>>;
  /** The turn was stopped by its person: the words and steps stand as
   *  they were when the stop landed, and the view captions the turn
   *  stopped. A field beside the words, never part of `content`, so
   *  what the AI wrote, and what the model later reads, is unchanged. */
  stopped?: boolean;
  /** True once the turn for this assistant message has finished. */
  done?: boolean;
  /** When the turn was sent or began (ms). */
  at?: number;
  /** Live progress note from thinking.display:'updates' while streaming (CUX-07). */
  progress?: string | null;
  /** While the turn runs: its words and tool calls in the order they came,
   *  so the view can show what the Agent said between its calls. Not kept. */
  timeline?: TurnBlock[];
  /** Context & cost snapshot from the turn's last call (CUX-11 / chat-context-meter). */
  usage?: ChatTurnUsage;
  /** Effort level requested for this turn (CUX-10 / chat-effort-toggle). */
  effort?: ChatEffortLevel;
  /** Web search / fetch sources consulted during this turn (CUX-14). */
  sources?: { url: string; host: string; title?: string; pageAge?: string; cited?: true }[];
  /** Explicit @mention / /harness references attached to a user message (CUX-12 / CUX-13). */
  refs?: ChatRef[];
  /** Who answered, as they stood when they answered: the AI
   *  definition, its revision, and that revision's face and name.
   *  Editing an AI never rewrites what it said before. */
  ai?: { definitionId: string; revisionId: string; revision: number; name: string; avatarUrl?: string | null; avatarColor?: string | null; runId: string };
}

export type CopilotAiAttribution = NonNullable<CopilotMessage['ai']>;

/** Pure. One kept answer's AI, checked before it is believed: the
 *  record is jsonb, and a malformed or partial attribution shows as
 *  none — the same honest blank an answer kept before AIs existed
 *  carries, never a face guessed from the conversation's current AI. */
export function parseAiAttribution(value: unknown): CopilotAiAttribution | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const v = value as Record<string, unknown>;
  const text = (k: string) => (typeof v[k] === 'string' && v[k] ? v[k] as string : null);
  const definitionId = text('definitionId');
  const revisionId = text('revisionId');
  const name = text('name');
  const runId = text('runId');
  if (!definitionId || !revisionId || !name || !runId) return undefined;
  if (typeof v.revision !== 'number' || !Number.isInteger(v.revision) || v.revision < 1) return undefined;
  return {
    definitionId, revisionId, revision: v.revision, name, runId,
    avatarUrl: text('avatarUrl'), avatarColor: text('avatarColor'),
  };
}

/** Pure. Whose turn the latest 'message' step began, when an Agent handed it
 *  on (chatTeam.ts); null for a turn a person's message began. */
export function handedTurnOf(steps: readonly { type: string; detail?: string | null }[]): { ai?: CopilotAiAttribution } | null {
  const step = steps.filter((s) => s.type === 'message').pop();
  if (!step?.detail?.startsWith('{"team":')) return null;
  try { return { ai: parseAiAttribution((JSON.parse(step.detail) as { team?: unknown }).team) }; } catch { return null; }
}

/** Pure. A kept conversation with every attribution checked: an
 *  answer keeps only a whole one, and the person's own words never
 *  carry an AI's name. Everything else stands as kept. */
export function withCheckedAttribution(messages: readonly CopilotMessage[]): CopilotMessage[] {
  return messages.map((m) => {
    const ai = m.role === 'assistant' ? parseAiAttribution(m.ai) : undefined;
    const rest = { ...m };
    delete rest.ai;
    return ai ? { ...rest, ai } : rest;
  });
}

export interface CopilotContext {
  viewLabel?: string;
  elementId?: string;
  objectId?: string;
  /** The Space a Space-wide tool should read. */
  spaceId?: string;
  /** The person's business date (local), so date-based tools agree with the UI. */
  today?: string;
}

/** What the panel is speaking to, when it is not the conversation: the open
 *  deck (a body swap — the deck's own assistant). */
export type CopilotSubject = { kind: 'slides' } | null;

/** Pure. The context one send carries: the Space and the person's business
 *  date. The screen they have open is not part of it: a conversation is
 *  about what is said in it. */
export function buildCopilotContext(input: { spaceId?: string | null; today: string }): CopilotContext {
  return { viewLabel: 'Clayware', spaceId: input.spaceId ?? undefined, today: input.today };
}

/** Pure. A kept conversation's title: the start of its first question,
 *  whitespace folded, capped at 80 characters. A question sent with only
 *  a file takes the file's name; a conversation with no question yet
 *  stays untitled (''). */
export function copilotTitleOf(messages: readonly CopilotMessage[]): string {
  const first = messages.find((m) => m.role === 'user');
  return (first?.content || first?.attachments?.[0]?.name || '').replace(/\s+/g, ' ').trim().slice(0, 80);
}

/** Pure. The kept shape of the shown conversation: a file's contents are
 *  never kept (only its name), and a turn's bookkeeping (done, at) is the
 *  panel's own, not the record's. Used when the person cuts a
 *  conversation back — the one write of messages that stays theirs. */
export function toKeptMessages(messages: readonly CopilotMessage[]): CopilotMessage[] {
  return messages.map(({
    role, content, toolEvents, attachments, approvals, connections, credentials,
    questions, plan, startRequests, waitingRuns, chartColors, stopped, usage, effort, sources, refs, ai,
  }) => ({
    role, content,
    ...(toolEvents?.length ? { toolEvents } : {}),
    ...(approvals?.length ? { approvals } : {}),
    ...(connections?.length ? { connections } : {}),
    ...(credentials?.length ? { credentials } : {}),
    ...(questions?.length ? { questions } : {}),
    ...(plan?.length ? { plan } : {}),
    ...(startRequests?.length ? { startRequests } : {}),
    ...(waitingRuns?.length ? { waitingRuns } : {}),
    ...(usage ? { usage } : {}),
    ...(effort ? { effort } : {}),
    ...(sources?.length ? { sources } : {}),
    ...(refs?.length ? { refs } : {}),
    ...(role === 'assistant' && parseAiAttribution(ai) ? { ai: parseAiAttribution(ai) } : {}),
    // A stopped turn's mark is part of its record, like its words:
    // without this line the next edit/retry would silently un-stop it.
    ...(stopped ? { stopped: true } : {}),
    // A person's chart colors are theirs like the cut itself: without
    // this line the next edit/retry would silently strip them.
    ...(chartColors && Object.keys(chartColors).length ? { chartColors } : {}),
    ...(attachments?.length
      ? { attachments: attachments.map(({ name, mediaType, fileId }) => ({ name, mediaType, ...(fileId ? { fileId } : {}) })) }
      : {}),
  }));
}

interface SendOptions {
  context?: CopilotContext;
  attachments?: CopilotAttachment[];
  model?: ChatModelId;
  effort?: ChatEffortLevel;
  rewindTo?: number;
  refs?: ChatRef[];
}

export interface CopilotHookOptions {
  /** The kept conversation this chat is showing, when it has one: sends
   *  run on that session. */
  getSessionId?: () => string | null;
  /** Ensures the kept conversation's row for a first send (the library's
   *  insert, in the provider's Space and starting folder). Without a
   *  provider the hook makes the row itself — in the send's Space, or
   *  personal (no Space) when the send has none. */
  ensureSession?: () => Promise<string | null>;
  /** The conversation anchored on a session (a first send made its row):
   *  adopt its id, so the kept conversation and its run stay one. */
  onSessionId?: (id: string) => void;
  /** Re-reads the kept conversation, so what shows is the server's
   *  record. False when there is nothing to re-read. */
  reloadSession?: () => Promise<boolean>;
  /** Writes back a conversation the person cut back (an edit, a
   *  retry), in its kept shape (toKeptMessages): from the cut on, the
   *  record is theirs to rewrite — the turns themselves are the
   *  engine's to write. Without a provider the hook writes its own
   *  session's row. */
  onTruncate?: (kept: CopilotMessage[]) => Promise<void>;
  /** Writes back the conversation with one message's annotation
   *  patched (a person's chart colors) — the whole array, as the
   *  record is one jsonb value; the implementer applies
   *  toKeptMessages, as onTruncate's does. Without a provider the
   *  hook writes its own session's row. */
  onPatchMessages?: (messages: CopilotMessage[]) => Promise<void>;
}

/** Following a turn gives up after this long and settles what it has;
 *  the turn itself goes on server-side either way. */
const FOLLOW_MAX_POLLS = 600;
/** Maximum time the client waits for the server to finish saving the stopped
 *  assistant message after Stop is clicked (CUX-02). */
const STOP_WAIT_MS = 10_000;
const STOP_POLL_MS = 500;

/** Pure. Whether opening a session with this open run should attach to its live stream (CUX-01). */
export function shouldAttachOpenRun(run: { status?: string | null } | null | undefined): boolean {
  return !!run && (run.status === 'queued' || run.status === 'running');
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Drives a Copilot conversation on its session's run (the Agent): a send
 * ensures the session and its open run, posts the message to the
 * engine, and follows the run — its steps for the live turn, the kept
 * conversation (ai_sessions.messages) for the settled one. The
 * conversation lives here while it is open; CopilotProvider keeps it.
 */
export function useClaywareCopilot(options: CopilotHookOptions = {}) {
  const [messages, setMessages] = useState<CopilotMessage[]>([]);
  const [streaming, setStreaming] = useState(false);
  /** True while waiting for a Stop click to settle on the server (CUX-02). */
  const [stopping, setStopping] = useState(false);
  /** Queued next messages entered while a turn is streaming (G13 / CUX-04 Stage 1, up to 5). */
  const [queuedMessages, setQueuedMessagesState] = useState<QueuedCopilotMessage[]>([]);
  const queuedMessage = queuedMessages[0] ?? null;
  /** Active or most recent run id for this session, for audit inspection (G8). */
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Why the latest question went unanswered, until the next send. */
  const [stop, setStop] = useState<RunStop | null>(null);
  const optionsRef = useRef(options);
  useEffect(() => { optionsRef.current = options; });
  /** The shown conversation, readable outside render — a chart-color
   *  patch computes the next array from it (and updates it in step,
   *  so two picks in quick succession compose). */
  const messagesRef = useRef<CopilotMessage[]>([]);
  useEffect(() => { messagesRef.current = messages; }, [messages]);
  const queuedRef = useRef<QueuedCopilotMessage[]>([]);
  const lastSendOptsRef = useRef<SendOptions>({});
  /** The session this hook made itself, when no provider keeps it. */
  const ownSessionRef = useRef<string | null>(null);
  /** The run the current turn is on, for the stop button. */
  const runIdRef = useRef<string | null>(null);
  const setRunId = useCallback((id: string | null) => {
    runIdRef.current = id;
    setActiveRunId(id);
  }, []);
  const sessionIdNow = useCallback(() => optionsRef.current.getSessionId?.() ?? ownSessionRef.current, []);
  const setQueuedList = useCallback((next: QueuedCopilotMessage[], sid?: string | null) => {
    queuedRef.current = next;
    setQueuedMessagesState(next);
    writeQueuedList(sid !== undefined ? sid : sessionIdNow(), next);
  }, [sessionIdNow]);
  const pushQueued = useCallback((text: string, sid?: string | null) => {
    const next = enqueueMessage(queuedRef.current, text, Date.now());
    setQueuedList(next, sid);
  }, [setQueuedList]);
  const removeQueued = useCallback((index: number) => {
    setQueuedList(removeQueuedAt(queuedRef.current, index));
  }, [setQueuedList]);
  const clearQueued = useCallback(() => {
    setQueuedList([]);
  }, [setQueuedList]);
  /** Retires the session's open run so the next send starts fresh —
   *  what switching AI needs, since a run pins its model, its frozen
   *  prefix and its permissions. False while a turn is in flight or
   *  waiting on a person: the switch waits for the turn to end. The
   *  run is read from the database, not this window's memory, so a
   *  conversation another window drove retires all the same. */
  const retireActiveRun = useCallback(async (): Promise<boolean> => {
    const sessionId = sessionIdNow();
    const run = sessionId ? await fetchOpenCopilotRun(sessionId).catch(() => null) : null;
    if (!run) { setRunId(null); return true; }
    if (run.status === 'running' || run.status === 'awaiting_approval' || run.status === 'awaiting_runs') return false;
    setRunId(null);
    await retireCopilotRun(run.id);
    return true;
  }, [setRunId, sessionIdNow]);
  const pendingApproval = useMemo(() => findPendingApproval(messages), [messages]);
  /** Bumped whenever the shown conversation is replaced or cut back:
   *  a follow loop from before the change stops following. */
  const followGenRef = useRef(0);
  /** A cut-back's retiring of the old run, awaited by the next send so
   *  it cannot land on the run being retired. */
  const rewriteRef = useRef<Promise<void>>(Promise.resolve());
  /** A Stop click's settle wait, awaited by the next send so a new question
   *  never races the server's stoppedAssistantMessage write (CUX-02). */
  const stoppingRef = useRef<Promise<void>>(Promise.resolve());

  const settleLast = useCallback(() => {
    setMessages((prev) => {
      const next = prev.slice();
      const last = next[next.length - 1];
      if (last && last.role === 'assistant' && !last.done) next[next.length - 1] = settle(last);
      return next;
    });
  }, []);

  const reset = useCallback(() => {
    followGenRef.current++;
    setRunId(null);
    ownSessionRef.current = null;
    setQueuedList([], null);
    setMessages([]);
    setError(null);
    setStop(null);
    setStreaming(false);
    setStopping(false);
  }, [setRunId, setQueuedList]);

  /** Shows a kept conversation, to go on from where it stopped. */
  const load = useCallback((kept: CopilotMessage[]) => {
    followGenRef.current++;
    setRunId(null);
    setMessages(withCheckedAttribution(kept).map((m) => ({ ...m, done: true })));
    setError(null);
    setStop(null);
    setStreaming(false);
    setStopping(false);
  }, [setRunId]);

  /** Stops following the turn without stopping it — a view going away.
   *  The turn finishes on the server and lands in the kept conversation. */
  const detach = useCallback(() => {
    followGenRef.current++;
    setStreaming(false);
    setStopping(false);
  }, []);

  /** The conversation's row for a send: the provider's when it keeps
   *  one, else a row this hook makes — in the send's Space, or personal
   *  when the send has no Space (a profile chat). */
  const ensureSessionId = useCallback(async (spaceId: string | null): Promise<string | null> => {
    const existing = sessionIdNow();
    if (existing) return existing;
    let id = await (optionsRef.current.ensureSession?.().catch(() => null) ?? Promise.resolve(null));
    if (!id) {
      const { data, error: insertError } = await supabase.from('ai_sessions')
        .insert({ activity_space_id: spaceId, title: '', messages: [] })
        .select('id').single();
      if (!insertError && data) id = (data as { id: string }).id;
    }
    if (id) {
      ownSessionRef.current = id;
      optionsRef.current.onSessionId?.(id);
    }
    return id;
  }, [sessionIdNow]);

  /** Re-reads the kept conversation into the display: the provider's
   *  reload when it keeps the library, else this hook's own session row. */
  const reloadKept = useCallback(async (sessionId: string | null): Promise<boolean> => {
    if (optionsRef.current.reloadSession) {
      return optionsRef.current.reloadSession().catch(() => false);
    }
    if (!sessionId) return false;
    const { data } = await supabase.from('ai_sessions').select('messages').eq('id', sessionId).maybeSingle();
    if (!data || !Array.isArray(data.messages)) return false;
    load(data.messages as CopilotMessage[]);
    return true;
  }, [load]);

  /** Stops the turn on the server and waits up to 10s for the engine to
   *  persist its stoppedAssistantMessage before unlocking the next send (CUX-02). */
  const cancel = useCallback(() => {
    const gen = ++followGenRef.current;
    const runId = runIdRef.current;
    const sessionId = sessionIdNow();
    if (!runId) {
      setStreaming(false);
      settleLast();
      return;
    }
    setStopping(true);
    // The turn as it stands on screen, kept in case the record has not
    // landed it by the time the wait ends.
    const shown = messagesRef.current[messagesRef.current.length - 1];
    const partial = shown?.role === 'assistant' && !shown.done ? shown : null;
    const wait = (async () => {
      await retireCopilotRun(runId).catch(() => undefined);
      const deadline = Date.now() + STOP_WAIT_MS;
      while (Date.now() < deadline && followGenRef.current === gen) {
        const state = await fetchAgentRunState(runId).catch(() => null);
        if (state && state.status !== 'running' && state.status !== 'queued') {
          // Give the driver a brief moment to land its final session message write.
          await sleep(STOP_POLL_MS);
          break;
        }
        await sleep(STOP_POLL_MS);
      }
      if (followGenRef.current !== gen) return;
      const reloaded = await reloadKept(sessionId);
      if (reloaded) setMessages((prev) => withStoppedTurn(prev, partial));
      else {
        setMessages((prev) => {
          const last = prev[prev.length - 1];
          const head = last?.role === 'assistant' && !last.done ? prev.slice(0, -1) : prev;
          return withStoppedTurn(head, partial ?? (last?.role === 'assistant' && !last.done ? last : null));
        });
      }
      if (followGenRef.current === gen) {
        setStopping(false);
        setStreaming(false);
      }
    })();
    stoppingRef.current = wait;
  }, [sessionIdNow, reloadKept, settleLast]);

  const decideApprovalRef = useRef<((approval: CopilotApproval, approve: boolean, opts?: { note?: string; remember?: string[] }) => Promise<void>) | null>(null);
  const sendRef = useRef<((text: string, opts?: SendOptions) => Promise<void>) | null>(null);
  const watchAwaitingRef = useRef<((runId: string, sessionId: string, gen: number) => Promise<void>) | null>(null);

  /** Follows a running or queued run until it rests, updating the live
   *  assistant bubble from its steps and reloading the kept record on rest (CUX-01 / CUX-21).
   *  Wakes on the run's pings (Function/sync/userStream.ts) and relaxes
   *  polling to a 5s fallback while the user's channel is joined. */
  const follow = useCallback(async (runId: string, sessionId: string, gen: number, fromIdx = 0, priorMessageIdx: number | null = null) => {
    let rest: Awaited<ReturnType<typeof fetchAgentRunState>> = null;
    let live: ReturnType<typeof liveTurnFromSteps> | null = null;
    let wakeResolve: (() => void) | null = null;
    const wake = () => {
      const r = wakeResolve;
      wakeResolve = null;
      r?.();
    };
    const waitSignal = (ms: number) => new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        if (wakeResolve === done) wakeResolve = null;
        resolve();
      }, ms);
      const done = () => {
        clearTimeout(timer);
        resolve();
      };
      wakeResolve = done;
    });

    const stopListening = onRunPing(runId, wake);

    // A woken turn has no message step of its own: its steps start after
    // the ones the turn before it wrote, so the bubble draws only them.
    let msgCursorIdx = fromIdx;
    // The handed turn now on screen (a chat with several Agents).
    let handedIdx = -1;
    try {
      for (let i = 0; i < FOLLOW_MAX_POLLS; i++) {
        await waitSignal(nextPollDelayMs(userStreamJoined()));
        if (followGenRef.current !== gen) return;
        const state = await fetchAgentRunState(runId).catch(() => null);
        if (followGenRef.current !== gen) return;
        if (state && state.status !== 'running' && state.status !== 'queued') { rest = state; break; }
        const steps = await fetchAgentRunSteps(runId, msgCursorIdx).catch(() => null);
        if (followGenRef.current !== gen || !steps) continue;
        const latestMsgIdx = latestMessageStepIdx(steps);
        // Just after a send the run still holds only the turn before it:
        // its words are not this turn's, so nothing is drawn until the new
        // turn's own message step is written.
        if (priorMessageIdx !== null && latestMsgIdx <= priorMessageIdx) continue;
        if (latestMsgIdx > msgCursorIdx) msgCursorIdx = latestMsgIdx;
        const turn = liveTurnFromSteps(steps);
        live = turn;
        // One Agent handed on to another: what the one before said is kept
        // by now, and the next answers under its own name.
        const handed = latestMsgIdx !== handedIdx ? handedTurnOf(steps) : null;
        if (handed) {
          const { data } = await supabase.from('ai_sessions').select('messages').eq('id', sessionId).maybeSingle();
          if (followGenRef.current !== gen) return;
          if (data && Array.isArray(data.messages)) {
            handedIdx = latestMsgIdx;
            setMessages([
              ...withCheckedAttribution(data.messages as CopilotMessage[]).map((m) => ({ ...m, done: true })),
              { role: 'assistant', content: '', toolEvents: [], done: false, at: Date.now(), ...(handed.ai ? { ai: handed.ai } : {}) },
            ]);
          }
        }
        setMessages((prev) => {
          const next = prev.slice();
          const last = next[next.length - 1];
          if (last && last.role === 'assistant' && !last.done) {
            next[next.length - 1] = {
              ...last,
              content: turn.content,
              toolEvents: turn.toolEvents,
              progress: turn.progress,
              timeline: turn.timeline,
              ...(turn.connections.length ? { connections: turn.connections } : {}),
              ...(turn.credentials.length ? { credentials: turn.credentials } : {}),
              ...(turn.plan?.length ? { plan: turn.plan } : {}),
              ...(turn.questions.length ? { questions: turn.questions } : {}),
              ...(turn.startRequests.length ? { startRequests: turn.startRequests } : {}),
            };
          }
          return next;
        });
      }
    } finally {
      stopListening();
      // What the Agent wrote may sit in tables the screen does not follow live (a
      // Portfolio, its links, files): the screen reads again — also when the
      // turn was stopped or left part-way.
      resyncAfterAgentWork();
    }
    if (followGenRef.current !== gen) return;
    const reloaded = await reloadKept(sessionId);
    if (!reloaded) settleLast();
    if (sessionIdNow() !== sessionId) return;
    setRunId(runId);
    // A turn that rested waiting on its delegated runs goes on without the
    // person: the tick wakes it when they settle, and the screen keeps
    // watching so the Agent's report shows without reopening the conversation.
    // Re-reading the kept conversation (load) moved the follow generation
    // on, so the watch takes the current one: a later send, stop or switch
    // moves it again and ends the watch.
    if (rest?.status === 'awaiting_runs') void watchAwaitingRef.current?.(runId, sessionId, followGenRef.current);
    const stopped = runStopOf(rest);
    if (stopped) {
      const partial = live;
      if (reloaded && partial && (partial.content || partial.toolEvents.length)) {
        setMessages((prev) => (prev[prev.length - 1]?.role === 'user'
          ? [...prev, settle({ role: 'assistant', content: partial.content, toolEvents: partial.toolEvents, at: Date.now() })]
          : prev));
      }
      setStop(stopped);
    }
    if (followGenRef.current === gen) {
      setStreaming(false);
      // G13 / CUX-04: drain next queued message automatically ONLY when the run rested cleanly in awaiting_input.
      const { next: queued, rest: remaining } = dequeueMessage(queuedRef.current);
      if (queued && shouldDrainQueuedMessage(rest?.status)) {
        setQueuedList(remaining, sessionId);
        window.setTimeout(() => {
          void sendRef.current?.(queued.text, lastSendOptsRef.current);
        }, 0);
      }
    }
  }, [reloadKept, settleLast, sessionIdNow, setRunId, setQueuedList]);

  /** Watches a conversation resting in `awaiting_runs` until the tick wakes
   *  it, then follows the woken turn like any other — or, if the turn ran
   *  between two looks, reads the kept conversation. Ends when the person
   *  sends, stops or opens another conversation (the follow generation). */
  const watchAwaitingRuns = useCallback(async (runId: string, sessionId: string, gen: number) => {
    let wakeResolve: (() => void) | null = null;
    const stopListening = onRunPing(runId, () => {
      const r = wakeResolve;
      wakeResolve = null;
      r?.();
    });
    const until = Date.now() + AWAITING_RUNS_WATCH_MAX_MS;
    let next: ReturnType<typeof awaitingRunsNext> = 'keep';
    let restedAt = 0;
    try {
      while (Date.now() < until) {
        if (followGenRef.current !== gen || sessionIdNow() !== sessionId) return;
        const state = await fetchAgentRunState(runId).catch(() => null);
        if (followGenRef.current !== gen || sessionIdNow() !== sessionId) return;
        next = awaitingRunsNext(state?.status);
        if (next !== 'keep') break;
        if (state) restedAt = state.stepCount;
        await new Promise<void>((resolve) => {
          const timer = setTimeout(() => { wakeResolve = null; resolve(); }, AWAITING_RUNS_POLL_MS);
          wakeResolve = () => { clearTimeout(timer); resolve(); };
        });
      }
    } finally {
      stopListening();
    }
    if (next === 'follow') {
      setStop(null);
      setStreaming(true);
      setMessages((prev) => {
        const last = prev[prev.length - 1];
        if (last && last.role === 'assistant' && !last.done) return prev;
        return [...prev, { role: 'assistant', content: '', toolEvents: [], done: false, at: Date.now() }];
      });
      await follow(runId, sessionId, gen, restedAt);
    } else if (next === 'reload') {
      await reloadKept(sessionId);
    }
  }, [follow, reloadKept, sessionIdNow]);
  useEffect(() => { watchAwaitingRef.current = watchAwaitingRuns; }, [watchAwaitingRuns]);

  /**
   * Cuts the conversation back to `kept` — for an edit or a retry. The
   * display and the kept record are cut together, and the session's
   * run is retired: the next send starts a fresh run, seeded from the
   * cut conversation, so the model's context and what the person
   * sees agree. Returns when the retiring has landed.
   */
  const cutBack = useCallback(async (kept: CopilotMessage[]) => {
    followGenRef.current++;
    const runId = runIdRef.current;
    setRunId(null);
    if (runId) await retireCopilotRun(runId).catch(() => undefined);
    const sessionId = sessionIdNow();
    if (!sessionId) return;
    if (optionsRef.current.onTruncate) {
      await optionsRef.current.onTruncate(kept).catch(() => undefined);
    } else {
      await supabase.from('ai_sessions')
        .update({ messages: toKeptMessages(kept), updated_at: new Date().toISOString() })
        .eq('id', sessionId)
        .then(() => undefined, () => undefined);
    }
  }, [sessionIdNow, setRunId]);

  const send = useCallback(async (text: string, opts: SendOptions = {}) => {
    const trimmed = text.trim();
    const files = opts.attachments ?? [];
    const route = routeComposerSubmit({
      streaming,
      stopping,
      pendingApproval: findPendingApproval(messagesRef.current),
      text: trimmed,
      hasAttachments: files.length > 0,
    });
    if (route.action === 'noop') return;
    lastSendOptsRef.current = opts;
    if (route.action === 'queue') {
      pushQueued(route.text);
      return;
    }
    if (route.action === 'decline_approval') {
      // G13: typing while an approval card is pending declines with note (never auto-approves).
      setError(null);
      setMessages((prev) => [...prev, { role: 'user', content: route.note, at: Date.now() }]);
      await decideApprovalRef.current?.(route.approval, false, { note: route.note });
      return;
    }

    setError(null);
    setStop(null);
    // A cut-back or Stop still retiring its run settles first: the send must
    // not land on the run being retired or race stoppedAssistantMessage.
    await rewriteRef.current;
    await stoppingRef.current;

    // The session and its open run come first: a conversation waiting
    // on an approval, or one another window is driving, refuses here —
    // before anything is shown as sent.
    let sessionId: string | null = null;
    let run: CopilotRunRef | null = null;
    try {
      sessionId = await ensureSessionId(opts.context?.spaceId ?? null);
      if (!sessionId) throw new Error(translate('Could not start the conversation.'));
      run = await fetchOpenCopilotRun(sessionId) ?? await insertCopilotRun(sessionId);
      if (!run) throw new Error(translate('Could not start the conversation.'));
    } catch (e) {
      setError(formatError(e));
      return;
    }
    if (run.status === 'awaiting_approval') {
      const card = findPendingApproval(messagesRef.current);
      if (card && trimmed) {
        setMessages((prev) => [...prev, { role: 'user', content: trimmed, at: Date.now() }]);
        await decideApprovalRef.current?.(card, false, { note: trimmed });
        return;
      }
      setError(translate('There is an operation waiting for approval. Decide on the approval card to continue.'));
      return;
    }
    if (run.status === 'running') {
      if (trimmed) {
        pushQueued(trimmed, sessionId);
        return;
      }
      setError(translate('The previous answer is still being written. Wait a moment and send again.'));
      return;
    }
    // A 'queued' run is one never claimed — this window's fresh run, or
    // one a failed send left behind: posting the message is what it
    // waits for, and the engine's claim settles any race for it.

    setRunId(run.id);
    // Push the user turn + the empty assistant turn the follow fills.
    setMessages((prev) => [
      ...prev,
      {
        role: 'user',
        content: trimmed,
        at: Date.now(),
        ...(files.length ? { attachments: files } : {}),
        ...(opts.refs?.length ? { refs: opts.refs } : {}),
      },
      { role: 'assistant', content: '', toolEvents: [], done: false, at: Date.now() },
    ]);
    setStreaming(true);
    const gen = ++followGenRef.current;
    // Where the turn before this one ends: the live view starts after it.
    const priorMessageIdx = await fetchLatestMessageStepIdx(run.id).catch(() => null);

    try {
      await sendCopilotMessage(run.id, {
        message: trimmed,
        context: opts.context ?? {},
        attachments: files
          .filter((f) => f.data || f.fileId)
          .map((f) => ({ name: f.name, mediaType: f.mediaType, ...(f.data ? { data: f.data } : {}), ...(f.fileId ? { fileId: f.fileId } : {}) })),
        ...(opts.model ? { model: opts.model } : {}),
        ...(opts.effort ? { effort: opts.effort } : {}),
        ...(typeof opts.rewindTo === 'number' ? { rewindTo: opts.rewindTo } : {}),
        ...(opts.refs?.length ? { refs: opts.refs } : {}),
      });
    } catch (e) {
      if (followGenRef.current !== gen) return;
      setError(formatError(e));
      setMessages((prev) => {
        const next = prev.slice();
        const last = next[next.length - 1];
        if (last && last.role === 'assistant') {
          next[next.length - 1] = settle({ ...last, content: last.content + `\n\n_(${translate('Error: {error}', { error: formatError(e) })})_` });
        }
        return next;
      });
      setStreaming(false);
      return;
    }

    // Follow the run: its steps draw the live turn, and when the run rests,
    // the kept conversation — the server's record — is what shows.
    await follow(run.id, sessionId, gen, 0, priorMessageIdx);
  }, [streaming, stopping, ensureSessionId, follow, setRunId, pushQueued]);
  useEffect(() => { sendRef.current = send; }, [send]);

  /** G13 / CUX-04: Stop the active turn (G6) and immediately send the next queued message on a fresh run. */
  const stopAndSend = useCallback(async (overrideText?: string, opts?: SendOptions) => {
    const { next, rest } = dequeueMessage(queuedRef.current);
    const text = (overrideText ?? next?.text ?? '').trim();
    if (!text) return;
    setQueuedList(overrideText ? queuedRef.current : rest);
    cancel();
    await stoppingRef.current;
    await sendRef.current?.(text, opts ?? lastSendOptsRef.current);
  }, [cancel, setQueuedList]);

  /** Attaches to an opened conversation's open run: resumes following if it is
   *  actively queued/running in the background (CUX-01), else restores any error
   *  stop banner for the session. */
  const attach = useCallback(async (sessionId: string) => {
    const gen = ++followGenRef.current;
    // Restore any locally persisted queued drafts for this session (G13 / CUX-04).
    const restoredList = readQueuedList(sessionId);
    queuedRef.current = restoredList;
    setQueuedMessagesState(restoredList);
    const run = await fetchOpenCopilotRun(sessionId).catch(() => null);
    if (!run || followGenRef.current !== gen || sessionIdNow() !== sessionId) return;
    setRunId(run.id);
    if (shouldAttachOpenRun(run)) {
      setError(null);
      setStop(null);
      setStreaming(true);
      setMessages((prev) => {
        const last = prev[prev.length - 1];
        if (last && last.role === 'assistant' && !last.done) return prev;
        return [...prev, { role: 'assistant', content: '', toolEvents: [], done: false, at: Date.now() }];
      });
      await follow(run.id, sessionId, gen);
      return;
    }
    if (run.status === 'awaiting_runs') {
      void watchAwaitingRuns(run.id, sessionId, gen);
      return;
    }
    const stopped = runStopOf(run);
    if (stopped) {
      setStop(stopped);
    }
  }, [sessionIdNow, follow, setRunId, watchAwaitingRuns]);

  /** Reads whether an opened conversation's last turn was stopped by an
   *  error, so the reason is there when it is opened again. */
  const readStop = useCallback(async (sessionId: string) => {
    await attach(sessionId);
  }, [attach]);

  /**
   * The person's decision on an approval card.
   *
   * A persisted card (runId + actionId) is decided through the engine:
   * the decision — approve or deny — goes to the session's run, the
   * paused turn resumes there, and the kept conversation the server
   * writes back is re-read, so the card's outcome and the turn's
   * continuation are the server's record. Either way the model learns
   * the outcome from the resumed turn itself.
   *
   * A card without a run was kept from before approvals persisted:
   * denying is local (nothing was ever sent anywhere, and nothing runs);
   * approving can no longer run it — the in-chat execute callback it was
   * bound to is gone — so the card says so, and the person asks again in
   * the chat, where the new card is persisted like any other.
   */
  const decideApproval = useCallback(async (approval: CopilotApproval, approve: boolean, opts?: { note?: string; remember?: string[] }) => {
    const isCard = (a: CopilotApproval) => (approval.actionId ? a.actionId === approval.actionId : a.inputHash === approval.inputHash);
    const patch = (status: CopilotApproval['status'], note?: string, results?: CopilotApproval['results']) => {
      setMessages((prev) => prev.map((m) => {
        if (m.role !== 'assistant' || !m.approvals?.some(isCard)) return m;
        return {
          ...m,
          approvals: m.approvals.map((a) => (isCard(a) ? { ...a, status, ...(results ? { results } : {}) } : a)),
          ...(note ? { content: m.content + note } : {}),
        };
      }));
    };
    if (approval.runId && approval.actionId) {
      patch('executing');
      try {
        await decideAgentActionById({
          runId: approval.runId, actionId: approval.actionId, inputHash: approval.inputHash, approve,
          note: opts?.note, remember: opts?.remember,
        });
      } catch {
        // The decision never landed: the card stays decidable.
        patch('pending', `\n\n_(${translate('Could not send the decision. Try again.')})_`);
        return;
      }
      // The resume runs in the background; follow the run to its rest,
      // then let the kept conversation speak for the outcome.
      let rest: Awaited<ReturnType<typeof fetchAgentRunState>> = null;
      for (let i = 0; i < 90; i++) {
        await sleep(2000);
        rest = await fetchAgentRunState(approval.runId).catch(() => null);
        if (rest && rest.status !== 'running') break;
      }
      const stopped = runStopOf(rest);
      const reloaded = await (optionsRef.current.reloadSession?.().catch(() => false) ?? Promise.resolve(false));
      if (!reloaded) {
        const action = await fetchAgentActionById(approval.actionId).catch(() => null);
        if (action?.status === 'executed') patch('executed');
        else if (action?.status === 'failed') patch('failed');
        else if (action?.status === 'rejected') patch('denied');
        else if (action?.status === 'expired') patch('expired');
      }
      if (stopped) setStop(stopped);
      return;
    }

    if (!approve) {
      patch('denied', `\n\n_(${translate('You denied this operation. It was not run.')})_`);
      return;
    }
    patch('failed', `\n\n_(${translate('This approval can no longer be run. Ask again in the chat.')})_`,
      [{ name: '', ok: false, content: translate('This approval can no longer be run. Ask again in the chat.') }]);
  }, []);
  useEffect(() => { decideApprovalRef.current = decideApproval; }, [decideApproval]);

  /** The pending chart-color write, coalesced (see setChartColors). */
  const patchTimerRef = useRef<number | null>(null);

  /**
   * Records a person's chart colors on one settled answer: the whole
   * per-chart record for chart `chartIndex` of the message at
   * `messageIndex` (an empty record clears it). The display updates
   * first; the kept conversation is then patched through the same
   * two routes a cut-back takes (the provider's patch, or this
   * hook's own session row), in kept shape, read from the latest
   * array when it fires. Only offered on a settled message while
   * nothing streams, so it cannot race a live turn's writes. The
   * write is fire-and-forget and briefly coalesced — a color input
   * fires per drag tick, and one write per tick would spam the
   * session row; a failure leaves the color on screen and the next
   * pick re-writes the whole record, so there is no error surface
   * for a cosmetic field.
   */
  const setChartColors = useCallback((messageIndex: number, chartIndex: number, colors: Record<string, string>) => {
    const prev = messagesRef.current;
    const target = prev[messageIndex];
    if (!target || target.role !== 'assistant') return;
    const perChart = { ...(target.chartColors ?? {}) };
    if (Object.keys(colors).length > 0) perChart[chartIndex] = colors;
    else delete perChart[chartIndex];
    const updated: CopilotMessage = { ...target };
    if (Object.keys(perChart).length > 0) updated.chartColors = perChart;
    else delete updated.chartColors;
    const next = prev.slice();
    next[messageIndex] = updated;
    messagesRef.current = next;
    setMessages(next);
    if (patchTimerRef.current) window.clearTimeout(patchTimerRef.current);
    patchTimerRef.current = window.setTimeout(() => {
      patchTimerRef.current = null;
      const sessionId = sessionIdNow();
      if (!sessionId) return;
      if (optionsRef.current.onPatchMessages) {
        void optionsRef.current.onPatchMessages(messagesRef.current).catch(() => undefined);
      } else {
        void supabase.from('ai_sessions')
          .update({ messages: toKeptMessages(messagesRef.current), updated_at: new Date().toISOString() })
          .eq('id', sessionId)
          .then(() => undefined, () => undefined);
      }
    }, 350);
  }, [sessionIdNow]);

  /** Drops the turns from `index` on — editing a question starts over from it. */
  const truncate = useCallback((index: number) => {
    if (streaming) return;
    const kept = messages.slice(0, index);
    setMessages(kept);
    rewriteRef.current = cutBack(kept);
  }, [messages, streaming, cutBack]);

  /** Asks the last question again, in place of its answer. Keeps in-memory data
   *  or persisted Anthropic Files API fileId references (CUX-17). */
  const retry = useCallback((opts: Omit<SendOptions, 'attachments'> = {}) => {
    if (streaming) return;
    const at = messages.map((m) => m.role).lastIndexOf('user');
    if (at < 0) return;
    const question = messages[at];
    const kept = messages.slice(0, at);
    setMessages(kept);
    rewriteRef.current = cutBack(kept);
    void send(question.content, {
      ...opts,
      attachments: (question.attachments ?? []).filter((a) => a.data || a.fileId),
      ...(question.refs?.length ? { refs: question.refs } : {}),
    });
  }, [messages, streaming, cutBack, send]);

  return {
    messages, streaming, stopping, queuedMessage, queuedMessages, pendingApproval, activeRunId,
    error, stop, readStop, attach, send, cancel, clearQueued, removeQueued, stopAndSend,
    retireActiveRun, detach, reset, load, truncate, retry, decideApproval, setChartColors,
  };
}
