'use client';
import { formatError } from '@/Function/shared/formatError';
import { resyncAfterAgentWork } from '@/Function/sync/resync';
import { getCurrentUserId, supabase } from '@/lib/supabase';
import type { AgentAction, AgentOutput, AgentRun, AgentRunMode, AgentRunStatus, AgentRunStep, QuestionTicket } from '@/types/database';
import { parseChainScope, parseProposedReadings, parseRunVerdict, type ChainScope, type ProposedReading, type RunVerdict } from '@/Function/audit/auditModel';

/**
 * An agent run as components see it: the row, with its verdict and proposed
 * readings narrowed from jsonb at the fetch boundary — raw Json never
 * reaches a component. The parsed fields live on this type, not on the
 * hand-written AgentRun row type, whose shape src/types/db.ts pins to the
 * generated schema.
 */
export type ParsedAgentRun = AgentRun & {
  /** The verifier's judgement of the finish that stood; null when no record was kept. */
  verdict: RunVerdict | null;
  /** The readings the finish proposed, and whether each landed; null when it proposed none. */
  proposed_readings: ProposedReading[] | null;
  /** The chain scope minted at this run's birth (B10), parsed; null for an unscoped root. */
  chainScope: ChainScope | null;
};
import { useCallback, useEffect, useRef, useState } from 'react';

// ============================================
// Agent Runs — an AI carrying out an Element's task (ADR 0027)
// ============================================
// The clay Edge Function works the task with the person's permissions,
// stops for their approval before external writes (agent_actions), saves
// deliverables when the task calls for them (agent_artifacts) and ends with a
// report comment. agent_run_steps is the live "Workpad"; the hook below polls
// it while a run is working.

/** A run that is still this Element's run: one at a time.
 *  Kept in exact order with supabase/functions/_shared/runStatus.ts OPEN_RUN_STATUSES (D3a). */
export const AGENT_RUN_OPEN_STATUSES: AgentRunStatus[] = ['queued', 'running', 'awaiting_approval', 'paused', 'awaiting_input'];
/** A run whose Workpad is moving. */
const AGENT_RUN_WORKING_STATUSES: AgentRunStatus[] = ['queued', 'running'];

function isAgentRunActive(run: AgentRun | null | undefined): boolean {
  return !!run && AGENT_RUN_WORKING_STATUSES.includes(run.status);
}

export function isAgentRunOpen(run: AgentRun | null | undefined): boolean {
  return !!run && AGENT_RUN_OPEN_STATUSES.includes(run.status);
}

// clay's SESSION_PAUSE, word for word: the one pause that resumes on
// its own when the run's person opens the Element.
const SESSION_PAUSE = 'セッションの期限が切れたため一時停止しました。Element を開くと続きから再開します。';

/** Pure. The paused runs that resume on their own when their person opens them. */
function resumesOnOpen(run: AgentRun | null | undefined): boolean {
  return !!run && run.status === 'paused' && run.error === SESSION_PAUSE;
}

/** A queued run the engine never picked up (its hand-off failed) is handed over again after this long. */
const STUCK_QUEUED_MS = 30_000;

// The run's columns a browser may read: everything but the transcript and
// the continuation token, which stay with the Edge Function (they can hold
// data read with the starter's permissions).
const AGENT_RUN_COLUMNS =
  'id, element_id, worker_id, status, model, triggered_from, triggered_by, summary, result, error, step_count, started_at, finished_at, created_at, mode, prompt, reply_to, input_tokens, output_tokens, cost_usd, activity_space_id, continuation_count, verdict, proposed_readings, plan_mode, chain_scope';

/** A run row at the fetch boundary: its verdict / readings jsonb is narrowed
 *  to the parsed shapes here, so raw Json never reaches a component. */
function parseAgentRun(row: unknown): ParsedAgentRun | null {
  if (!row || typeof row !== 'object') return null;
  const r = row as Record<string, unknown>;
  return {
    ...(r as unknown as AgentRun),
    verdict: parseRunVerdict(r.verdict),
    proposed_readings: parseProposedReadings(r.proposed_readings),
    chainScope: parseChainScope(r.chain_scope),
  };
}

