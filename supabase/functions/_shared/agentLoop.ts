// The agent loop, without I/O. index.ts supplies the model call, the tool
// executors and the stop conditions; this file decides what happens to each
// turn: run tools now, stop for a person's approval, finish, or yield so the
// run continues in a fresh invocation. Everything appended to `messages` is
// append-only — the model's own content blocks (thinking included) go back
// unchanged, and every tool_use gets exactly one tool_result in the single
// user message that follows it.

import type { ModelUsage, UsageMeta } from "./aiPricing.ts";
import { HARNESS_CONTINUE_MARK } from "./clayVoice.ts";
import type { CompensationSummary, FinishClaim } from "./finishClaims.ts";
import { toolResultContent, type ToolImage, type ToolResultBlock } from "./toolResultImages.ts";

export type Block = { type: string; id?: string; name?: string; input?: unknown; text?: string; [k: string]: unknown };
export type Msg = {
  role: "user" | "assistant" | "system";
  content: string | Block[];
  clear_at?: string;
  output_config?: Record<string, unknown>;
};

export interface ToolCall {
  id: string;
  name: string;
  input: Record<string, unknown>;
  /** Programmatic caller metadata when invoked from code_execution (tools-11). */
  caller?: { type: string; tool_id?: string };
}

/** Pure (tools-11). True when a tool call originated from code_execution rather than directly from the model. */
export function isProgrammaticCaller(call: ToolCall): boolean {
  return typeof call.caller?.type === "string" && call.caller.type.startsWith("code_execution");
}

export const PROGRAMMATIC_WRITE_REFUSAL =
  "コード実行からは読み取りの道具だけ呼べます。書き込みや承認が必要な操作は、コードの外から直接呼んでください。";

export const SERIAL_DEADLINE_REFUSAL =
  "時間切れで実行していません。もう一度呼んでください。";
/** A tool_result's content is text, or text then pictures (toolResultImages.ts). */
export interface ToolResult { type: "tool_result"; tool_use_id: string; content: string | ToolResultBlock[]; is_error?: boolean; [k: string]: unknown }

export interface FinishPayload {
  outcome: "completed" | "partial" | "blocked";
  summary: string;
  message: string;
  /**
   * Readings this finish proposes for the measures of the Portfolios the
   * run serves. Copied through unvalidated; the gate
   * (_shared/readingsGate.ts) validates them at finish time, when the
   * bound set and the verdict are both known.
   */
  readings?: { measureId: string; value: number }[];
  /**
   * The facts the finish states, typed at the source (finishClaims.ts):
   * each claim carries its source and when it was retrieved, so code can
   * judge sourcing and freshness mechanically before any verifier reads
   * prose. Absent on finishes that state no checkable facts.
   */
  claims?: FinishClaim[];
  /**
   * What the agent could not confirm, as a field of its own — never a
   * reason to send the finish back, always a mark on it: the record keeps
   * the list and the Reviews filter finds the run by it.
   */
  unconfirmed?: string[];
  /** The compensation outcome of this finish's failure settle (B9):
   *  computed by the driver from the run's records after the
   *  compensation pass — never a model argument (the finish tool's
   *  own input cannot set it). Sealed by finishDetailOf. */
  compensation?: CompensationSummary;
}

/**
 * internal / board / read: run right away.
 * write: an external write — needs approval unless its integration is fully
 *   delegated (deps.needsApproval decides).
 * question: files a question ticket for a person (B12) — the call runs
 *   right away to file it, and a filed question rests the run until the
 *   person's answer arrives as the call's tool result.
 * finish: ends the run after the turn's other tools have run.
 */
export type ToolKind = "internal" | "board" | "read" | "write" | "finish" | "question" | "await";

export const STOP_NOT_RUN_MESSAGE = "停止されたため実行していません。";

const INTERRUPTED_MARKER_RE = /\s*This part of the response was interrupted before it finished\.\s*/g;

/** Pure. Strips Anthropic's synthetic interruption marker from partial assistant text (CUX-02). */
export function stripInterruptedMarker(text: string): string {
  return text.replace(INTERRUPTED_MARKER_RE, "").trim();
}

export interface ModelTurn {
  content: Block[];
  stop_reason: string | null;
  usage: ModelUsage;
  /** Optional response metadata (model, id, stop_details, diagnostics) for run_events. */
  meta?: UsageMeta;
  /** True when the driver aborted the in-flight model call because the run was cancelled (G6 / CUX-02). */
  aborted?: true;
  /** Partial assistant words already streamed before abort, for display only (never pushed to messages). */
  partialText?: string;
}

export interface ExecResult {
  content: string; is_error?: boolean; finish?: FinishPayload;
  /** Pictures the tool returned (readFile on an image). They join the
   *  tool_result as image blocks when the model takes them
   *  (LoopDeps.acceptsImages); otherwise the result says they were not passed. */
  images?: ToolImage[];
  /**
   * A question call that filed its ticket (B12): the loop rests the
   * run on it. The result's `content` is NOT what the model receives —
   * a filed question's tool result is the person's answer, appended
   * when the answer resumes the run (appendDecisionResults, the same
   * single-message discipline as a decision's).
   */
  question?: { ticketId: string };
  /**
   * An awaitRuns call waiting on delegated child runs (D4): the loop
   * rests the run in `awaiting_runs` until the child runs settle or
   * timeout, then resumes with their reports as the call's tool_result.
   */
  awaiting?: { runIds: string[]; timeoutMinutes: number; backlog?: string[] };
}

