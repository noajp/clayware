// Measurement runs (P-22 §2): the one way work done through the MCP
// entry lands on the mechanical log. Ordinary MCP use creates no run
// and writes no events — the log's cost stays proportional to the
// runs people actually drive. A measurement run exists only because
// someone opened one explicitly to measure a test case:
//
//   beginMeasuredRun {case_id}  — the case must be a real Element of
//     the test-case Object, and the caller its Space's owner. Creates
//     an agent_runs row (mode 'measure', the case Element as its
//     subject) and returns a capability token; only the token's hash
//     is kept server-side (run_measurement_tokens), never the token.
//   Subsequent calls are recorded only when they carry the token
//     (the `_measurement` meta — see clayware-mcp). A call without it
//     behaves exactly as it does today: unmeasured, unrecorded.
//   A bad token never blocks the work: the call runs unmeasured and
//     the measurement run gains a failure event saying so — the
//     measurement degrades, the work does not.
//   endMeasuredRun, or the tick's 30-minute timeout, closes the run.
//
// One open measurement run per case: a second begin returns the same
// run with a fresh token (the stored hash is replaced — the earlier
// token stops working, which is the safe direction for a credential
// whose first copy may have been lost).

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { errorMessage, type BoardActor, type ToolDef, type ToolResult } from "./boardTools.ts";
import { parseEvalCase } from "./clayEval.ts";
import { caseIdOfRun, recordRunEvent, recordRunStarted, runEventTallies, summarizeArgs } from "./runEvents.ts";
import { elementIdOfCase } from "./runEvidence.ts";

export const MEASUREMENT_TOOL_NAMES = new Set(["beginMeasuredRun", "endMeasuredRun", "startEvalSuite"]);

export const MEASUREMENT_TOOLS: ToolDef[] = [
  {
    name: "beginMeasuredRun",
    description: "テストケースの測定 run を開く。以後の MCP 呼び出しに _measurement メタ（run_id と token）を付けると、その呼び出しが機械的ログ（run_events）に記録され、ケース単位で集計できるようになる。通常の MCP 利用では呼ばないこと — 測定したいときだけ開き、終わったら endMeasuredRun で閉じる。ケース（例: TC-001）の Space オーナーだけが開ける。",
    input_schema: {
      type: "object",
      properties: { case_id: { type: "string", description: "テストケース ID（例: TC-001）" } },
      required: ["case_id"],
    },
  },
  {
    name: "endMeasuredRun",
    description: "測定 run を閉じる。閉じ忘れた run は 30 分で tick が自動で閉じる（close_reason: timeout として証拠が残る）。",
    input_schema: {
      type: "object",
      properties: { run_id: { type: "string", description: "beginMeasuredRun が返した run_id" } },
      required: ["run_id"],
    },
  },
  {
    name: "startEvalSuite",
    description: "TC Object の clay-eval ケースを専用の eval Space（連携なし・personal 記憶遮断）で起動する（EVO-05）。開発 Space と eval Space の両方のオーナーだけが呼べる。各試行の run は element_id なしで並列実行され、tick が進めて採点する。",
    input_schema: {
      type: "object",
      properties: {
        eval_space_id: { type: "string", description: "試行用の隔離 Space UUID（連携を置かない専用 Space）" },
        case_ids: {
          type: "array",
          items: { type: "string" },
          description: "起動するテストケース ID 群（例: [\"TC-001\"]）。省略時は clay-eval ラベル付きの全ケース",
        },
        reps: { type: "number", description: "ケースごとの繰り返し回数（既定 1、最大 5）" },
        max_suite_cost_usd: { type: "number", description: "スイート全体の上限費用（USD、必須、上限 25）" },
      },
      required: ["eval_space_id", "max_suite_cost_usd"],
      additionalProperties: false,
    },
  },
];

async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function newToken(): string {
  return `${crypto.randomUUID()}${crypto.randomUUID()}`.replaceAll("-", "");
}

/** The Space an Element belongs to, and whether the caller owns it —
 *  the two facts beginMeasuredRun's permission rests on. Read through
 *  the caller's client: what they cannot see, they cannot measure. */
async function caseSpace(
  db: SupabaseClient, elementId: string,
): Promise<{ spaceId: string | null }> {
  const { data: el } = await db.from("elements").select("object_id").eq("id", elementId).maybeSingle();
  const objectId = (el as { object_id?: string } | null)?.object_id;
  if (!objectId) return { spaceId: null };
  const { data: obj } = await db.from("objects")
    .select("activity_space_id").eq("id", objectId).maybeSingle();
  return { spaceId: (obj as { activity_space_id?: string | null } | null)?.activity_space_id ?? null };
}