// Latest run for an Element (any status), or null if it's never been run.
async function fetchLatestAgentRun(elementId: string): Promise<ParsedAgentRun | null> {
  const { data, error } = await supabase
    .from('agent_runs')
    .select(AGENT_RUN_COLUMNS)
    .eq('element_id', elementId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return parseAgentRun(data);
}

/** The idx of a run's latest 'message' step (a person's turn), or null
 *  when it has none: taken before a send, so the live view waits for the
 *  new turn's own steps instead of drawing the turn before it. */
export async function fetchLatestMessageStepIdx(runId: string): Promise<number | null> {
  const { data, error } = await supabase
    .from('agent_run_steps')
    .select('idx')
    .eq('run_id', runId)
    .eq('type', 'message')
    .order('idx', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return typeof data?.idx === 'number' ? data.idx : null;
}

export async function fetchAgentRunSteps(runId: string, afterIdx?: number): Promise<AgentRunStep[]> {
  let q = supabase
    .from('agent_run_steps')
    .select('*')
    .eq('run_id', runId)
    .order('idx', { ascending: true });
  if (typeof afterIdx === 'number' && afterIdx > 0) {
    q = q.gte('idx', afterIdx);
  }
  const { data, error } = await q;
  if (error) throw error;
  return (data || []) as AgentRunStep[];
}

async function fetchPendingAgentAction(runId: string): Promise<AgentAction | null> {
  const { data, error } = await supabase
    .from('agent_actions')
    .select('*')
    .eq('run_id', runId)
    .eq('status', 'pending')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return (data as AgentAction) ?? null;
}

async function fetchAgentOutputs(elementId: string): Promise<AgentOutput[]> {
  const { data, error } = await supabase
    .from('agent_artifacts')
    .select('*')
    .eq('element_id', elementId)
    .order('created_at', { ascending: true });
  if (error) throw error;
  return (data || []) as AgentOutput[];
}

/** Ask the engine to act on a run. The user's session goes with the call. */
async function invokeEngine(body: Record<string, unknown>): Promise<void> {
  const { error } = await supabase.functions.invoke('clay', { body });
  if (error) {
    // supabase-js wraps non-2xx answers; surface the engine's own message.
    const ctx = (error as { context?: Response }).context;
    let message = error.message;
    if (ctx && typeof ctx.json === 'function') {
      try { const j = await ctx.json(); if (j?.error) message = String(j.error); } catch { /* keep */ }
    }
    throw new Error(message);
  }
}

const EMPTY_MEASURE_LABELS: Map<string, { title: string; unit: string | null }> = new Map();

/** Titles and units for the measures a run's proposed readings name. */
export function useMeasureLabels(ids: readonly string[]): Map<string, { title: string; unit: string | null }> {
  const key = [...new Set(ids)].sort().join(',');
  const [fetched, setFetched] = useState<{ key: string; map: Map<string, { title: string; unit: string | null }> }>({ key: '', map: EMPTY_MEASURE_LABELS });
  useEffect(() => {
    if (!key) return;
    let cancelled = false;
    (async () => {
      const { data } = await supabase.from('intents').select('id, title, unit').in('id', key.split(','));
      if (cancelled || !data) return;
      setFetched({ key, map: new Map((data as { id: string; title: string; unit: string | null }[]).map((r) => [r.id, { title: r.title, unit: r.unit }])) });
    })();
    return () => { cancelled = true; };
  }, [key]);
  return key && fetched.key === key ? fetched.map : EMPTY_MEASURE_LABELS;
}

// Start a run for an Element: create the queued row, then hand it to the
// engine. One open run per Element — an open one is returned instead, with
// `existing: true`, so the caller can say so rather than drop the request.
interface StartOptions {
  elementId: string;
  triggeredFrom?: 'board' | 'detail' | 'comment' | 'chat';
  workerId?: string | null;
  mode?: AgentRunMode;
  prompt?: string | null;
  replyTo?: string | null;
  /** Start as a plan run (B8): writes are recorded as one approvable plan. */
  planMode?: boolean;
}

async function startAgentRun(opts: StartOptions, retried = false): Promise<{ run: ParsedAgentRun; existing: boolean }> {
  const userId = await getCurrentUserId();
  const { data: existing } = await supabase
    .from('agent_runs')
    .select(AGENT_RUN_COLUMNS)
    .eq('element_id', opts.elementId)
    .in('status', AGENT_RUN_OPEN_STATUSES)
    .order('created_at', { ascending: false })
    .limit(1);
  if (existing && existing.length > 0) {
    const open = parseAgentRun(existing[0]) as ParsedAgentRun;
    // A queued run whose hand-off was lost would block the Element for good:
    // its person hands it over again (the engine's claim makes this safe).
    if (open.status === 'queued' && open.triggered_by === userId
        && Date.now() - new Date(open.created_at).getTime() > STUCK_QUEUED_MS) {
      try { await invokeEngine({ runId: open.id }); } catch { /* already claimed */ }
    }
    return { run: open, existing: true };
  }

  const { data, error } = await supabase
    .from('agent_runs')
    .insert({
      element_id: opts.elementId,
      worker_id: opts.workerId ?? null,
      triggered_from: opts.triggeredFrom ?? null,
      triggered_by: userId ?? null,
      status: 'queued',
      mode: opts.mode ?? 'execute',
      prompt: opts.prompt?.trim() || null,
      reply_to: opts.replyTo ?? null,
      ...(opts.planMode ? { plan_mode: true } : {}),
    })
    .select(AGENT_RUN_COLUMNS)
    .single();
  // Another start won the race (one open run per Element): return its run.
  if (error?.code === '23505' && !retried) return startAgentRun(opts, true);
  if (error) throw error;
  const run = parseAgentRun(data) as ParsedAgentRun;
  // The engine answers 202 at once and works in the background. If the
  // hand-off fails, the queued row is closed so it doesn't hold the
  // Element — with the failure's detail kept on the row itself: the
  // surface shows the person's readable line (the hook's error state),
  // and the record keeps why the start failed, so a failed start is
  // diagnosable from its own row instead of vanishing into a coercion.
  try {
    await invokeEngine({ runId: run.id });
  } catch (e) {
    await cancelAgentRun(run.id, formatError(e)).catch(() => undefined);
    throw e;
  }
  return { run, existing: false };
}

/** What became of a request to start a run. */
export type AgentStartOutcome = 'started' | 'busy' | 'failed';

/** Starts an Element's run from outside its page (Portfolio or Chat):
 *  'busy' when it already has an open run. */
export async function startElementRun(
  elementId: string,
  triggeredFrom: 'board' | 'chat' = 'board',
): Promise<AgentStartOutcome> {
  try {
    const { existing } = await startAgentRun({ elementId, triggeredFrom });
    return existing ? 'busy' : 'started';
  } catch {
    return 'failed';
  }
}

/** Reads current Element statuses and open run statuses for a batch of Element
 *  ids, so StartRunsCard in chat can revalidate before starting (CUX-08). */
export async function fetchElementStartStates(elementIds: readonly string[]): Promise<{
  elementStatus: Map<string, string | null>;
  runStatuses: Record<string, AgentRunStatus>;
}> {
  if (!elementIds.length) return { elementStatus: new Map(), runStatuses: {} };
  const [{ data: els }, { data: runs }] = await Promise.all([
    supabase.from('elements').select('id, status').in('id', [...elementIds]),
    supabase.from('agent_runs').select('element_id, status')
      .in('element_id', [...elementIds])
      .in('status', AGENT_RUN_OPEN_STATUSES),
  ]);
  const elementStatus = new Map<string, string | null>(
    ((els ?? []) as { id: string; status: string | null }[]).map((e) => [e.id, e.status]),
  );
  const runStatuses: Record<string, AgentRunStatus> = {};
  for (const r of (runs ?? []) as { element_id: string | null; status: AgentRunStatus }[]) {
    if (r.element_id) runStatuses[r.element_id] = r.status;
  }
  return { elementStatus, runStatuses };
}

async function cancelAgentRun(runId: string, errorDetail?: string): Promise<void> {
  const { error } = await supabase
    .from('agent_runs')
    .update({
      status: 'cancelled', finished_at: new Date().toISOString(),
      ...(errorDetail ? { error: errorDetail } : {}),
    })
    .eq('id', runId)
    .in('status', AGENT_RUN_OPEN_STATUSES);
  if (error) throw error;
}

async function resumeAgentRun(runId: string): Promise<void> {
  await invokeEngine({ runId, resume: true });
}

/** Send a person's answer to a run that waits for one — the same channel
 *  a comment reply resumes through: the words travel as their message to
 *  that run. */
export async function answerAgentRun(runId: string, text: string): Promise<void> {
  await invokeEngine({ runId, message: text });
}

/** Approve or reject a pending action — bound to the input that was shown. */
async function decideAgentAction(opts: {
  runId: string;
  action: AgentAction;
  approve: boolean;
  note?: string;
  /** Input fields whose values let this operation run without asking from now on. */
  remember?: string[];
}): Promise<void> {
  await invokeEngine({
    runId: opts.runId,
    decision: {
      actionId: opts.action.id, approve: opts.approve, inputHash: opts.action.input_hash, note: opts.note?.trim() || undefined,
      ...(opts.approve && opts.remember?.length ? { remember: opts.remember } : {}),
    },
  });
}

// ── Copilot approvals ─────────────────────────────────────────────────────
// A Copilot session's anchor run holds its approvals as agent_actions like
// any run's; the panel and the Inbox decide them through the same engine
// path, identified by the action's id and the hash of what was shown.

/** One agent action by id — the Inbox's approval card reads its own. */
export async function fetchAgentActionById(actionId: string): Promise<AgentAction | null> {
  const { data, error } = await supabase
    .from('agent_actions')
    .select('*')
    .eq('id', actionId)
    .maybeSingle();
  if (error) throw error;
  return (data as AgentAction) ?? null;
}

/** A run's status, for following a decision's resume to its rest. */
export async function fetchAgentRunState(runId: string): Promise<{ status: AgentRunStatus; error: string | null; stepCount: number } | null> {
  const { data, error } = await supabase
    .from('agent_runs')
    .select('status, error, step_count')
    .eq('id', runId)
    .maybeSingle();
  if (error) throw error;
  return data ? { status: data.status as AgentRunStatus, error: data.error, stepCount: typeof data.step_count === 'number' ? data.step_count : 0 } : null;
}

/** Decide a Copilot approval through the engine, by id and shown hash. */
export async function decideAgentActionById(opts: {
  runId: string;
  actionId: string;
  inputHash: string;
  approve: boolean;
  note?: string;
  /** Input fields whose values let this operation run without asking from now on. */
  remember?: string[];
}): Promise<void> {
  await invokeEngine({
    runId: opts.runId,
    decision: {
      actionId: opts.actionId, approve: opts.approve, inputHash: opts.inputHash, note: opts.note?.trim() || undefined,
      ...(opts.approve && opts.remember?.length ? { remember: opts.remember } : {}),
    },
  });
}

// ── Copilot chat runs ─────────────────────────────────────────────────────
// A Copilot conversation runs on its session's one open run (the Agent's
// chat driver): the panel ensures the run, posts the message to it, and
// follows it. A chat run rests at 'awaiting_input' between messages, and
// at 'awaiting_runs' while it waits on the runs it delegated — its own
// open set, wider than an Element run's.

const COPILOT_RUN_OPEN_STATUSES: AgentRunStatus[] = ['queued', 'running', 'awaiting_approval', 'awaiting_runs', 'paused', 'awaiting_input'];

export interface CopilotRunRef { id: string; status: AgentRunStatus; error?: string | null }

/** The session's open chat run, if it has one. */
export async function fetchOpenCopilotRun(sessionId: string): Promise<CopilotRunRef | null> {
  const { data, error } = await supabase
    .from('agent_runs')
    .select('id, status, error')
    .eq('ai_session_id', sessionId)
    .in('status', COPILOT_RUN_OPEN_STATUSES)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return (data as CopilotRunRef | null) ?? null;
}

/** Starts the session's chat run. Two windows racing settle on the
 *  one-open-run-per-session index: the loser's insert fails, and it
 *  reads the winner back instead. */
export async function insertCopilotRun(sessionId: string): Promise<CopilotRunRef | null> {
  const userId = await getCurrentUserId();
  if (!userId) return null;
  const { data, error } = await supabase
    .from('agent_runs')
    .insert({ ai_session_id: sessionId, triggered_by: userId, mode: 'copilot', status: 'queued' })
    .select('id, status')
    .single();
  if (!error && data) return data as unknown as CopilotRunRef;
  return fetchOpenCopilotRun(sessionId);
}

/** Takes a chat run out of its session's open slot: the person's stop
 *  (the engine sees the cancellation and halts the turn), or a
 *  conversation cut back, whose next send starts a fresh run. */
export async function retireCopilotRun(runId: string): Promise<void> {
  const { error } = await supabase
    .from('agent_runs')
    .update({ status: 'cancelled', finished_at: new Date().toISOString() })
    .eq('id', runId)
    .in('status', COPILOT_RUN_OPEN_STATUSES);
  if (error) throw error;
}

/** Posts a chat message to the session's run: the person's words, the
 *  view context they were sent from, and any files (with their data). */
export async function sendCopilotMessage(runId: string, opts: {
  message: string;
  context?: object;
  attachments?: { name: string; mediaType: string; data?: string; fileId?: string }[];
  model?: string;
  effort?: 'low' | 'medium' | 'high';
  rewindTo?: number;
  refs?: { kind: string; id: string; title: string }[];
}): Promise<void> {
  await invokeEngine({
    runId, message: opts.message,
    ...(opts.context ? { context: opts.context } : {}),
    ...(opts.attachments?.length ? { attachments: opts.attachments } : {}),
    ...(opts.model ? { model: opts.model } : {}),
    ...(opts.effort ? { effort: opts.effort } : {}),
    ...(typeof opts.rewindTo === 'number' ? { rewindTo: opts.rewindTo } : {}),
    ...(opts.refs?.length ? { refs: opts.refs } : {}),
  });
}

/** An action and the run it waits on, for a surface that decides it (the
 *  Inbox). Only the run's starter may decide — the engine refuses anyone
 *  else; `canDecide` lets the card say so instead of offering buttons. */
export function useAgentAction(actionId: string | null) {
  const [action, setAction] = useState<AgentAction | null>(null);
  const [run, setRun] = useState<{ id: string; status: AgentRunStatus; triggered_by: string | null; ai_session_id: string | null } | null>(null);
  const [me, setMe] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!actionId) { setAction(null); setRun(null); return; }
    setLoading(true);
    try {
      const [a, uid] = await Promise.all([fetchAgentActionById(actionId), getCurrentUserId()]);
      setMe(uid ?? null);
      setAction(a);
      if (a) {
        const { data } = await supabase.from('agent_runs')
          .select('id, status, triggered_by, ai_session_id').eq('id', a.run_id).maybeSingle();
        setRun((data as typeof run) ?? null);
      } else setRun(null);
      setError(null);
    } catch (e) {
      setError(formatError(e));
    } finally {
      setLoading(false);
    }
  }, [actionId]);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- reads the server when the card's action changes
  useEffect(() => { void refresh(); }, [refresh]);

  return {
    action, run, loading, error, refresh,
    canDecide: !!action && action.status === 'pending' && !!run && !!me && run.triggered_by === me,
  };
}

