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

export const RUN_EVIDENCE_TOOL_NAMES = new Set(["listRuns", "getRunEvidence", "getCaseEvidence"]);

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
    name: "getCaseEvidence",
    description: "テストケース（例: TC-001）に紐づく全 run の証拠材料を返す: 各 run の見出しと verdict、Clay 側コストの合計、verdict の一覧。合否の判定は返さない — 材料だけを返す（コストは Clay 側台帳分のみで、MCP 入口のクライアント側モデル消費は含まない）。",
    input_schema: {
      type: "object",
      properties: { case_id: { type: "string", description: "テストケース ID（例: TC-001）" } },
      required: ["case_id"],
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
  return {
    ok: true,
    data: {
      run: await headline(db, run),
      verdict: run.verdict ?? null,
      finish_detail: run.finish_detail ?? null,
      events: kept,
      ...(truncated ? { events_truncated: true } : {}),
      actions: (actions ?? []) as Record<string, unknown>[],
      totals: { tool_calls: toolCalls, failures, cost_usd: run.cost_usd },
    },
  };
}

async function getCaseEvidence(db: SupabaseClient, args: Record<string, unknown>): Promise<ToolResult> {
  const caseId = typeof args.case_id === "string" ? args.case_id : "";
  if (!caseId) return { ok: false, error: "case_id が必要です" };
  const elementId = await elementIdOfCase(db, caseId);
  if (!elementId) return { ok: true, data: { case_id: caseId, runs: [], totals: { runs: 0, cost_usd: 0 }, verdicts: [] } };
  const { data, error } = await db.from("agent_runs").select(RUN_COLUMNS)
    .eq("element_id", elementId).order("created_at", { ascending: true }).limit(200);
  if (error) return { ok: false, error: errorMessage(error) };
  const rows = (data ?? []) as RunRow[];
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

export async function runRunEvidenceTool(
  db: SupabaseClient, name: string, args: Record<string, unknown>, actor: BoardActor,
): Promise<ToolResult> {
  try {
    if (name === "listRuns") return await listRuns(db, args);
    if (name === "getRunEvidence") return await getRunEvidence(db, args, actor);
    if (name === "getCaseEvidence") return await getCaseEvidence(db, args);
    return { ok: false, error: `Unknown tool: ${name}` };
  } catch (e) {
    return { ok: false, error: errorMessage(e) };
  }
}