async function isSpaceOwner(db: SupabaseClient, spaceId: string, userId: string | null): Promise<boolean> {
  if (!userId) return false;
  const { data } = await db.from("activity_space_members").select("role")
    .eq("activity_space_id", spaceId).eq("user_id", userId).limit(1);
  return ((data ?? []) as { role?: string }[])[0]?.role === "owner";
}

export async function beginMeasuredRun(
  userDb: SupabaseClient, admin: SupabaseClient, actor: BoardActor, args: Record<string, unknown>,
): Promise<ToolResult> {
  const caseId = typeof args.case_id === "string" ? args.case_id : "";
  if (!caseId) return { ok: false, error: "case_id が必要です" };
  const elementId = await elementIdOfCase(userDb, caseId);
  if (!elementId) return { ok: false, error: `ケース ${caseId} が見つかりません` };
  const { spaceId } = await caseSpace(userDb, elementId);
  if (!spaceId || !(await isSpaceOwner(userDb, spaceId, actor.userId))) {
    return { ok: false, error: "測定 run を開けるのは、そのケースの Space オーナーだけです" };
  }
  const token = newToken();
  const tokenHash = await sha256Hex(token);
  // One open run per case: reuse it, rotating the token.
  const { data: open } = await admin.from("agent_runs").select("id")
    .eq("element_id", elementId).eq("mode", "measure").eq("status", "running")
    .order("created_at", { ascending: false }).limit(1);
  const existing = ((open ?? []) as { id: string }[])[0];
  if (existing) {
    await admin.from("run_measurement_tokens").upsert({ run_id: existing.id, token_hash: tokenHash });
    return { ok: true, data: { run_id: existing.id, token, case_id: caseId, reused: true } };
  }
  const { data: run, error } = await admin.from("agent_runs").insert({
    element_id: elementId, mode: "measure", status: "running",
    activity_space_id: spaceId, triggered_by: actor.userId, started_at: new Date().toISOString(),
  }).select("id").single();
  if (error || !run) return { ok: false, error: `測定 run を作れませんでした: ${error ? errorMessage(error) : "unknown"}` };
  const runId = (run as { id: string }).id;
  await admin.from("run_measurement_tokens").upsert({ run_id: runId, token_hash: tokenHash });
  await recordRunStarted(admin, { id: runId, activity_space_id: spaceId, element_id: elementId, mode: "measure" }, "mcp");
  await recordRunEvent(admin, {
    runId, spaceId, kind: "measurement_opened",
    payload: { case_id: caseId, entry: "mcp" },
  });
  return { ok: true, data: { run_id: runId, token, case_id: caseId } };
}

export async function endMeasuredRun(
  userDb: SupabaseClient, admin: SupabaseClient, actor: BoardActor, args: Record<string, unknown>,
): Promise<ToolResult> {
  const runId = typeof args.run_id === "string" ? args.run_id : "";
  if (!runId) return { ok: false, error: "run_id が必要です" };
  const { data } = await admin.from("agent_runs")
    .select("id, mode, status, activity_space_id, element_id, started_at, cost_usd")
    .eq("id", runId).maybeSingle();
  const run = data as { id: string; mode: string; status: string; activity_space_id: string | null; element_id: string | null; started_at: string | null; cost_usd: number | null } | null;
  if (!run || run.mode !== "measure") return { ok: false, error: "測定 run が見つかりません" };
  if (!run.activity_space_id || !(await isSpaceOwner(userDb, run.activity_space_id, actor.userId))) {
    return { ok: false, error: "測定 run を閉じられるのは、その Space のオーナーだけです" };
  }
  if (run.status !== "running") return { ok: true, data: { run_id: runId, already_closed: true } };
  await closeMeasuredRun(admin, run, "explicit");
  return { ok: true, data: { run_id: runId, closed: true } };
}

/** The one close path, shared by endMeasuredRun and the tick's
 *  timeout sweep: the token dies with the run, and the close stands
 *  on the record with its reason. */