// ── Question tickets (B12) ────────────────────────────────────────────
// A run's question for a person, answered where the notification
// landed: the Inbox. The answer goes through the engine's answer
// entry — the ticket's id and the person's pick (an option the
// ticket offered, or their own words) — and the run resumes with
// the answer as the question call's result, verbatim.

/** One question ticket by id — the Inbox's question card reads its own. */
export async function fetchQuestionTicketById(ticketId: string): Promise<QuestionTicket | null> {
  const { data, error } = await supabase
    .from('question_tickets')
    .select('*')
    .eq('id', ticketId)
    .maybeSingle();
  if (error) throw error;
  return (data as QuestionTicket) ?? null;
}

/** Open question ticket ids for one run (CUX-20 / CUX-08). */
async function fetchOpenQuestionTicketIdsForRun(runId: string): Promise<string[]> {
  const { data, error } = await supabase
    .from('question_tickets')
    .select('id')
    .eq('run_id', runId)
    .eq('status', 'open')
    .gt('expires_at', new Date().toISOString())
    .order('created_at', { ascending: true });
  if (error) throw error;
  return ((data ?? []) as { id: string }[]).map((r) => r.id);
}

/** Live open question ticket ids for a resting run (`awaiting_input`). */
export function useRunOpenQuestionTickets(runId: string | null, status: AgentRunStatus | null): string[] {
  const [ids, setIds] = useState<string[]>([]);
  const active = !!runId && status === 'awaiting_input';
  useEffect(() => {
    if (!active || !runId) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- reset when run leaves awaiting_input
      setIds([]);
      return;
    }
    let cancelled = false;
    void fetchOpenQuestionTicketIdsForRun(runId)
      .then((next) => { if (!cancelled) setIds(next); })
      .catch(() => { if (!cancelled) setIds([]); });
    return () => { cancelled = true; };
  }, [active, runId]);
  return ids;
}