/**
 * The mechanical log's ear at the dispatch seam (P-22): the loop
 * reports every call it hands to the driver's executor — before it
 * runs, and when it lands with its duration — and the sink files it.
 * A sink never throws and never answers: recording must not be able
 * to change what the loop does. Drivers that run no log (a test, a
 * rehearsal harness) simply do not provide one.
 */
export interface LoopEventSink {
  toolCall(call: ToolCall): Promise<void>;
  toolResult(call: ToolCall, outcome: { isError: boolean; content?: string }): Promise<void>;
}

export interface LoopDeps {
  callModel(messages: Msg[]): Promise<ModelTurn>;
  /**
   * The refusal for a call whose arguments break its tool's own
   * definition — the text the model receives, definition included —
   * or null when the call may go on (toolArgsGate in toolLoading.ts
   * builds it from the definitions the request sent). Asked once per
   * call, before the breaker, the approval gate or the executor see
   * it. Absent: every call goes on as before.
   */
  argumentsProblem?(call: ToolCall): string | null;
  /** The mechanical log's sink; absent = this loop's calls go unrecorded. */
  events?: LoopEventSink;
  kindOf(name: string): ToolKind;
  /**
   * Whether one write-kind call waits for a person. May answer
   * asynchronously: a verdict can rest on facts only the driver can
   * fetch (a stored credential's history, for one). The loop asks
   * once per write-kind call per turn, in the order the model made
   * them; drivers keep the answer cheap for the common call.
   */
  needsApproval(call: ToolCall): boolean | Promise<boolean>;
  /**
   * The circuit breaker's pre-write check (back-half B11), consulted
   * for a turn's write-kind calls before needsApproval is asked about
   * any of them (§6's ordering: the breaker stands before the approval
   * composition). A non-null answer is a trip: the loop holds ALL of
   * the turn's write-kind calls as one pending decision — a tripped
   * run performs no further writes until a person answers — and the
   * outcome carries the hold, so the driver can record what tripped.
   * The verdict machinery is never consulted about a trip: no mode,
   * delegation, standing rule or track record can lift one.
   */
  breakerHold?(call: ToolCall): Promise<{ reason: string } | null>;
  /**
   * The run's declared patience for a failure class ran out
   * (failure definitions, B13): the loop stops and the driver
   * settles the run as failed with that class. Checked after
   * cancelled(), before budget — a give-up is a failure, not a pause.
   */
  giveUp?(): { failureClass: string; detail: string } | null;
  execute(call: ToolCall): Promise<ExecResult>;
  /** Called with every response's usage and optional metadata; record cost here. */
  onUsage(usage: ModelUsage, meta?: UsageMeta): Promise<void>;
  /** Called when the slice deadline cuts off a model call (EVO-01). */
  onSliceAbort?(info: { sliceAborts: number; gaveUp: boolean }): Promise<void> | void;
  budgetExceeded(): boolean;
  cancelled(): Promise<boolean>;
  /** Before executing immediate tools in a turn (EVO-07 turn journal):
   *  drivers persist the trailing assistant tool_use message ONLY when the
   *  turn contains mutating (write/delete) calls so a crash mid-turn can be
   *  reconciled without double writes. */
  beforeTools?(calls: ToolCall[]): Promise<void>;
  /** After every completed turn (its tool results appended): persist progress. */
  afterTurn?(): Promise<void>;
  /**
   * The mechanical check of a "completed" finish (finishClaims.ts): claim
   * shape, source presence, freshness — everything code can evaluate alone.
   * Runs before verify; a finish it fails is sent back on its findings and
   * the verifier is never consulted for that finish. Null (or no findings)
   * lets the finish through to the verifier. May answer asynchronously:
   * a check that judges a finish against the run's own records (the
   * coding gate's test evidence, codingLoop.ts) reads them first.
   */
  mechanicalCheck?(finish: FinishPayload): { gaps: string[] } | null | Promise<{ gaps: string[] } | null>;
  /**
   * A second reader's check of a "completed" finish against the task, before
   * the run may end on it. Null skips the check (no verifier, or it failed to
   * answer); { pass: false } sends the gaps back to the agent.
   */
  verify?(finish: FinishPayload): Promise<Verdict | null>;
  /**
   * What a sent-back finish tells the agent, when the driver can say
   * more than the gaps: run-agent's execute driver renders the
   * correction envelope (correctionEnvelope.ts) — the unit, the
   * verdict, the evidence the check read, and the scope the
   * correction is bounded to — and keeps it for the run's record.
   * `revision` is the count after this return (1 = the first).
   * Returning null (or not providing the hook) keeps the plain
   * return (revisionRequest).
   */
  revisionMessage?(verdict: Verdict, revision: number): Promise<string | null> | string | null;
  /** What the model is told after a turn with neither text nor a tool call. */
  nudge?: string;
  /**
   * The shape check of a plain answer, before it may end the run
   * (clayVoice.ts's reply contract). A non-null answer is the
   * correction the model is sent instead of finishing; the loop asks
   * once per call, so a second answer ends the run whatever its shape.
   */
  replyCheck?(text: string): string | null | Promise<string | null>;
  /** Whether the model this loop calls takes image blocks in a
   *  tool_result. Anthropic's API does; a Worker's own model endpoint
   *  may not, so a driver says true only for the former. Absent: false
   *  — pictures are not passed and the result says so. */
  acceptsImages?: boolean;
  /** Optional slice-carry hook (D7): when true, the call is deferred to
   *  the next slice via SavedPending{ approved: true } (no approval card)
   *  so it runs with a fresh 110s slice. */
  deferToNextSlice?(call: ToolCall): boolean;
  /** Optional parallel-safety classifier (tools-07 & tools-11): returns true
   *  for side-effect-free reads that may run concurrently via Promise.all.
   *  Calls returning false execute sequentially in tool_use order with per-call
   *  deadline checks, and are refused when invoked by a programmatic caller. */
  parallelSafe?(call: ToolCall): boolean;
  /** Optional turn-reminder hook (chat-turn-reminder): called right after
   *  appending the turn's tool_result user message so the driver can append a
   *  `clear_at: "next_user_message"` system reminder without rewriting history. */
  afterToolResults?(ctx: { messages: Msg[]; turns: number; silentToolTurns: number }): Msg | null | Promise<Msg | null>;
}

