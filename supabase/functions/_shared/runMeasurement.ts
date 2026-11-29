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
import { caseIdOfRun, recordRunEvent, recordRunStarted, runEventTallies, summarizeArgs } from "./runEvents.ts";
import { elementIdOfCase } from "./runEvidence.ts";

export const MEASUREMENT_TOOL_NAMES = new Set(["beginMeasuredRun", "endMeasuredRun"]);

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
    .select("domain:domains!objects_domain_id_fkey(activity_space_id)").eq("id", objectId).maybeSingle();
  const domain = (obj as { domain?: { activity_space_id?: string | null } | null } | null)?.domain;
  return { spaceId: domain?.activity_space_id ?? null };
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

export async function runMeasurementTool(
  userDb: SupabaseClient, admin: SupabaseClient, name: string, args: Record<string, unknown>, actor: BoardActor,
): Promise<ToolResult> {
  try {
    if (name === "beginMeasuredRun") return await beginMeasuredRun(userDb, admin, actor, args);
    if (name === "endMeasuredRun") return await endMeasuredRun(userDb, admin, actor, args);
    return { ok: false, error: `Unknown tool: ${name}` };
  } catch (e) {
    return { ok: false, error: errorMessage(e) };
  }
}