/** How many ticket ids one read names: the ids travel in the request's
 *  URL, and a person with hundreds of questions must still get an answer. */
const OPEN_TICKET_READ = 100;

/** Which of these tickets still stand open (and inside their window). */
async function fetchOpenQuestionTicketIds(ticketIds: readonly string[]): Promise<Set<string>> {
  const open = new Set<string>();
  const now = new Date().toISOString();
  for (let i = 0; i < ticketIds.length; i += OPEN_TICKET_READ) {
    const { data, error } = await supabase
      .from('question_tickets')
      .select('id')
      .in('id', ticketIds.slice(i, i + OPEN_TICKET_READ))
      .eq('status', 'open')
      .gt('expires_at', now);
    if (error) throw error;
    for (const row of (data ?? []) as { id: string }[]) open.add(row.id);
  }
  return open;
}

/** The open tickets among `ticketIds` — the Inbox's waiting group reads
 *  this. Re-read whenever the set of tickets or any of `reread` changes
 *  (the Inbox passes its pick counter, its refresh counter and the feed's
 *  size: a pick, an answer sent, a notification arriving or leaving); the
 *  values are compared one by one, so one rising as another falls still
 *  re-reads. null until the first read lands, so a caller never shows
 *  "nothing waits" on a guess. A failed read keeps the last answer. */