export async function closeMeasuredRun(
  admin: SupabaseClient,
  run: { id: string; activity_space_id: string | null; element_id: string | null; started_at: string | null; cost_usd: number | null },
  reason: "explicit" | "timeout",
): Promise<void> {
  const now = new Date();
  await admin.from("agent_runs").update({ status: "completed", finished_at: now.toISOString() })
    .eq("id", run.id).eq("status", "running");
  await admin.from("run_measurement_tokens").delete().eq("run_id", run.id);
  const caseId = run.element_id ? await caseIdOfRun(admin, run.element_id) : null;
  await recordRunEvent(admin, {
    runId: run.id, spaceId: run.activity_space_id, kind: "measurement_closed",
    payload: { close_reason: reason, ...(caseId ? { case_id: caseId } : {}) },
  });
  const tallies = await runEventTallies(admin, run.id);
  await recordRunEvent(admin, {
    runId: run.id, spaceId: run.activity_space_id, kind: "run_finished",
    payload: {
      status: "completed",
      duration_ms: run.started_at ? now.getTime() - new Date(run.started_at).getTime() : null,
      step_count: tallies.steps, tool_call_count: tallies.toolCalls, failure_count: tallies.failures,
      cost_usd: run.cost_usd, ...(caseId ? { case_id: caseId } : {}),
    },
  });
}

/** Whether a presented token opens this run's recording. */
export async function verifyMeasurementToken(admin: SupabaseClient, runId: string, token: string): Promise<boolean> {
  if (!runId || !token) return false;
  const { data } = await admin.from("run_measurement_tokens").select("token_hash").eq("run_id", runId).maybeSingle();
  const stored = (data as { token_hash?: string } | null)?.token_hash;
  if (!stored) return false;
  return stored === (await sha256Hex(token));
}

/** One measured call, filed on its measurement run: the call and its
 *  result, with the argument summary — the same record a driven run
 *  leaves, on the run that exists to hold it. */
export async function recordMeasuredCall(
  admin: SupabaseClient,
  run: { id: string; activity_space_id: string | null },
  call: { name: string; args: Record<string, unknown>; schema?: unknown },
  result: { ok: boolean; error?: string },
  durationMs: number,
): Promise<void> {
  const argsSummary = await summarizeArgs(call.args ?? {}, call.schema, 1).catch(() => null);
  await recordRunEvent(admin, {
    runId: run.id, spaceId: run.activity_space_id, kind: "tool_call",
    toolName: call.name, argsSummary, payload: { via: "mcp" },
  });
  await recordRunEvent(admin, {
    runId: run.id, spaceId: run.activity_space_id, kind: "tool_result",
    toolName: call.name, outcome: result.ok ? "ok" : "error",
    errorClass: result.ok ? null : "tool_error", durationMs, payload: { via: "mcp" },
  });
}

/** A call that presented a bad token: it ran unmeasured, and the
 *  measurement run carries the failure as its evidence. */
export async function recordMeasurementBadToken(
  admin: SupabaseClient, runId: string,
): Promise<void> {
  const { data } = await admin.from("agent_runs").select("activity_space_id").eq("id", runId).maybeSingle();
  await recordRunEvent(admin, {
    runId, spaceId: (data as { activity_space_id?: string | null } | null)?.activity_space_id ?? null,
    kind: "failure", errorClass: "key",
    payload: { reason: "bad_measurement_token" },
  });
}

