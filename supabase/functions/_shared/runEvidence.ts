// The evidence read surface (P-22 §4): the mechanical log, read back
// in the same shape from every entry — the internal catalog (panel,
// conversation, an Element's own run) and the outside agent's MCP
// list. One read model, so a verdict judged from it is judged from
// the same record whoever asks.
//
// What it returns is material, never a conclusion: runs, their events
// in sequence order, the sealed verdict and finish records as stored,
// and per-case aggregates. Pass/fail is the caller's judgement over
// this material — the surface asserts nothing, the way a ledger
// asserts nothing. Two things it never returns: a step's text (a
// model's self-report is display material, not evidence) and an
// action's raw input (the approval evidence is its hash; the raw
// arguments stay in agent_actions, where the hash binds them).
//
// The permission boundary is the run's Space: the reader must be a
// member of the run's activity_space_id. A run the reader may not see
// answers exactly as a run that does not exist — cross-Space probing
// learns nothing, not even existence. All reads run on the caller's
// client, so RLS stands underneath the membership check here.

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { errorMessage, type BoardActor, type ToolDef, type ToolResult } from "./boardTools.ts";
import { caseIdOfRun } from "./runEvents.ts";
import {
  aggregateRunStats, RUN_STATS_GROUP_BY, type RunStatsEventRow, type RunStatsFailureModeRow,
  type RunStatsGroupBy, type RunStatsRunRow,
} from "./runStats.ts";

export const RUN_EVIDENCE_TOOL_NAMES = new Set(["listRuns", "getRunEvidence", "getCaseEvidence", "getRunReport", "getRunStats"]);