export function useOpenQuestionTickets(ticketIds: readonly string[], reread: readonly number[]): ReadonlySet<string> | null {
  const [open, setOpen] = useState<ReadonlySet<string> | null>(null);
  const key = [...ticketIds].sort().join(',');
  const rereadKey = reread.join(':');
  useEffect(() => {
    let cancelled = false;
    void fetchOpenQuestionTicketIds(key ? key.split(',') : []).then((next) => {
      if (!cancelled) setOpen(next);
    }).catch((error) => {
      console.error('Failed to read open question tickets:', error);
    });
    return () => { cancelled = true; };
  }, [key, rereadKey]);
  return open;
}

/** Answer a run's question ticket: one of its options, or free text.
 *  The engine validates the answer against the ticket before the run
 *  is touched, and refuses anyone but the run's starter. */
export async function answerQuestionTicket(opts: {
  runId: string;
  ticketId: string;
  option?: string;
  text?: string;
  /** false holds a standing answer to this one run; the engine keeps
   *  it for later runs otherwise. */
  keep?: boolean;
}): Promise<void> {
  await invokeEngine({
    runId: opts.runId,
    answer: {
      ticketId: opts.ticketId,
      ...(opts.keep === false ? { keep: false } : {}),
      ...(opts.option !== undefined ? { option: opts.option } : {}),
      ...(opts.text !== undefined ? { text: opts.text } : {}),
    },
  });
}