export interface Verdict {
  pass: boolean;
  gaps: string[];
  /**
   * The v3 scoring the verifier gave in the same answer (run-agent/
   * verify.ts reads it; _shared/runVerdict.ts defines the sealed
   * shapes): one result per Checks item as the answer named it —
   * alignment to the declared items is the driver's, at its seam —
   * and one depth per artifact, named by TITLE here because the
   * verifier never sees artifact ids. Optional: a verdict from the
   * mechanical check, or an answer without the blocks, carries none,
   * and the loop's pass/fail behaviour never depends on them.
   */
  checks?: { item: string; result: "pass" | "partial" | "fail" }[];
  deliverables?: { artifactTitle: string; depth: "substantial" | "thin" | "empty"; note: string }[];
}

/** How many times a run's "completed" may be sent back before it stands. */
export const MAX_REVISIONS = 2;

export interface LoopLimits {
  /** Turns this invocation may take before yielding to a continuation. */
  maxTurnsThisCall: number;
  /** Turns the whole run may take. */
  maxTotalTurns: number;
  /** ms since epoch; yield once past it so the platform never cuts us off. */
  deadline: number;
  /** The least time a model call needs: with less left before the
   *  deadline, a slice that has already taken a turn yields instead of
   *  starting a call the deadline would cut off (whose output would be
   *  paid for and thrown away). Absent: calls start until the deadline. */
  minCallMs?: number;
  /** The least time left in a slice required before invoking deps.verify
   *  on a completed finish (run-slice-guard). With less time left, finish
   *  is deferred cleanly to the next slice rather than skipping verification. */
  minVerifyMs?: number;
  /** Maximum verification send-backs before a completed finish stands (D12; default MAX_REVISIONS = 2). */
  maxRevisions?: number;
  /** Optional clock override for deterministic tests; defaults to Date.now. */
  now?: () => number;
}

export interface LoopState {
  messages: Msg[]; turns: number; nudges: number;
  /** Times the verifier has sent a finish back. */
  revisions?: number;
  /** Model calls in a row that the slice's own deadline cut off
   *  (isSliceAbort). Drivers keep it with the transcript: a generation
   *  too long for any slice must stop, not hand itself on forever. */
  sliceAborts?: number;
}

/** How many model calls in a row the slice deadline may cut off before
 *  the cut is an error the driver settles, rather than a hand-off. */
export const MAX_SLICE_ABORTS = 2;

/**
 * Pure. Whether a model call failed because this invocation's own slice
 * deadline aborted it — the call's signal is the slice's
 * (AbortSignal.timeout up to the deadline) — rather than because the
 * API or the network failed. Judged by the clock as well as the error,
 * so a real failure that happens to mention an abort early in the slice
 * is never mistaken for a hand-off.
 */
export function isSliceAbort(e: unknown, deadline: number, now: number): boolean {
  if (now < deadline - 2_000) return false;
  const err = e as { name?: unknown; message?: unknown; constructor?: { name?: unknown } } | null;
  const name = String(err?.name ?? err?.constructor?.name ?? "");
  const message = String(err?.message ?? e ?? "");
  return /AbortError|TimeoutError|APIUserAbortError/.test(name) || /abort|timed? ?out/i.test(message);
}

export interface PendingApproval {
  /** The external writes waiting, in the order the model asked for them. */
  calls: ToolCall[];
  /** Results of the same turn's other tools, already run. */
  partial: ToolResult[];
}

export type LoopOutcome =
  | { kind: "finished"; finish: FinishPayload }
  | {
      kind: "approval"; pending: PendingApproval;
      /** Set when the wait is a circuit-breaker trip (B11), not an
       *  approval composition's ask: the call that tripped and the
       *  one-line reason the run rests on. The pending is decided the
       *  same way — approve continues the batch, reject stops it. */
      breaker?: { call: ToolCall; reason: string };
    }
  | {
      kind: "question"; pending: PendingApproval;
      /** The ticket each pending question call filed, in call order:
       *  the pending's calls are the unanswered ask_question calls,
       *  and a ticket's answer is what resumes the run as that call's
       *  tool result. Two calls that asked the same question share
       *  one ticket (the ticket layer dedups) and both are answered
       *  by its one answer. */
      tickets: { callId: string; ticketId: string }[];
    }
  | {
      /** Delegated child runs being awaited (D4): chat driver rests in
       *  `awaiting_runs` and resumes when tick wakes it on settlement/timeout. */
      kind: "children";
      pending: PendingApproval;
      waits: { callId: string; runIds: string[]; timeoutMinutes: number; backlog?: string[] }[];
    }
  | {
      /** Calls carried cleanly to the next slice without an approval card (D7). */
      kind: "deferred";
      pending: PendingApproval;
    }
  | { kind: "yield" }
  | { kind: "limit" }
  | { kind: "budget" }
  | { kind: "cancelled"; partialText?: string }
  | { kind: "giveup"; failureClass: string; detail: string }
  | { kind: "refusal"; detail: string; category?: string | null };

