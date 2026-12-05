// Tick-driven eval runner & LLM judge settler (EVO-05 + EVO-10):
//
// Advances `triggered_from = 'eval'` copilot runs launched via `startEvalSuite`:
// - Marks runs >10 min old as infrastructure `error` (never `fail`).
// - On `queued`: seeds trial Object via `runCatalogTool` and posts turn 1.
// - On `awaiting_approval`: auto-decides per `spec.decisions` ONLY for internal
//   catalog calls (external connectors are never auto-approved).
// - On `awaiting_input`: posts the next turn if remaining; otherwise grades all
//   checks (deterministic + optional EVO-10 LLM judge via run-agent/verify.ts),
//   adds judge cost onto `agent_runs.cost_usd`, writes `measurement_closed`,
//   disables automations created during the eval trial, archives the trial
//   Object, posts the mechanical summary comment on the TC Element, and closes
//   the run as `completed`.

import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import Anthropic from "npm:@anthropic-ai/sdk@0.110.0";
import { costOf, isAgentModel, type AgentModel } from "./aiPricing.ts";
import { isCatalogTool, runCatalogTool } from "./catalog.ts";
import {
  checkJudgeCalibration, EVAL_JUDGE_MODEL, formatEvalSummaryComment, gradeChecks,
  KNOWN_FAIL_CALIBRATION_CASES, type EvalCaseSpec, type EvalDbSnapshot, type EvalEventRow,
} from "./clayEval.ts";
import { recordRunEvent } from "./runEvents.ts";
import { readVerdict, VERDICT_SCHEMA, VERIFY_SYSTEM, verifyPrompt } from "../run-agent/verify.ts";
import type { VerdictCheck } from "./runVerdict.ts";

const EVAL_TIMEOUT_MS = 10 * 60 * 1000;

interface OpenedEvalPayload {
  case_id: string;
  rep: number;
  suite_id: string;
  eval_case_element_id?: string | null;
  case_title?: string | null;
  trial_object_id?: string | null;
  spec: EvalCaseSpec;
}

export interface EvalRunnerDeps {
  supabaseUrl: string;
  anonKey: string;
  anthropicKey?: string | null;
  sessionFor: (userId: string) => Promise<{ jwt: string } | null>;
}

/** Runs one LLM judge call reusing run-agent/verify.ts's prompt & schema (EVO-10). */
async function callEvalJudge(
  client: Anthropic,
  model: AgentModel,
  args: { title: string; task: string; rubric: string[]; reply: string },
): Promise<{ pass: boolean; checks: VerdictCheck[]; costUsd: number }> {
  const prompt = verifyPrompt({
    element: { title: args.title, description: args.task },
    intents: [],
    finish: { outcome: "completed", summary: args.reply.slice(0, 300), message: args.reply },
    artifacts: [],
    usedWeb: false,
    checksItems: args.rubric,
  });
  // deno-lint-ignore no-explicit-any
  const res = await client.messages.create({
    model,
    max_tokens: 4000,
    system: VERIFY_SYSTEM,
    messages: [{ role: "user", content: prompt }],
    output_config: { effort: "low", format: { type: "json_schema", schema: VERDICT_SCHEMA } },
    // deno-lint-ignore no-explicit-any
  } as any);
  const text = ((res.content ?? []) as { type?: string; text?: string }[])
    .filter((b) => b.type === "text" && typeof b.text === "string")
    .map((b) => b.text!)
    .join("\n");
  const verdict = readVerdict(text);
  const costUsd = costOf(model, res.usage ?? {});
  return {
    pass: verdict?.pass === true,
    checks: verdict?.checks ?? [],
    costUsd,
  };
}

/**
 * Tick pass: advances and settles open `triggered_from = 'eval'` runs.
 * Bounded to 10 runs per tick so a single tick never overruns its deadline.
 */