/** A ticket and the run resting on it, for the Inbox's question card.
 *  The same rule as useAgentAction: only the run's starter may
 *  answer — the engine refuses anyone else; `canAnswer` lets the
 *  card say so instead of offering buttons. */
export function useQuestionTicket(ticketId: string | null) {
  const [ticket, setTicket] = useState<QuestionTicket | null>(null);
  const [run, setRun] = useState<{ id: string; status: AgentRunStatus; triggered_by: string | null } | null>(null);
  const [me, setMe] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!ticketId) { setTicket(null); setRun(null); return; }
    setLoading(true);
    try {
      const [tk, uid] = await Promise.all([fetchQuestionTicketById(ticketId), getCurrentUserId()]);
      setMe(uid ?? null);
      setTicket(tk);
      if (tk) {
        const { data } = await supabase.from('agent_runs')
          .select('id, status, triggered_by').eq('id', tk.run_id).maybeSingle();
        setRun((data as typeof run) ?? null);
      } else setRun(null);
      setError(null);
    } catch (e) {
      setError(formatError(e));
    } finally {
      setLoading(false);
    }
  }, [ticketId]);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- reads the server when the card's ticket changes
  useEffect(() => { void refresh(); }, [refresh]);

  return {
    ticket, run, loading, error, refresh,
    canAnswer: !!ticket && ticket.status === 'open' && !!run && run.status === 'awaiting_input' && !!me && run.triggered_by === me,
  };
}