export function toolCalls(content: Block[]): ToolCall[] {
  return content
    .filter((b) => b.type === "tool_use" && typeof b.id === "string" && typeof b.name === "string")
    .map((b) => {
      const rawCaller = b.caller && typeof b.caller === "object" && !Array.isArray(b.caller)
        ? (b.caller as { type?: unknown; tool_id?: unknown })
        : null;
      const caller = rawCaller && typeof rawCaller.type === "string"
        ? { type: rawCaller.type, ...(typeof rawCaller.tool_id === "string" ? { tool_id: rawCaller.tool_id } : {}) }
        : undefined;
      return {
        id: b.id as string,
        name: b.name as string,
        input: b.input && typeof b.input === "object" && !Array.isArray(b.input) ? (b.input as Record<string, unknown>) : {},
        ...(caller ? { caller } : {}),
      };
    });
}

function textOf(content: Block[]): string {
  return content.filter((b) => b.type === "text" && typeof b.text === "string").map((b) => b.text as string).join("\n").trim();
}

/**
 * Pure. Order the turn's results to match the order of its tool_use blocks —
 * the API pairs them by id, but a stable order keeps transcripts readable.
 */
export function orderResults(calls: ToolCall[], results: ToolResult[]): ToolResult[] {
  const byId = new Map(results.map((r) => [r.tool_use_id, r]));
  return calls.map((c) => byId.get(c.id) ?? { type: "tool_result", tool_use_id: c.id, content: "No result.", is_error: true });
}