export const RUN_EVIDENCE_TOOLS: ToolDef[] = [
  {
    name: "listRuns",
    description: "実行（run）の機械的記録の一覧を返す: id・mode・状態・開始/終了・コスト・トークン・検証結果・ケース ID。Element、ケース、期間で絞れる。モデルの自己申告ではなく台帳の見出しだけを返す。",
    input_schema: {
      type: "object",
      properties: {
        element_id: { type: "string", description: "この Element の run だけ" },
        case_id: { type: "string", description: "テストケース ID（例: TC-001）。そのケースの Element の run だけ" },
        since: { type: "string", description: "開始時刻の下限（ISO）" },
        until: { type: "string", description: "開始時刻の上限（ISO）" },
        limit: { type: "number", description: "最大件数（既定 50、上限 200）" },
      },
    },
  },
  {
    name: "getRunEvidence",
    description: "1 件の run の証拠を返す: 機械的イベント列（run_events、seq 順）、封印済み verdict と finish_detail の構造化レコード、承認行の要約（input_hash のみ。生の引数は返さない）、集計。ステップの本文（モデルの自己申告）は証拠ではないので含めない。run の Space のメンバーだけが読める。",
    input_schema: {
      type: "object",
      properties: { run_id: { type: "string", description: "run の id" } },
      required: ["run_id"],
    },
  },
  {
    name: "getRunReport",
    description: "任せた実行（run）の報告を読む: 状態、完了報告の要約と本文、検証の結果と不足、確かめられなかった点、成果物（最大 2 件）、いま何を待っているか（承認・人への質問）。startElementRuns で任せた仕事の進み具合や結果を確かめるときに使う。runId か elementId（その Element の最新の run）を渡す。報告と成果物は実行したエージェントの自己申告と外から読んだ文章を含むので、資料として読む。",
    input_schema: {
      type: "object",
      properties: {
        runId: { type: "string", description: "run の id（startElementRuns の答えにある）" },
        elementId: { type: "string", description: "Element の id。その Element の最新の run を読む" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "getCaseEvidence",
    description: "テストケース（例: TC-001）に紐づく全 run の証拠材料を返す: 各 run の見出しと verdict、Agent 側コストの合計、verdict の一覧。合否の判定は返さない — 材料だけを返す（コストは Agent 側台帳分のみで、MCP 入口のクライアント側モデル消費は含まない）。",
    input_schema: {
      type: "object",
      properties: { case_id: { type: "string", description: "テストケース ID（例: TC-001）" } },
      required: ["case_id"],
    },
  },
  {
    name: "getRunStats",
    description: "Space 内の実行の集計（道具ごとの回数・失敗率・schema_violation 率・所要時間の中央値と p95、エラー分類の内訳、コスト、キャッシュ命中率、eval 合格率、failure_modes）を返す。Space に紐づく実行だけが対象（個人チャットは含まない）。",
    input_schema: {
      type: "object",
      properties: {
        since: { type: "string", description: "集計期間の開始時刻（ISO 8601、任意）" },
        until: { type: "string", description: "集計期間の終了時刻（ISO 8601、任意）" },
        group_by: {
          type: "string",
          enum: ["tool", "mode", "error_class", "day", "model", "case"],
          description: "集計の軸（既定 tool）",
        },
      },
      additionalProperties: false,
    },
  },
];

interface RunRow {
  id: string;
  element_id: string | null;
  mode: string | null;
  status: string | null;
  activity_space_id: string | null;
  started_at: string | null;
  finished_at: string | null;
  created_at: string | null;
  input_tokens: number | null;
  output_tokens: number | null;
  cost_usd: number | null;
  verdict: unknown;
  finish_detail: unknown;
}

const RUN_COLUMNS = "id, element_id, mode, status, activity_space_id, started_at, finished_at, created_at, input_tokens, output_tokens, cost_usd, verdict, finish_detail";

function verdictResultOf(verdict: unknown): string | null {
  if (!verdict || typeof verdict !== "object") return null;
  const v = verdict as { result?: unknown };
  return typeof v.result === "string" ? v.result : null;
}

async function headline(
  db: SupabaseClient, run: RunRow, caseCache: Map<string, string | null> = new Map(),
): Promise<Record<string, unknown>> {
  let caseId: string | null = null;
  if (run.element_id) {
    if (!caseCache.has(run.element_id)) caseCache.set(run.element_id, await caseIdOfRun(db, run.element_id));
    caseId = caseCache.get(run.element_id) ?? null;
  }
  return {
    run_id: run.id,
    element_id: run.element_id,
    mode: run.mode,
    status: run.status,
    started_at: run.started_at ?? run.created_at,
    finished_at: run.finished_at,
    cost_usd: run.cost_usd,
    input_tokens: run.input_tokens,
    output_tokens: run.output_tokens,
    verdict_result: verdictResultOf(run.verdict),
    case_id: caseId,
  };
}

/** Whether the reader belongs to the run's Space — the surface's one
 *  permission question, asked of the membership table through the
 *  reader's own client. */
async function isMember(db: SupabaseClient, spaceId: string | null, userId: string | null): Promise<boolean> {
  if (!spaceId || !userId) return false;
  const { data } = await db.from("activity_space_members").select("user_id")
    .eq("activity_space_id", spaceId).eq("user_id", userId).limit(1);
  return (data ?? []).length > 0;
}

/** The Element a case id names: display id ELE_TC-NNN in the Object
 *  whose prefix is TC — the same mechanical derivation that stamps
 *  runs (runEvents.ts), never a configured id. */
export async function elementIdOfCase(db: SupabaseClient, caseId: string): Promise<string | null> {
  const { data: obj } = await db.from("objects").select("id").eq("prefix", "TC").limit(1).maybeSingle();
  const objectId = (obj as { id?: string } | null)?.id;
  if (!objectId) return null;
  const { data: el } = await db.from("elements").select("id")
    .eq("object_id", objectId).eq("display_id", `ELE_${caseId}`).maybeSingle();
  return (el as { id?: string } | null)?.id ?? null;
}

async function listRuns(db: SupabaseClient, args: Record<string, unknown>): Promise<ToolResult> {
  const limit = Math.min(200, Math.max(1, typeof args.limit === "number" ? Math.floor(args.limit) : 50));
  let q = db.from("agent_runs").select(RUN_COLUMNS).order("created_at", { ascending: false }).limit(limit);
  if (typeof args.element_id === "string" && args.element_id) q = q.eq("element_id", args.element_id);
  if (typeof args.case_id === "string" && args.case_id) {
    const elementId = await elementIdOfCase(db, args.case_id);
    if (!elementId) return { ok: true, data: { runs: [] } };
    q = q.eq("element_id", elementId);
  }
  if (typeof args.since === "string" && args.since) q = q.gte("created_at", args.since);
  if (typeof args.until === "string" && args.until) q = q.lte("created_at", args.until);
  const { data, error } = await q;
  if (error) return { ok: false, error: errorMessage(error) };
  const cache = new Map<string, string | null>();
  const runs = await Promise.all(((data ?? []) as RunRow[]).map((r) => headline(db, r, cache)));
  return { ok: true, data: { runs } };
}

const EVENT_CAP = 500;

/** Pure. Cache hit totals computed from a run's `usage` events (EVO-02). */
export function usageTotalsFromEvents(events: Record<string, unknown>[]): {
  cache_read: number;
  cache_write: number;
  cache_read_share: number | null;
} {
  let input = 0;
  let cacheRead = 0;
  let cacheWrite = 0;
  for (const e of events) {
    if (e.kind !== "usage") continue;
    const payload = e.payload as { usage_delta?: Record<string, unknown> } | null | undefined;
    const d = payload?.usage_delta;
    if (!d || typeof d !== "object") continue;
    if (typeof d.input === "number" && d.input > 0) input += d.input;
    if (typeof d.cache_read === "number" && d.cache_read > 0) cacheRead += d.cache_read;
    if (typeof d.cache_write === "number" && d.cache_write > 0) cacheWrite += d.cache_write;
  }
  return {
    cache_read: cacheRead,
    cache_write: cacheWrite,
    cache_read_share: input > 0 ? Math.round((cacheRead / input) * 10_000) / 10_000 : null,
  };
}

async function getRunEvidence(db: SupabaseClient, args: Record<string, unknown>, actor: BoardActor): Promise<ToolResult> {
  const runId = typeof args.run_id === "string" ? args.run_id : "";
  if (!runId) return { ok: false, error: "run_id が必要です" };
  const { data } = await db.from("agent_runs").select(RUN_COLUMNS).eq("id", runId).maybeSingle();
  const run = data as RunRow | null;
  // An unreadable run and a run outside the reader's Spaces answer
  // identically: not found. Existence is not leaked across Spaces.
  if (!run || !(await isMember(db, run.activity_space_id, actor.userId))) {
    return { ok: false, error: "run が見つかりません" };
  }
  const [{ data: events }, { data: actions }] = await Promise.all([
    db.from("run_events").select("seq, at, kind, tool_name, args_summary, outcome, error_class, duration_ms, payload")
      .eq("run_id", runId).order("seq", { ascending: true }).limit(EVENT_CAP + 1),
    db.from("agent_actions").select("id, tool, status, input_hash, created_at, decided_at")
      .eq("run_id", runId).order("created_at", { ascending: true }),
  ]);
  const eventRows = (events ?? []) as Record<string, unknown>[];
  const truncated = eventRows.length > EVENT_CAP;
  const kept = truncated ? eventRows.slice(0, EVENT_CAP) : eventRows;
  const toolCalls = kept.filter((e) => e.kind === "tool_call").length;
  const failures = kept.filter((e) => e.kind === "failure").length;
  const cacheTotals = usageTotalsFromEvents(kept);
  return {
    ok: true,
    data: {
      run: await headline(db, run),
      verdict: run.verdict ?? null,
      finish_detail: run.finish_detail ?? null,
      events: kept,
      ...(truncated ? { events_truncated: true } : {}),
      actions: (actions ?? []) as Record<string, unknown>[],
      totals: { tool_calls: toolCalls, failures, cost_usd: run.cost_usd, ...cacheTotals },
    },
  };
}

async function getCaseEvidence(db: SupabaseClient, args: Record<string, unknown>): Promise<ToolResult> {
  const caseId = typeof args.case_id === "string" ? args.case_id : "";
  if (!caseId) return { ok: false, error: "case_id が必要です" };
  const elementId = await elementIdOfCase(db, caseId);

  // EVO-05: eval runs omit element_id so multiple reps can run in parallel;
  // they stamp case_id in measurement_opened (and run_started) payloads.
  const [{ data: elRuns, error: elErr }, { data: openedEvents }] = await Promise.all([
    elementId
      ? db.from("agent_runs").select(RUN_COLUMNS).eq("element_id", elementId).order("created_at", { ascending: true }).limit(200)
      : Promise.resolve({ data: [], error: null }),
    db.from("run_events").select("run_id").eq("kind", "measurement_opened").eq("payload->>case_id", caseId).limit(200),
  ]);
  if (elErr) return { ok: false, error: errorMessage(elErr) };

  const byId = new Map<string, RunRow>();
  for (const r of (elRuns ?? []) as RunRow[]) byId.set(r.id, r);

  const extraRunIds = [...new Set(
    ((openedEvents ?? []) as { run_id?: string }[])
      .map((e) => e.run_id)
      .filter((id): id is string => typeof id === "string" && id.length > 0 && !byId.has(id)),
  )];
  if (extraRunIds.length) {
    const { data: extraRuns } = await db.from("agent_runs").select(RUN_COLUMNS).in("id", extraRunIds).limit(200);
    for (const r of (extraRuns ?? []) as RunRow[]) byId.set(r.id, r);
  }

  const rows = [...byId.values()].sort((a, b) => (a.created_at ?? "").localeCompare(b.created_at ?? ""));
  if (!rows.length) return { ok: true, data: { case_id: caseId, runs: [], totals: { runs: 0, cost_usd: 0 }, verdicts: [] } };
  const cache = new Map<string, string | null>();
  const runs = await Promise.all(rows.map((r) => headline(db, r, cache)));
  const cost = rows.reduce((sum, r) => sum + (typeof r.cost_usd === "number" ? r.cost_usd : 0), 0);
  return {
    ok: true,
    data: {
      case_id: caseId,
      runs,
      totals: { runs: rows.length, cost_usd: Math.round(cost * 1_000_000) / 1_000_000, cost_scope: "clay-side" },
      verdicts: rows.map((r) => ({ run_id: r.id, result: verdictResultOf(r.verdict) })),
    },
  };
}

const STATS_ROW_CAP = 5_000;

async function getRunStats(db: SupabaseClient, args: Record<string, unknown>): Promise<ToolResult> {
  const since = typeof args.since === "string" && args.since.trim() ? args.since.trim() : null;
  const until = typeof args.until === "string" && args.until.trim() ? args.until.trim() : null;
  const rawGroup = typeof args.group_by === "string" ? args.group_by.trim() : "tool";
  const groupBy: RunStatsGroupBy = (RUN_STATS_GROUP_BY as readonly string[]).includes(rawGroup)
    ? (rawGroup as RunStatsGroupBy)
    : "tool";

  let evQ = db.from("run_events")
    .select("run_id, at, kind, tool_name, outcome, error_class, duration_ms, payload")
    .order("at", { ascending: false })
    .limit(STATS_ROW_CAP + 1);
  if (since) evQ = evQ.gte("at", since);
  if (until) evQ = evQ.lte("at", until);

  let runQ = db.from("agent_runs")
    .select("id, mode, status, cost_usd, created_at")
    .not("activity_space_id", "is", null)
    .order("created_at", { ascending: false })
    .limit(STATS_ROW_CAP + 1);
  if (since) runQ = runQ.gte("created_at", since);
  if (until) runQ = runQ.lte("created_at", until);

  const fmQ = db.from("failure_modes")
    .select("surface, class, subject_key, state, occurrence_count, last_seen_at")
    .in("state", ["open", "regressed"])
    .order("occurrence_count", { ascending: false })
    .limit(30);

  const [evRes, runRes, fmRes] = await Promise.all([evQ, runQ, fmQ]);
  if (evRes.error) return { ok: false, error: errorMessage(evRes.error) };
  if (runRes.error) return { ok: false, error: errorMessage(runRes.error) };

  const rawEvents = (evRes.data ?? []) as RunStatsEventRow[];
  const rawRuns = (runRes.data ?? []) as RunStatsRunRow[];
  const truncated = rawEvents.length > STATS_ROW_CAP || rawRuns.length > STATS_ROW_CAP;
  const events = rawEvents.slice(0, STATS_ROW_CAP);
  const runs = rawRuns.slice(0, STATS_ROW_CAP);
  const failureModes = (fmRes.error ? [] : (fmRes.data ?? [])) as RunStatsFailureModeRow[];

  return {
    ok: true,
    data: aggregateRunStats(events, runs, failureModes, { groupBy, truncated }),
    meta: { rows: events.length },
  };
}

export async function runRunEvidenceTool(
  db: SupabaseClient, name: string, args: Record<string, unknown>, actor: BoardActor,
): Promise<ToolResult> {
  try {
    if (name === "listRuns") return await listRuns(db, args);
    if (name === "getRunEvidence") return await getRunEvidence(db, args, actor);
    if (name === "getCaseEvidence") return await getCaseEvidence(db, args);
    if (name === "getRunReport") return await getRunReport(db, args, actor);
    if (name === "getRunStats") return await getRunStats(db, args);
    return { ok: false, error: `Unknown tool: ${name}` };
  } catch (e) {
    return { ok: false, error: errorMessage(e) };
  }
}

// ── The report of delegated work (getRunReport) ─────────────────────────
//
// What an agent that handed work to a run needs back, the way Claude's
// Agent tool returns a subagent's report: the outcome and its words, the
// verifier's verdict, what stayed unconfirmed, the deliverables, and what
// the run waits on. Unlike the evidence above this returns the report's
// text — it is the delegator's material — while keeping the evidence
// surface's line on approvals: the pending write is named by its card's
// summary, never by its raw arguments.

/** How much of a report one answer carries. */
export const RUN_REPORT_LIMITS = { result: 3_000, artifacts: 2, artifactChars: 8_000 } as const;

export interface RunReportInput {
  run: {
    id: string; element_id: string | null; mode: string | null; status: string | null;
    summary: string | null; result: string | null; error: string | null;
    started_at: string | null; finished_at: string | null; cost_usd: number | null;
    verdict: unknown; finish_detail: unknown;
  };
  element: { title: string; display_id: string | null } | null;
  artifacts: { title: string; content: string | null }[];
  /** The approval card the run rests on, by its summary only. */
  pendingApproval: { summary: string | null; count: number } | null;
  /** The question the run rests on. */
  question: { question: string; options: unknown } | null;
}

const clip = (text: string | null | undefined, max: number): string | null => {
  if (!text) return null;
  return text.length > max ? `${text.slice(0, max)}…（${text.length - max} 文字を省略）` : text;
};

/** Pure. The report one run answers with (getRunReport). */
export function runReportOf(input: RunReportInput): Record<string, unknown> {
  const { run } = input;
  const verdict = run.verdict && typeof run.verdict === "object" ? run.verdict as { result?: unknown; gaps?: unknown } : null;
  const detail = run.finish_detail && typeof run.finish_detail === "object" ? run.finish_detail as { unconfirmed?: unknown } : null;
  const waiting = run.status === "awaiting_approval" && input.pendingApproval
    ? { kind: "approval", summary: input.pendingApproval.summary, calls: input.pendingApproval.count }
    : run.status === "awaiting_input" && input.question
    ? { kind: "question", question: input.question.question, options: input.question.options }
    : null;
  const shown = input.artifacts.slice(0, RUN_REPORT_LIMITS.artifacts);
  return {
    run_id: run.id,
    element: input.element ? { id: run.element_id, title: input.element.title, display_id: input.element.display_id } : null,
    mode: run.mode,
    status: run.status,
    working: run.status === "queued" || run.status === "running",
    started_at: run.started_at,
    finished_at: run.finished_at,
    cost_usd: run.cost_usd,
    summary: run.summary,
    report: clip(run.result, RUN_REPORT_LIMITS.result),
    error: run.error,
    verdict: verdict ? { result: typeof verdict.result === "string" ? verdict.result : null, gaps: Array.isArray(verdict.gaps) ? verdict.gaps : [] } : null,
    unconfirmed: Array.isArray(detail?.unconfirmed) ? detail!.unconfirmed : [],
    artifacts: shown.map((a) => ({ title: a.title, content: clip(a.content, RUN_REPORT_LIMITS.artifactChars) })),
    ...(input.artifacts.length > shown.length ? { more_artifacts: input.artifacts.length - shown.length } : {}),
    waiting,
  };
}

const REPORT_COLUMNS = "id, element_id, mode, status, summary, result, error, started_at, finished_at, cost_usd, verdict, finish_detail, activity_space_id, created_at";

async function getRunReport(db: SupabaseClient, args: Record<string, unknown>, actor: BoardActor): Promise<ToolResult> {
  const runId = typeof args.runId === "string" ? args.runId.trim() : "";
  const elementId = typeof args.elementId === "string" ? args.elementId.trim() : "";
  if (!runId && !elementId) return { ok: false, error: "runId か elementId を渡してください" };
  let q = db.from("agent_runs").select(REPORT_COLUMNS);
  q = runId ? q.eq("id", runId) : q.eq("element_id", elementId).eq("rehearsal", false).order("created_at", { ascending: false }).limit(1);
  const { data } = await q;
  const run = ((data ?? []) as (RunReportInput["run"] & { activity_space_id: string | null })[])[0];
  // As the evidence surface: a run outside the reader's Spaces answers
  // exactly as a run that does not exist.
  if (!run || !(await isMember(db, run.activity_space_id, actor.userId))) {
    return { ok: false, error: runId ? "run が見つかりません" : "この Element の実行はまだありません" };
  }
  const [{ data: el }, { data: arts }, { data: acts }, { data: tickets }] = await Promise.all([
    run.element_id ? db.from("elements").select("title, display_id").eq("id", run.element_id).maybeSingle() : Promise.resolve({ data: null }),
    db.from("agent_artifacts").select("title, content").eq("run_id", run.id).order("created_at", { ascending: true }).limit(10),
    run.status === "awaiting_approval"
      ? db.from("agent_actions").select("summary").eq("run_id", run.id).eq("status", "pending").order("created_at", { ascending: false }).limit(1)
      : Promise.resolve({ data: [] }),
    run.status === "awaiting_input"
      ? db.from("question_tickets").select("question, options").eq("run_id", run.id).eq("status", "open").order("created_at", { ascending: false }).limit(1)
      : Promise.resolve({ data: [] }),
  ]);
  const pending = ((acts ?? []) as { summary: string | null }[])[0];
  const ticket = ((tickets ?? []) as { question: string; options: unknown }[])[0];
  return {
    ok: true,
    data: runReportOf({
      run,
      element: (el as { title: string; display_id: string | null } | null) ?? null,
      artifacts: (arts ?? []) as { title: string; content: string | null }[],
      pendingApproval: pending ? { summary: pending.summary, count: 1 } : null,
      question: ticket ?? null,
    }),
  };
}