/** A run's pending action, for a surface that arrives by run rather than
 *  by action (an Automation's waiting row expanding in place). The same
 *  rule as useAgentAction: only the run's starter may decide, and the
 *  engine refuses anyone else. */
export function usePendingAgentAction(runId: string | null) {
  const [action, setAction] = useState<AgentAction | null>(null);
  const [run, setRun] = useState<{ id: string; status: AgentRunStatus; triggered_by: string | null } | null>(null);
  const [me, setMe] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!runId) { setAction(null); setRun(null); return; }
    setLoading(true);
    try {
      const [a, uid] = await Promise.all([fetchPendingAgentAction(runId), getCurrentUserId()]);
      setMe(uid ?? null);
      setAction(a);
      if (a) {
        const { data } = await supabase.from('agent_runs')
          .select('id, status, triggered_by').eq('id', runId).maybeSingle();
        setRun((data as typeof run) ?? null);
      } else setRun(null);
      setError(null);
    } catch (e) {
      setError(formatError(e));
    } finally {
      setLoading(false);
    }
  }, [runId]);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- reads the server when the row opens on a run
  useEffect(() => { void refresh(); }, [refresh]);

  return {
    action, run, loading, error, refresh,
    canDecide: !!action && action.status === 'pending' && !!run && !!me && run.triggered_by === me,
  };
}

// Runtime check for settings screens — the engine reports whether its
// model key is configured.
export async function pingAgentRuntime(): Promise<{
  ok: boolean;
  key_configured: boolean;
  model_default?: string;
}> {
  const { data, error } = await supabase.functions.invoke('clay', {
    body: { ping: true },
  });
  if (error) throw error;
  return data as { ok: boolean; key_configured: boolean; model_default?: string };
}