export async function runLoop(state: LoopState, deps: LoopDeps, limits: LoopLimits): Promise<LoopOutcome> {
  const clock = limits.now ?? Date.now;
  let turnsThisCall = 0;
  let silentToolTurns = 0;
  let replyChecked = false;
  while (true) {
    if (await deps.cancelled()) return { kind: "cancelled" };
    // A give-up (B13) is checked before the budget: the run's failure
    // contract ran out, which is a failure to settle — never a pause
    // a resume could mistake for patience left.
    const giveUp = deps.giveUp?.();
    if (giveUp) return { kind: "giveup", failureClass: giveUp.failureClass, detail: giveUp.detail };
    if (deps.budgetExceeded()) return { kind: "budget" };
    if (state.turns >= limits.maxTotalTurns) return { kind: "limit" };
    if (turnsThisCall >= limits.maxTurnsThisCall || clock() >= limits.deadline) return { kind: "yield" };
    // The first turn of a slice always runs, so a slice can never hand
    // on without progress; later turns need room for a whole call.
    if (turnsThisCall > 0 && limits.minCallMs && clock() >= limits.deadline - limits.minCallMs) return { kind: "yield" };

    let turn: ModelTurn;
    try {
      turn = await deps.callModel(state.messages);
    } catch (e) {
      // A call the slice deadline cut off is a hand-off, not a failure:
      // nothing of it was appended, so the transcript is as it was and
      // the continuation makes the same call afresh. Twice in a row
      // means no slice can hold it, and the error goes to the driver.
      if (isSliceAbort(e, limits.deadline, clock())) {
        const nextAborts = (state.sliceAborts ?? 0) + 1;
        const gaveUp = (state.sliceAborts ?? 0) >= MAX_SLICE_ABORTS;
        await deps.onSliceAbort?.({ sliceAborts: nextAborts, gaveUp });
        if (!gaveUp) {
          state.sliceAborts = nextAborts;
          return { kind: "yield" };
        }
      }
      throw e;
    }
    state.sliceAborts = 0;
    // G6 / CUX-02: when the driver aborted the model call on user cancel,
    // record any partial input usage and exit without appending half-finished
    // assistant blocks to state.messages.
    if (turn.aborted) {
      if (turn.usage && Object.keys(turn.usage).length > 0) {
        await deps.onUsage(turn.usage, turn.meta);
      }
      const partial = turn.partialText ? stripInterruptedMarker(turn.partialText) : "";
      return { kind: "cancelled", ...(partial ? { partialText: partial } : {}) };
    }
    state.turns++;
    turnsThisCall++;
    await deps.onUsage(turn.usage, turn.meta);
    state.messages.push({ role: "assistant", content: turn.content });

    if (turn.stop_reason === "refusal") {
      return {
        kind: "refusal",
        detail: textOf(turn.content) || "The model declined this request.",
        ...(turn.meta?.stopDetailsCategory ? { category: turn.meta.stopDetailsCategory } : {}),
      };
    }

    const calls = toolCalls(turn.content);
    // A long server-tool turn (web search) paused mid-way, or server-side
    // compaction paused after emitting its compaction block (chat-compaction):
    // send the conversation back verbatim and let the model carry on.
    if (calls.length === 0 && (turn.stop_reason === "pause_turn" || turn.stop_reason === "compaction")) {
      await deps.afterTurn?.();
      continue;
    }
    if (calls.length === 0) {
      if (turn.stop_reason === "max_tokens") {
        state.messages.push({ role: "user", content: `${HARNESS_CONTINUE_MARK}出力が上限で途中まで切れました。続きを、小さく分けて進めてください。` });
        continue;
      }
      // A plain answer with no tool call is the end of the run: there is no
      // way to force a tool on current models, and the text is the reply.
      const text = textOf(turn.content);
      // The check never costs the answer: when no further turn could
      // run in this call (budget, turn limits, the slice's deadline),
      // the reply stands as it is.
      const roomForRevision = !deps.budgetExceeded() && state.turns < limits.maxTotalTurns
        && turnsThisCall < limits.maxTurnsThisCall && clock() < limits.deadline;
      if (text && deps.replyCheck && !replyChecked && roomForRevision) {
        replyChecked = true;
        const correction = await deps.replyCheck(text);
        if (correction) {
          state.messages.push({ role: "user", content: correction });
          continue;
        }
      }
      if (text) return { kind: "finished", finish: { outcome: "completed", summary: text.split("\n")[0].slice(0, 200), message: text } };
      if (state.nudges++ >= 2) return { kind: "finished", finish: { outcome: "blocked", summary: "応答がありませんでした", message: "エージェントが応答を返しませんでした。" } };
      state.messages.push({ role: "user", content: deps.nudge ?? "道具を使って作業を進め、終わったら finish を呼んでください。" });
      continue;
    }

    if (turn.stop_reason === "max_tokens") {
      // A turn cut off at the output limit may carry a tool call whose
      // input is a truncated shell — the API assembles what arrived of
      // the JSON stream, which can be an empty or partial object.
      // Executing it would file a failure the work never chose and
      // teach the model from a call it never made (DEF-P1-001's tail
      // risk). Answer every call as not executed and let the model
      // retry in smaller pieces, the same shape as the no-call
      // max_tokens continuation above.
      const results: ToolResult[] = [];
      for (const c of calls) {
        await deps.events?.toolCall(c);
        const content = "出力が上限で途中まで切れたため、この呼び出しは実行されませんでした。引数を小さく分けて、もう一度呼び直してください。";
        await deps.events?.toolResult(c, { isError: true, content });
        results.push({ type: "tool_result", tool_use_id: c.id, content, is_error: true });
      }
      state.messages.push({ role: "user", content: orderResults(calls, results) });
      await deps.afterTurn?.();
      continue;
    }

    // G6 / CUX-02: re-check cancelled immediately after callModel returned
    // tool_use blocks. Never run any tool after the person pressed Stop;
    // pair every tool_use with an is_error tool_result (append-only).
    if (await deps.cancelled()) {
      const results: ToolResult[] = [];
      for (const c of calls) {
        await deps.events?.toolCall(c);
        await deps.events?.toolResult(c, { isError: true, content: STOP_NOT_RUN_MESSAGE });
        results.push({ type: "tool_result", tool_use_id: c.id, content: STOP_NOT_RUN_MESSAGE, is_error: true });
      }
      state.messages.push({ role: "user", content: orderResults(calls, results) });
      return { kind: "cancelled" };
    }

    // The arguments are checked against each tool's own definition
    // before anything else is decided about the call — every tool, the
    // catalog's, a connection's, the driver's own (finish, ask_question)
    // — so a call that misnames or omits an argument neither runs nor
    // waits for a person or trips a breaker; its answer carries the
    // definition, and the model calls again within the same turn budget.
    // The index lists deferred tools by name, and a model that calls one
    // from the index alone has never seen its schema: this is where it
    // learns it.
    const refused: ToolResult[] = [];
    const valid: ToolCall[] = [];
    for (const c of calls) {
      const problem = deps.argumentsProblem?.(c) ?? null;
      if (problem) {
        await deps.events?.toolCall(c);
        await deps.events?.toolResult(c, { isError: true, content: problem });
        refused.push({ type: "tool_result", tool_use_id: c.id, content: problem, is_error: true });
        continue;
      }
      // tools-11: programmatic calls from code_execution may ONLY invoke
      // read-only (parallelSafe) tools and must never pause for approval/question.
      if (isProgrammaticCaller(c)) {
        const kind = deps.kindOf(c.name);
        const isReadOnly = deps.parallelSafe ? deps.parallelSafe(c) : kind === "read";
        if (!isReadOnly || kind === "write" || kind === "question" || kind === "finish" || kind === "await") {
          await deps.events?.toolCall(c);
          await deps.events?.toolResult(c, { isError: true, content: PROGRAMMATIC_WRITE_REFUSAL });
          refused.push({ type: "tool_result", tool_use_id: c.id, content: PROGRAMMATIC_WRITE_REFUSAL, is_error: true });
          continue;
        }
      }
      valid.push(c);
    }

    const writeCalls = valid.filter((c) => deps.kindOf(c.name) === "write");
    // The breaker is consulted before the approval gate (§6's
    // ordering), and before anything in the turn executes: one trip
    // holds the turn's writes as a unit, including any the gate would
    // have let run unasked — a tripped run performs no further writes
    // until a person answers.
    let breaker: { call: ToolCall; reason: string } | null = null;
    if (deps.breakerHold) {
      for (const c of writeCalls) {
        const hold = await deps.breakerHold(c);
        if (hold) { breaker = { call: c, reason: hold.reason }; break; }
      }
    }
    const writes: ToolCall[] = [];
    if (breaker) writes.push(...writeCalls);
    else {
      for (const c of writeCalls) {
        if (await deps.needsApproval(c)) writes.push(c);
      }
    }
    const finishCall = valid.find((c) => deps.kindOf(c.name) === "finish");
    const questionCalls = valid.filter((c) => deps.kindOf(c.name) === "question");
    const awaitCalls = valid.filter((c) => deps.kindOf(c.name) === "await");
    const deferredCalls = deps.deferToNextSlice
      ? valid.filter((c) => !writes.includes(c) && c !== finishCall && !questionCalls.includes(c) && !awaitCalls.includes(c) && deps.deferToNextSlice!(c))
      : [];
    const immediate = valid.filter((c) => !writes.includes(c) && c !== finishCall && !questionCalls.includes(c) && !awaitCalls.includes(c) && !deferredCalls.includes(c));

    // EVO-07: persist the trailing assistant tool_use message before mutating
    // tools run so a crash mid-turn can be reconciled idempotently on resume.
    if (immediate.length > 0 && deps.beforeTools) {
      await deps.beforeTools(immediate);
    }

    const runOneImmediate = async (c: ToolCall): Promise<ToolResult> => {
      await deps.events?.toolCall(c);
      try {
        const r = await deps.execute(c);
        await deps.events?.toolResult(c, { isError: !!r.is_error, content: r.content });
        return { type: "tool_result", tool_use_id: c.id, content: toolResultContent(r.content, r.images, deps.acceptsImages ?? false), ...(r.is_error ? { is_error: true } : {}) };
      } catch (e) {
        const content = `Error: ${e instanceof Error ? e.message : String(e)}`;
        await deps.events?.toolResult(c, { isError: true, content });
        return { type: "tool_result", tool_use_id: c.id, content, is_error: true };
      }
    };

    // tools-07: when deps.parallelSafe is supplied, run side-effect-free reads
    // concurrently and stateful/write calls sequentially in tool_use order with
    // per-call deadline checks so slice cuts never leave unmatched tool_use ids.
    const results: ToolResult[] = [];
    if (deps.parallelSafe) {
      const parallelReads = immediate.filter((c) => deps.parallelSafe!(c));
      const serialCalls = immediate.filter((c) => !deps.parallelSafe!(c));
      if (parallelReads.length > 0) {
        results.push(...(await Promise.all(parallelReads.map(runOneImmediate))));
      }
      for (const c of serialCalls) {
        if (clock() >= limits.deadline) {
          await deps.events?.toolCall(c);
          await deps.events?.toolResult(c, { isError: true, content: SERIAL_DEADLINE_REFUSAL });
          results.push({ type: "tool_result", tool_use_id: c.id, content: SERIAL_DEADLINE_REFUSAL, is_error: true });
          continue;
        }
        results.push(await runOneImmediate(c));
      }
    } else {
      results.push(...(await Promise.all(immediate.map(runOneImmediate))));
    }
    results.push(...refused);

    if (writes.length > 0) {
      // A run rests in exactly one wait at a time: while writes wait
      // for a decision, a question or awaitRuns is not filed — it is answered as
      // not yet askable, and the model calls again once the decision lands.
      for (const c of questionCalls) {
        results.push({ type: "tool_result", tool_use_id: c.id, content: "承認待ちの操作があるため、質問はまだ出せません。承認の結果を受け取ってから、あらためて ask_question で質問してください。", is_error: true });
      }
      for (const c of awaitCalls) {
        results.push({ type: "tool_result", tool_use_id: c.id, content: "承認待ちの操作があるため、まだ待機できません。承認の結果を受け取ってから awaitRuns を呼んでください。", is_error: true });
      }
      for (const c of deferredCalls) {
        results.push({ type: "tool_result", tool_use_id: c.id, content: "承認待ちの操作があるため、調査は次のターンで実行してください。", is_error: true });
      }
      // A finish in the same turn as writes waiting for approval is
      // premature: answer it as not yet done, and stop for the person.
      if (finishCall) {
        results.push({ type: "tool_result", tool_use_id: finishCall.id, content: "承認待ちの操作があるため、まだ完了できません。承認の結果を受け取ってから finish してください。", is_error: true });
      }
      return { kind: "approval", pending: { calls: writes, partial: results }, ...(breaker ? { breaker } : {}) };
    }

    // Question calls run now — filing the ticket IS their execution —
    // but a filed question's tool result is not known yet: it is the
    // person's answer, appended when the answer resumes the run. A
    // question that could not be filed (its shape refused) is an
    // ordinary error result the model can correct, and rests nothing.
    const filed: { call: ToolCall; ticketId: string }[] = [];
    for (const c of questionCalls) {
      let r: ExecResult;
      await deps.events?.toolCall(c);
      try { r = await deps.execute(c); } catch (e) {
        r = { content: `Error: ${e instanceof Error ? e.message : String(e)}`, is_error: true };
      }
      await deps.events?.toolResult(c, { isError: !!r.is_error, content: r.content });
      if (r.question && !r.is_error) filed.push({ call: c, ticketId: r.question.ticketId });
      else results.push({ type: "tool_result", tool_use_id: c.id, content: r.content, ...(r.is_error ? { is_error: true } : {}) });
    }
    if (filed.length > 0) {
      for (const c of awaitCalls) {
        results.push({ type: "tool_result", tool_use_id: c.id, content: "質問への回答を待っているため、awaitRuns は回答後に呼んでください。", is_error: true });
      }
      for (const c of deferredCalls) {
        results.push({ type: "tool_result", tool_use_id: c.id, content: "質問への回答を待っているため、調査は回答後に実行してください。", is_error: true });
      }
      // A finish in the same turn as a filed question is premature in
      // the same way: the answer may change what "done" means here.
      if (finishCall) {
        results.push({ type: "tool_result", tool_use_id: finishCall.id, content: "質問への回答を待っているため、まだ完了できません。回答を受け取ってから finish してください。", is_error: true });
      }
      return {
        kind: "question",
        pending: { calls: filed.map((f) => f.call), partial: results },
        tickets: filed.map((f) => ({ callId: f.call.id, ticketId: f.ticketId })),
      };
    }

    // D7: calls deferred to a fresh 110s slice (e.g. explore when slice time is tight)
    if (deferredCalls.length > 0) {
      for (const c of awaitCalls) {
        results.push({ type: "tool_result", tool_use_id: c.id, content: "調査を次のスライスへ引き継ぐため、awaitRuns はその後で呼んでください。", is_error: true });
      }
      if (finishCall) {
        results.push({ type: "tool_result", tool_use_id: finishCall.id, content: "調査を実行してから完了してください。", is_error: true });
      }
      return { kind: "deferred", pending: { calls: deferredCalls, partial: results } };
    }

    // D4: awaitRuns calls — if all target runs are already settled, execute()
    // returns the report immediately (no r.awaiting); otherwise the loop rests
    // in `children` so the chat driver parks in `awaiting_runs`.
    if (awaitCalls.length > 0) {
      const awaited: { call: ToolCall; runIds: string[]; timeoutMinutes: number; backlog?: string[] }[] = [];
      for (const c of awaitCalls) {
        let r: ExecResult;
        await deps.events?.toolCall(c);
        try { r = await deps.execute(c); } catch (e) {
          r = { content: `Error: ${e instanceof Error ? e.message : String(e)}`, is_error: true };
        }
        await deps.events?.toolResult(c, { isError: !!r.is_error, content: r.content });
        if (r.awaiting && !r.is_error) {
          awaited.push({ call: c, runIds: r.awaiting.runIds, timeoutMinutes: r.awaiting.timeoutMinutes, ...(r.awaiting.backlog ? { backlog: r.awaiting.backlog } : {}) });
        } else {
          results.push({ type: "tool_result", tool_use_id: c.id, content: r.content, ...(r.is_error ? { is_error: true } : {}) });
        }
      }
      if (awaited.length > 0) {
        if (finishCall) {
          results.push({ type: "tool_result", tool_use_id: finishCall.id, content: "委任した実行の完了を待っているため、結果を受け取ってから完了してください。", is_error: true });
        }
        return {
          kind: "children",
          pending: { calls: awaited.map((w) => w.call), partial: results },
          waits: awaited.map((w) => ({ callId: w.call.id, runIds: w.runIds, timeoutMinutes: w.timeoutMinutes, ...(w.backlog ? { backlog: w.backlog } : {}) })),
        };
      }
    }

    if (finishCall) {
      await deps.events?.toolCall(finishCall);
      const r = await deps.execute(finishCall);
      await deps.events?.toolResult(finishCall, { isError: !!r.is_error, content: r.content });
      // A "completed" is gated before it may stand. The mechanical check
      // goes first: what code can evaluate (the claims' sources and
      // freshness) is never asked of the model, and a finish it fails is
      // sent back on the mechanical findings alone — the verifier is not
      // consulted for that finish. Only a mechanically sound finish is
      // read by the second reader, for the semantic remainder.
      const maxRevisions = limits.maxRevisions ?? MAX_REVISIONS;
      if (r.finish?.outcome === "completed" && (state.revisions ?? 0) < maxRevisions && (deps.mechanicalCheck || deps.verify)) {
        let verdict: Verdict | null = null;
        const mechanical = await deps.mechanicalCheck?.(r.finish);
        if (mechanical && mechanical.gaps.length) verdict = { pass: false, gaps: mechanical.gaps };
        else if (deps.verify) {
          // run-slice-guard: never let a tight slice deadline silently skip
          // verification. If too little time remains (or verify itself hits the
          // slice deadline), answer finish with a retryable tool_result so
          // messages stay append-only and yield cleanly to the next slice.
          const deferVerify = async () => {
            results.push({
              type: "tool_result",
              tool_use_id: finishCall.id,
              is_error: true,
              content: "スライスの残り時間が足りないため、完了検証を次のスライスへ引き継ぎます。同じ内容で finish をもう一度呼んでください。",
            });
            state.messages.push({ role: "user", content: orderResults(calls, results) });
            await deps.afterTurn?.();
            return { kind: "yield" as const };
          };
          if (limits.minVerifyMs && clock() >= limits.deadline - limits.minVerifyMs) {
            return await deferVerify();
          }
          try {
            verdict = await deps.verify(r.finish);
          } catch (e) {
            if (isSliceAbort(e, limits.deadline, clock())) {
              return await deferVerify();
            }
            throw e;
          }
        }
        if (verdict && !verdict.pass) {
          state.revisions = (state.revisions ?? 0) + 1;
          const content = (await deps.revisionMessage?.(verdict, state.revisions)) ?? revisionRequest(verdict);
          results.push({ type: "tool_result", tool_use_id: finishCall.id, is_error: true, content });
          state.messages.push({ role: "user", content: orderResults(calls, results) });
          await deps.afterTurn?.();
          continue;
        }
      }
      results.push({ type: "tool_result", tool_use_id: finishCall.id, content: r.content, ...(r.is_error ? { is_error: true } : {}) });
      state.messages.push({ role: "user", content: orderResults(calls, results) });
      if (r.finish) return { kind: "finished", finish: r.finish };
      await deps.afterTurn?.();
      continue;
    }

    if (textOf(turn.content).trim()) silentToolTurns = 0;
    else silentToolTurns++;
    state.messages.push({ role: "user", content: orderResults(calls, results) });
    if (deps.afterToolResults) {
      const reminder = await deps.afterToolResults({ messages: state.messages, turns: state.turns, silentToolTurns });
      if (reminder) state.messages.push(reminder);
    }
    await deps.afterTurn?.();
  }
}