export async function startEvalSuite(
  userDb: SupabaseClient,
  admin: SupabaseClient,
  actor: BoardActor,
  args: Record<string, unknown>,
): Promise<ToolResult> {
  const evalSpaceId = typeof args.eval_space_id === "string" ? args.eval_space_id.trim() : "";
  const maxSuiteCostUsd = typeof args.max_suite_cost_usd === "number" ? args.max_suite_cost_usd : NaN;
  if (!evalSpaceId) return { ok: false, error: "eval_space_id が必要です" };
  if (!Number.isFinite(maxSuiteCostUsd) || maxSuiteCostUsd <= 0 || maxSuiteCostUsd > 25) {
    return { ok: false, error: "max_suite_cost_usd は 0 超〜25 の数値で指定してください" };
  }
  if (!(await isSpaceOwner(userDb, evalSpaceId, actor.userId))) {
    return { ok: false, error: "startEvalSuite を呼べるのは eval Space のオーナーだけです" };
  }
  const reps = Math.min(5, Math.max(1, Math.floor(Number(args.reps ?? 1) || 1)));
  const wantedIds = Array.isArray(args.case_ids)
    ? args.case_ids.filter((id): id is string => typeof id === "string" && id.trim() !== "")
    : [];

  const { data: tcObj } = await userDb.from("objects").select("id, activity_space_id").eq("prefix", "TC").limit(1).maybeSingle();
  const tcObjectId = (tcObj as { id?: string; activity_space_id?: string | null } | null)?.id;
  const tcSpaceId = (tcObj as { activity_space_id?: string | null } | null)?.activity_space_id ?? null;
  if (!tcObjectId || !tcSpaceId || !(await isSpaceOwner(userDb, tcSpaceId, actor.userId))) {
    return { ok: false, error: "TC Object が見つからないか、その Space のオーナー権限がありません" };
  }

  let elQ = userDb.from("elements")
    .select("id, display_id, title, description, labels")
    .eq("object_id", tcObjectId)
    .limit(100);
  if (wantedIds.length > 0) {
    elQ = elQ.in("display_id", wantedIds.map((id) => (id.startsWith("ELE_") ? id : `ELE_${id}`)));
  } else {
    elQ = elQ.contains("labels", ["clay-eval"]);
  }
  const { data: caseRows, error: caseErr } = await elQ;
  if (caseErr) return { ok: false, error: errorMessage(caseErr) };
  const cases = (caseRows ?? []) as { id: string; display_id: string | null; title: string; description: string | null }[];
  if (!cases.length) return { ok: false, error: "対象の clay-eval ケースが見つかりません" };

  const suiteId = `ev_${crypto.randomUUID().slice(0, 8)}`;
  const launched: { case_id: string; rep: number; run_id: string; session_id: string; trial_object_id: string }[] = [];
  const skipped: { case_id: string; error: string }[] = [];

  for (const c of cases) {
    const caseId = (c.display_id ?? c.id).replace(/^ELE_/, "");
    const parsed = parseEvalCase(c.description);
    if (!parsed.ok) {
      skipped.push({ case_id: caseId, error: parsed.error });
      continue;
    }
    for (let rep = 1; rep <= reps; rep++) {
      const { data: trialObj, error: objErr } = await userDb.from("objects").insert({
        activity_space_id: evalSpaceId,
        name: `【架空】EV ${caseId} r${rep}`,
      }).select("id").single();
      if (objErr || !trialObj) {
        skipped.push({ case_id: `${caseId}#${rep}`, error: objErr ? errorMessage(objErr) : "trial object insert failed" });
        continue;
      }
      const trialObjectId = (trialObj as { id: string }).id;
      const { data: sess, error: sessErr } = await userDb.from("ai_sessions").insert({
        activity_space_id: evalSpaceId,
        title: `EV ${caseId} r${rep}`,
        messages: [],
      }).select("id").single();
      if (sessErr || !sess) {
        skipped.push({ case_id: `${caseId}#${rep}`, error: sessErr ? errorMessage(sessErr) : "session insert failed" });
        continue;
      }
      const sessionId = (sess as { id: string }).id;
      // EVO-05: omit element_id so multiple reps of the same case can run in parallel.
      const { data: run, error: runErr } = await admin.from("agent_runs").insert({
        activity_space_id: evalSpaceId,
        ai_session_id: sessionId,
        element_id: null,
        mode: "copilot",
        status: "queued",
        triggered_by: actor.userId,
        triggered_from: "eval",
      }).select("id").single();
      if (runErr || !run) {
        skipped.push({ case_id: `${caseId}#${rep}`, error: runErr ? errorMessage(runErr) : "run insert failed" });
        continue;
      }
      const runId = (run as { id: string }).id;
      await recordRunStarted(admin, { id: runId, activity_space_id: evalSpaceId, element_id: null, mode: "copilot" }, "eval", caseId);
      await recordRunEvent(admin, {
        runId,
        spaceId: evalSpaceId,
        kind: "measurement_opened",
        payload: {
          case_id: caseId,
          rep,
          suite_id: suiteId,
          eval_case_element_id: c.id,
          case_title: c.title,
          trial_object_id: trialObjectId,
          max_suite_cost_usd: maxSuiteCostUsd,
          spec: parsed.spec,
          turn_index: 0,
        },
      });
      launched.push({ case_id: caseId, rep, run_id: runId, session_id: sessionId, trial_object_id: trialObjectId });
    }
  }

  return {
    ok: true,
    data: {
      suite_id: suiteId,
      eval_space_id: evalSpaceId,
      max_suite_cost_usd: maxSuiteCostUsd,
      launched,
      skipped,
    },
    meta: { rows: launched.length },
  };
}

export async function runMeasurementTool(
  userDb: SupabaseClient, admin: SupabaseClient, name: string, args: Record<string, unknown>, actor: BoardActor,
): Promise<ToolResult> {
  try {
    if (name === "beginMeasuredRun") return await beginMeasuredRun(userDb, admin, actor, args);
    if (name === "endMeasuredRun") return await endMeasuredRun(userDb, admin, actor, args);
    if (name === "startEvalSuite") return await startEvalSuite(userDb, admin, actor, args);
    return { ok: false, error: `Unknown tool: ${name}` };
  } catch (e) {
    return { ok: false, error: errorMessage(e) };
  }
}