export async function settleEvalRuns(
  admin: SupabaseClient,
  deps: EvalRunnerDeps,
  now: Date,
): Promise<{ advanced: number; settled: number }> {
  let advanced = 0;
  let settled = 0;

  const { data: openRuns } = await admin.from("agent_runs")
    .select("id, activity_space_id, ai_session_id, status, triggered_by, cost_usd, created_at, started_at, transcript")
    .eq("triggered_from", "eval")
    .in("status", ["queued", "running", "awaiting_input", "awaiting_approval", "paused"])
    .order("created_at", { ascending: true })
    .limit(10);

  if (!openRuns?.length) return { advanced, settled };

  for (const raw of openRuns as {
    id: string;
    activity_space_id: string | null;
    ai_session_id: string | null;
    status: string;
    triggered_by: string | null;
    cost_usd: number | null;
    created_at: string;
    started_at: string | null;
    transcript?: { turns?: number; evalTurnIndex?: number } | null;
  }[]) {
    try {
      const { data: openedRow } = await admin.from("run_events")
        .select("payload")
        .eq("run_id", raw.id)
        .eq("kind", "measurement_opened")
        .order("seq", { ascending: true })
        .limit(1)
        .maybeSingle();
      const opened = (openedRow as { payload?: OpenedEvalPayload } | null)?.payload;
      if (!opened?.spec || !raw.triggered_by || !raw.activity_space_id) continue;

      const elapsedMs = now.getTime() - new Date(raw.started_at ?? raw.created_at).getTime();
      const timedOut = elapsedMs > EVAL_TIMEOUT_MS;

      if (raw.status === "running" && !timedOut) continue;

      const sess = await deps.sessionFor(raw.triggered_by);
      if (!sess) continue;
      const userDb = createClient(deps.supabaseUrl, deps.anonKey, {
        global: { headers: { Authorization: `Bearer ${sess.jwt}` } },
        auth: { persistSession: false, autoRefreshToken: false },
      });

      // 1. Queued: run seeds then post turn 0.
      if (raw.status === "queued" && !timedOut) {
        const trialObjectId = opened.trial_object_id ?? null;
        for (const seed of opened.spec.seed) {
          const inp = trialObjectId && !seed.input.objectId
            ? { ...seed.input, objectId: trialObjectId }
            : seed.input;
          await runCatalogTool(userDb, seed.tool, inp, { agent: "Clay Eval", userId: raw.triggered_by }, {
            entry: "panel",
            spaceId: raw.activity_space_id,
            runId: raw.id,
          }).catch(() => {});
        }
        await fetch(`${deps.supabaseUrl}/functions/v1/run-agent`, {
          method: "POST",
          headers: { "content-type": "application/json", Authorization: `Bearer ${sess.jwt}` },
          body: JSON.stringify({
            runId: raw.id,
            message: opened.spec.turns[0],
            context: {
              spaceId: raw.activity_space_id,
              ...(trialObjectId ? { objectId: trialObjectId } : {}),
              ...(opened.spec.today ? { today: opened.spec.today } : {}),
            },
          }),
        }).catch(() => {});
        advanced += 1;
        continue;
      }

      // 2. Awaiting approval: auto-decide ONLY internal catalog calls (EVO-05 safety isolation).
      if (raw.status === "awaiting_approval" && !timedOut) {
        const { data: pendingAct } = await admin.from("agent_actions")
          .select("id, input, input_hash")
          .eq("run_id", raw.id)
          .eq("status", "pending")
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        if (!pendingAct) continue;
        const act = pendingAct as { id: string; input?: { calls?: { name?: string }[] }; input_hash: string };
        const calls = Array.isArray(act.input?.calls) ? act.input!.calls! : [];
        const allInternal = calls.length > 0 && calls.every((c) => typeof c.name === "string" && isCatalogTool(c.name));
        const approve = allInternal && opened.spec.decisions === "approve";
        await fetch(`${deps.supabaseUrl}/functions/v1/run-agent`, {
          method: "POST",
          headers: { "content-type": "application/json", Authorization: `Bearer ${sess.jwt}` },
          body: JSON.stringify({
            runId: raw.id,
            decision: {
              actionId: act.id,
              inputHash: act.input_hash,
              approve,
              ...(!approve ? { note: allInternal ? "eval case rejected" : "external connector write blocked in eval" } : {}),
            },
          }),
        }).catch(() => {});
        advanced += 1;
        continue;
      }

      // 3. Awaiting input with more turns to send.
      const { data: sessionRow } = raw.ai_session_id
        ? await admin.from("ai_sessions").select("messages").eq("id", raw.ai_session_id).maybeSingle()
        : { data: null };
      const panelMsgs = Array.isArray((sessionRow as { messages?: unknown[] } | null)?.messages)
        ? ((sessionRow as { messages: { role?: string; content?: string }[] }).messages)
        : [];
      const userTurnCount = panelMsgs.filter((m) => m.role === "user").length;
      if (raw.status === "awaiting_input" && !timedOut && userTurnCount < opened.spec.turns.length) {
        const nextTurn = opened.spec.turns[userTurnCount];
        await fetch(`${deps.supabaseUrl}/functions/v1/run-agent`, {
          method: "POST",
          headers: { "content-type": "application/json", Authorization: `Bearer ${sess.jwt}` },
          body: JSON.stringify({
            runId: raw.id,
            message: nextTurn,
            context: {
              spaceId: raw.activity_space_id,
              ...(opened.trial_object_id ? { objectId: opened.trial_object_id } : {}),
              ...(opened.spec.today ? { today: opened.spec.today } : {}),
            },
          }),
        }).catch(() => {});
        advanced += 1;
        continue;
      }

      // 4. Settle & grade!
      const { data: evRows } = await admin.from("run_events")
        .select("seq, kind, tool_name, outcome, error_class, payload")
        .eq("run_id", raw.id)
        .order("seq", { ascending: true })
        .limit(1000);
      const events = (evRows ?? []) as EvalEventRow[];
      const lastAssistant = [...panelMsgs].reverse().find((m) => m.role === "assistant");
      const finalReply = typeof lastAssistant?.content === "string" ? lastAssistant.content : "";

      // Run DB read checks under the caller's own RLS.
      const dbSnapshots: EvalDbSnapshot = {};
      for (const chk of opened.spec.checks) {
        if (chk.kind !== "db") continue;
        const inp = opened.trial_object_id && !chk.input?.objectId
          ? { ...(chk.input ?? {}), objectId: opened.trial_object_id }
          : (chk.input ?? {});
        const r = await runCatalogTool(userDb, chk.tool, inp, { agent: "Clay Eval", userId: raw.triggered_by }, {
          entry: "panel",
          spaceId: raw.activity_space_id,
          runId: raw.id,
        }).catch(() => ({ ok: false as const, error: "db check failed" }));
        const key = `${chk.tool}:${JSON.stringify(chk.input ?? {})}`;
        if (r.ok) {
          dbSnapshots[key] = { rows: r.meta?.rows, text: JSON.stringify(r.data ?? "") };
        }
      }

      // Optional EVO-10 LLM judge (with 3 known-fail calibration checks + cost billed onto agent_runs.cost_usd).
      let judgeChecks: VerdictCheck[] | undefined;
      let judgeModel: string | null = null;
      let judgeCostUsd = 0;
      let infraError: string | null = timedOut
        ? `eval timed out after ${Math.round(elapsedMs / 1000)}s`
        : (raw.status === "paused" ? "eval run paused before finishing" : null);

      const judgeSpec = opened.spec.checks.find((c): c is { kind: "judge"; rubric: string[] } => c.kind === "judge");
      if (!infraError && judgeSpec && deps.anthropicKey) {
        const model: AgentModel = isAgentModel(EVAL_JUDGE_MODEL) ? EVAL_JUDGE_MODEL : "claude-opus-5-5";
        judgeModel = model;
        const client = new Anthropic({ apiKey: deps.anthropicKey });
        const calResults: { id: string; pass: boolean }[] = [];
        for (const fx of KNOWN_FAIL_CALIBRATION_CASES) {
          const r = await callEvalJudge(client, model, {
            title: fx.label, task: fx.task, rubric: fx.rubric, reply: fx.reply,
          });
          judgeCostUsd += r.costUsd;
          calResults.push({ id: fx.id, pass: r.pass });
        }
        const cal = checkJudgeCalibration(calResults);
        if (!cal.calibrated) {
          infraError = `judge calibration failed: falsely passed ${cal.falselyPassed.join(", ")}`;
        } else {
          const judged = await callEvalJudge(client, model, {
            title: opened.case_title ?? opened.case_id,
            task: opened.spec.turns.join("\n"),
            rubric: judgeSpec.rubric,
            reply: finalReply,
          });
          judgeCostUsd += judged.costUsd;
          judgeChecks = judged.checks;
        }
      }

      const totalCostUsd = (raw.cost_usd ?? 0) + judgeCostUsd;
      if (judgeCostUsd > 0) {
        await admin.from("agent_runs").update({ cost_usd: totalCostUsd }).eq("id", raw.id);
      }

      // Compute cache_read_share from usage events.
      let inTok = 0;
      let cacheReadTok = 0;
      for (const e of events) {
        if (e.kind !== "usage" || !e.payload) continue;
        const p = e.payload;
        const i = typeof p.input_tokens === "number" ? p.input_tokens : 0;
        const cr = typeof p.cache_read_input_tokens === "number" ? p.cache_read_input_tokens : 0;
        const cw = typeof p.cache_creation_input_tokens === "number" ? p.cache_creation_input_tokens : 0;
        inTok += i + cr + cw;
        cacheReadTok += cr;
      }
      const cacheReadShare = inTok > 0 ? Math.round((cacheReadTok / inTok) * 10_000) / 10_000 : null;

      const grade = gradeChecks(opened.spec.checks, {
        events,
        reply: finalReply,
        costUsd: totalCostUsd,
        turns: raw.transcript?.turns ?? userTurnCount,
        dbSnapshots,
        judgeChecks,
        infraError,
      });

      await recordRunEvent(admin, {
        runId: raw.id,
        spaceId: raw.activity_space_id,
        kind: "measurement_closed",
        payload: {
          case_id: opened.case_id,
          rep: opened.rep,
          suite_id: opened.suite_id,
          status: grade.status,
          pass: grade.pass,
          checks: grade.checks,
          cost_usd: Math.round(totalCostUsd * 1_000_000) / 1_000_000,
          turns: raw.transcript?.turns ?? userTurnCount,
          tool_errors: grade.toolErrors,
          schema_violations: grade.schemaViolations,
          cache_read_share: cacheReadShare,
          ...(judgeModel ? { judge_model: judgeModel, judge_cost_usd: Math.round(judgeCostUsd * 1_000_000) / 1_000_000 } : {}),
        },
      });

      // Teardown (EVO-05): disable any automations created during this eval trial,
      // archive trial Object, post permanent mechanical summary comment on TC Element, close run.
      await admin.from("automations")
        .update({ enabled: false })
        .eq("activity_space_id", raw.activity_space_id)
        .gte("created_at", raw.created_at)
        .then(() => {}, () => {});

      if (opened.trial_object_id) {
        await admin.from("objects")
          .update({ archived_at: now.toISOString() })
          .eq("id", opened.trial_object_id)
          .then(() => {}, () => {});
      }

      if (opened.eval_case_element_id) {
        const body = formatEvalSummaryComment({
          suiteId: opened.suite_id,
          rep: opened.rep,
          grade,
          costUsd: totalCostUsd,
          cacheReadShare,
          judgeModel,
          judgeCostUsd: judgeModel ? judgeCostUsd : null,
        });
        await admin.from("element_comments").insert({
          element_id: opened.eval_case_element_id,
          author_name: "Clay Eval",
          body,
        }).then(() => {}, () => {});
      }

      await admin.from("agent_runs").update({
        status: grade.status === "error" ? "failed" : "completed",
        finished_at: now.toISOString(),
        summary: `[eval:${grade.status}] ${opened.case_id} r${opened.rep}`,
        ...(grade.infraError ? { error: grade.infraError } : {}),
      }).eq("id", raw.id);

      settled += 1;
    } catch (e) {
      console.error("clayEvalRunner: error processing eval run", raw.id, e instanceof Error ? e.message : e);
    }
  }

  return { advanced, settled };
}