/** Pure. What the agent is told when a finish is sent back, in the
 *  plain form — the drivers that know the unit render the correction
 *  envelope instead (LoopDeps.revisionMessage). */
export function revisionRequest(verdict: Verdict): string {
  const gaps = verdict.gaps.length ? verdict.gaps.map((g) => `- ${g}`).join("\n") : "- 任務の完了条件を満たしていません。";
  return `完了はまだ受け付けられません。検証で次の不足が見つかりました。\n${gaps}\n\n道具を使って不足を埋め、成果物と報告を直してから、もう一度 finish を呼んでください。報告する事実は finish の claims に出典と取得時刻を付けて挙げ、どうしても確かめられない点は finish の unconfirmed に挙げてください。`;
}

/**
 * After a person decided on a pending approval: append the single user
 * message that answers the paused turn — the results of the tools that ran
 * then, and the results of the writes now executed (or rejected). The
 * question rest (B12) resumes through this same append: the pending's
 * partial results plus one tool result per question call, carrying the
 * person's answer verbatim.
 */
export function appendDecisionResults(
  state: LoopState,
  pending: PendingApproval,
  writeResults: ToolResult[],
  trailingUserText?: string | null,
): void {
  const last = state.messages[state.messages.length - 1];
  const calls = last && last.role === "assistant" && Array.isArray(last.content) ? toolCalls(last.content) : [];
  const ordered: Block[] = orderResults(calls, [...pending.partial, ...writeResults]);
  if (trailingUserText?.trim()) ordered.push({ type: "text", text: trailingUserText.trim() });
  state.messages.push({ role: "user", content: ordered });
}