// Hook: an Element's latest run, its Workpad, its pending approval and the
// Element's deliverables. `autoLoad` (default true) fetches on mount; board
// cards pass false and stay idle until pressed. While the run works the hook
// polls every 1.5s; a run waiting on a person is re-read every 8s so a
// decision made elsewhere shows up.
export function useAgentRun(
  elementId: string | null,
  opts?: { autoLoad?: boolean },
) {
  const autoLoad = opts?.autoLoad ?? true;
  const [run, setRun] = useState<ParsedAgentRun | null>(null);
  const [steps, setSteps] = useState<AgentRunStep[]>([]);
  const [pending, setPending] = useState<AgentAction | null>(null);
  const [outputs, setOutputs] = useState<AgentOutput[]>([]);
  const [loading, setLoading] = useState(autoLoad);
  const [starting, setStarting] = useState(false);
  const [deciding, setDeciding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [me, setMe] = useState<string | null>(null);
  const resumedRef = useRef<string | null>(null);
  const startingRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    void getCurrentUserId().then((id) => { if (!cancelled) setMe(id ?? null); });
    return () => { cancelled = true; };
  }, []);

  const load = useCallback(async (id: string | null) => {
    const latest = id ? await fetchLatestAgentRun(id) : null;
    const [latestSteps, latestPending, latestArtifacts] = await Promise.all([
      latest ? fetchAgentRunSteps(latest.id) : Promise.resolve([]),
      latest?.status === 'awaiting_approval' ? fetchPendingAgentAction(latest.id) : Promise.resolve(null),
      id ? fetchAgentOutputs(id) : Promise.resolve([]),
    ]);
    return { latest, latestSteps, latestPending, latestArtifacts };
  }, []);

  useEffect(() => {
    if (!autoLoad) return;
    let cancelled = false;
    (async () => {
      try {
        const r = await load(elementId);
        if (cancelled) return;
        setRun(r.latest);
        setSteps(r.latestSteps);
        setPending(r.latestPending);
        setOutputs(r.latestArtifacts);
      } catch (e) {
        console.error('useAgentRun load failed', e);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [autoLoad, elementId, load]);

  const status = run?.status ?? null;
  const runId = run?.id ?? null;

  // Poll while working (fast) or waiting on a person (slow).
  useEffect(() => {
    if (!runId || !status || !AGENT_RUN_OPEN_STATUSES.includes(status)) return;
    const every = AGENT_RUN_WORKING_STATUSES.includes(status) ? 1500 : 8000;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      try {
        const r = await load(elementId);
        if (cancelled) return;
        if (r.latest) setRun(r.latest);
        setSteps(r.latestSteps);
        setPending(r.latestPending);
        setOutputs(r.latestArtifacts);
      } catch (e) {
        console.error('useAgentRun poll failed', e);
      }
      if (!cancelled) timer = setTimeout(tick, every);
    };
    timer = setTimeout(tick, every);
    return () => { cancelled = true; if (timer) clearTimeout(timer); };
  }, [runId, status, elementId, load]);

  // A run paused only because its session expired resumes when its person
  // opens the Element again — once per page view.
  useEffect(() => {
    if (!run || !resumesOnOpen(run) || resumedRef.current === run.id) return;
    resumedRef.current = run.id;
    void (async () => {
      const me = await getCurrentUserId();
      if (me && me === run.triggered_by) {
        try {
          await resumeAgentRun(run.id);
          setRun((prev) => (prev ? { ...prev, status: 'running', error: null } : prev));
        } catch (e) {
          console.error('auto-resume failed', e);
        }
      }
    })();
  }, [run]);

  const start = useCallback(
    async (startOpts?: {
      triggeredFrom?: 'board' | 'detail' | 'comment';
      workerId?: string | null;
      mode?: AgentRunMode;
      prompt?: string | null;
      replyTo?: string | null;
      planMode?: boolean;
    }): Promise<AgentStartOutcome> => {
      if (!elementId) return 'failed';
      if (startingRef.current) return 'busy';
      startingRef.current = true;
      setStarting(true);
      setError(null);
      try {
        const { run: newRun, existing } = await startAgentRun({ elementId, ...startOpts });
        if (existing) {
          // The Element's open run stays as it is — its approval card included.
          const r = await load(elementId);
          setRun(r.latest);
          setSteps(r.latestSteps);
          setPending(r.latestPending);
          return 'busy';
        }
        setRun(newRun);
        setPending(null);
        setSteps([]);
        return 'started';
      } catch (e) {
        setError(formatError(e));
        return 'failed';
      } finally {
        startingRef.current = false;
        setStarting(false);
      }
    },
    [elementId, load],
  );

  const cancel = useCallback(async () => {
    if (!run) return;
    const before = { run, pending };
    setRun({ ...run, status: 'cancelled' });
    setPending(null);
    try {
      await cancelAgentRun(run.id);
    } catch (e) {
      setRun(before.run);
      setPending(before.pending);
      setError(formatError(e));
    }
  }, [run, pending]);

  const resume = useCallback(async () => {
    if (!run) return;
    const before = run;
    setRun({ ...run, status: 'running', error: null });
    setError(null);
    try {
      await resumeAgentRun(run.id);
    } catch (e) {
      setRun(before);
      setError(formatError(e));
    }
  }, [run]);

  const decide = useCallback(async (approve: boolean, note?: string, remember?: string[]) => {
    if (!run || !pending || deciding) return;
    setDeciding(true);
    setError(null);
    const before = { run, pending };
    setRun({ ...run, status: 'running' });
    setPending(null);
    try {
      await decideAgentAction({ runId: run.id, action: before.pending, approve, note, remember });
    } catch (e) {
      setRun(before.run);
      setPending(before.pending);
      setError(formatError(e));
    } finally {
      setDeciding(false);
    }
  }, [run, pending, deciding]);

  const isActive = isAgentRunActive(run);
  // A run that stops working may have written what the screen does not follow
  // live (files, dependencies, Portfolio links): the screen reads again.
  const wasActive = useRef(false);
  useEffect(() => {
    if (wasActive.current && !isActive) resyncAfterAgentWork();
    wasActive.current = isActive;
  }, [isActive]);
  /** Only the run's starter may approve, reject or resume it (ADR 0027); others watch and may stop it. */
  const isMine = !!run && !!me && run.triggered_by === me;
  return { run, steps, pending, outputs, loading, starting, deciding, error, isActive, isMine, start, cancel, resume, decide };
}