/**
 * Pure. Checks Anthropic's strict 1:1 tool_use -> tool_result invariant across
 * an append-only transcript (D4): every assistant message containing tool_use
 * blocks must be immediately followed by a user message containing exactly one
 * matching tool_result for each tool_use id (unless it is the very last message
 * while resting on a pending approval/question/children wait).
 */
export function transcriptWellFormed(
  messages: readonly Msg[],
  opts?: { allowTrailingToolUse?: boolean },
): { ok: true } | { ok: false; reason: string } {
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (m.role !== "assistant" || !Array.isArray(m.content)) continue;
    const useIds = m.content
      .filter((b) => b.type === "tool_use" && typeof b.id === "string" && b.id)
      .map((b) => b.id as string);
    if (!useIds.length) continue;
    const next = messages[i + 1];
    if (!next) {
      if (opts?.allowTrailingToolUse) continue;
      return { ok: false, reason: `assistant message #${i} has ${useIds.length} unanswered tool_use block(s)` };
    }
    if (next.role !== "user" || !Array.isArray(next.content)) {
      return { ok: false, reason: `assistant tool_use at #${i} is not followed by a user tool_result message` };
    }
    const resultIds = new Set<string>();
    for (const b of next.content) {
      if (b.type === "tool_result" && typeof b.tool_use_id === "string") {
        if (resultIds.has(b.tool_use_id)) {
          return { ok: false, reason: `duplicate tool_result for ${b.tool_use_id} at #${i + 1}` };
        }
        resultIds.add(b.tool_use_id);
      }
    }
    for (const id of useIds) {
      if (!resultIds.has(id)) {
        return { ok: false, reason: `missing tool_result for ${id} at #${i + 1}` };
      }
    }
    if (resultIds.size !== useIds.length) {
      return { ok: false, reason: `orphan tool_result at #${i + 1} (expected ${useIds.length}, got ${resultIds.size})` };
    }
  }
  return { ok: true };
}

/** Pure. A stable hash input for a batch of writes, so a decision binds to exactly what was shown. */
export function canonicalCalls(calls: ToolCall[]): string {
  const sortKeys = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(sortKeys);
    if (v && typeof v === "object") {
      return Object.fromEntries(Object.keys(v as Record<string, unknown>).sort().map((k) => [k, sortKeys((v as Record<string, unknown>)[k])]));
    }
    return v;
  };
  return JSON.stringify(calls.map((c) => ({ id: c.id, name: c.name, input: sortKeys(c.input) })));
}
