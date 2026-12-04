// run-agent/index.ts から逐語で切り出した共通配管（Stage 3）。
// 振る舞いは移行前と同一。index.ts はここから再輸出し、既存の import 元は無変更。

import { type FinishPayload } from "../../_shared/agentLoop.ts";
import { updateElementById, errorMessage } from "../../_shared/boardTools.ts";
import { finishDetailOf } from "../../_shared/finishClaims.ts";
import { recordMemoryUses } from "../../_shared/memoryDb.ts";
import { type BoundMeasure, type ProposedReading, validateProposals, readingsDecision, readingsSummaryLine } from "../../_shared/readingsGate.ts";
import { explainRunError, runErrorLine, toldOnce, SAME_CAUSE_QUIET_MS } from "../../_shared/runErrorExplain.ts";
import { errorClassOf, recordRunEvent, runEventTallies, caseIdOfRun, loadRunLogSettings, renderRunSummary, type ErrorClass, scrubbedExcerpt } from "../../_shared/runEvents.ts";
import { type RunVerdict } from "../../_shared/runVerdict.ts";
import { closeRunWorkspace } from "../../_shared/workspaceLifecycle.ts";
import { type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { advanceFrom, applyReadings, elementDelegation, type ExecArgs, type Run } from "../index.ts";

/** Terminal failure: the run cannot go on (a refusal). */
export async function failRun(admin: SupabaseClient, run: Run, message: string) {
  await addStep(admin, run.id, "error", "実行に失敗しました", message);
  await admin.from("agent_runs").update({ status: "failed", error: message, finished_at: new Date().toISOString() }).eq("id", run.id).eq("status", "running");
  // The mechanical log closes the run (P-22): the failure is filed
  // under its class — the raw message stays on the step above, where
  // display material belongs, and never enters the log.
  const failureClass = errorClassOf(message);
  await recordRunEvent(admin, {
    runId: run.id, spaceId: run.activity_space_id, kind: "failure",
    errorClass: failureClass, payload: { phase: "terminal" },
  });
  const { data: closedRun } = await admin.from("agent_runs").select("cost_usd, started_at").eq("id", run.id).maybeSingle();
  const closedRow = closedRun as { cost_usd?: number | null; started_at?: string | null } | null;
  const durationMs = closedRow?.started_at ? Date.now() - new Date(closedRow.started_at).getTime() : null;
  const tallies = await runEventTallies(admin, run.id);
  const failCaseId = await caseIdOfRun(admin, run.element_id);
  await recordRunEvent(admin, {
    runId: run.id, spaceId: run.activity_space_id, kind: "run_finished",
    payload: {
      status: "failed",
      duration_ms: durationMs,
      step_count: tallies.steps, tool_call_count: tallies.toolCalls, failure_count: tallies.failures,
      cost_usd: closedRow?.cost_usd ?? null,
      ...(failCaseId ? { case_id: failCaseId } : {}),
    },
  });
  // Run end destroys the run's workspace (coding PR1): per-run
  // disposal is the classification's premise, so it is not left to
  // the tick's reaper alone. Best effort — a failed destroy leaves
  // the record live and the reaper retries; it never fails the run.
  await closeRunWorkspace(admin, (k) => Deno.env.get(k), run.id, "run_failed", new Date()).catch(() => false);
  if (run.triggered_by) {
    // The notice a person reads is the log's account (P-22 §5): the
    // class and the counts, generated from the record — the raw
    // provider text stays in the drill-down, not on the surface.
    // A Space that turned the run-end summary off gets none.
    const settings = await loadRunLogSettings(admin, run.activity_space_id);
    if (settings.summaryNotify) {
      await admin.from("notifications").insert({
        recipient_id: run.triggered_by, actor_name: "Clayware Agent", kind: "status_change", element_id: run.element_id,
        title: "エージェントの実行が失敗しました",
        body: renderRunSummary({
          status: "failed",
          durationMs,
          tallies, costUsd: closedRow?.cost_usd ?? null,
          failureClass,
        }),
      }).then(() => {}, () => {});
    }
  }
}

/** An error mid-run pauses it: the transcript saved so far stays, and its starter can resume. */
export async function pauseOnError(admin: SupabaseClient, run: Run, message: string) {
  // What the person reads is what happened and who can put it right
  // (runErrorExplain.ts); the provider's raw answer stays on the step.
  const why = explainRunError(message);
  const known = why.cause !== "unknown";
  await addStep(admin, run.id, "error", why.title, known ? `${why.body}\n\n${message}` : message);
  await admin.from("agent_runs").update({ status: "paused", error: runErrorLine(message), continuation_token: null })
    .eq("id", run.id).eq("status", "running");
  // A pause is a failure the run may yet recover from (P-22): filed
  // under its class, with no run_finished — the run has not finished.
  const pauseClass: ErrorClass = (["balance", "key", "rate_limit", "overloaded", "provider", "timeout"] as string[]).includes(why.cause)
    ? (why.cause as ErrorClass)
    : errorClassOf(message);
  await recordRunEvent(admin, {
    runId: run.id, spaceId: run.activity_space_id, kind: "failure",
    errorClass: pauseClass, payload: { phase: "pause" },
  });
  if (run.triggered_by) {
    // A cause that stops every run (an empty balance, a dead key) is told
    // once while its notice still sits in the Inbox unread, not once per
    // paused run. A passing cause is told for each run: each has to be
    // taken up again on its own.
    let told = false;
    if (toldOnce(why.cause)) {
      const { data } = await admin.from("notifications").select("id")
        .eq("recipient_id", run.triggered_by).eq("kind", "status_change").eq("title", why.title)
        .eq("is_read", false).eq("is_archived", false)
        .gte("created_at", new Date(Date.now() - SAME_CAUSE_QUIET_MS).toISOString()).limit(1);
      told = (data ?? []).length > 0;
    }
    if (!told) {
      await admin.from("notifications").insert({
        recipient_id: run.triggered_by, actor_name: "Clayware Agent", kind: "status_change", element_id: run.element_id,
        title: known ? why.title : "エージェントがエラーで一時停止しました", body: why.body.slice(0, 200),
      }).then(() => {}, () => {});
    }
  }
}

// Step numbers are read from the table once per invocation and counted here
// after: the tools of a turn run at the same time, and each step used to cost
// a read before its write.
export const stepBase = new Map<string, Promise<number>>();

export const stepNext = new Map<string, number>();

export async function nextStepIdx(admin: SupabaseClient, runId: string): Promise<number> {
  if (!stepBase.has(runId)) {
    stepBase.set(runId, Promise.resolve(admin.from("agent_run_steps").select("idx").eq("run_id", runId).order("idx", { ascending: false }).limit(1).maybeSingle())
      .then(({ data }) => ((data as { idx?: number } | null)?.idx ?? -1) + 1));
  }
  const base = await stepBase.get(runId)!;
  const idx = stepNext.get(runId) ?? base;
  stepNext.set(runId, idx + 1);
  return idx;
}

export async function addStep(admin: SupabaseClient, runId: string, type: string, title: string, detail?: string | null): Promise<number> {
  const idx = await nextStepIdx(admin, runId);
  // Every step detail passes the one scrub (HG-7): a detail carrying a
  // secret's shape is dropped whole, whichever entry wrote the step —
  // the log-side unification the memory distillation already lives by.
  const cleanDetail = detail ? scrubbedExcerpt(String(detail)) : null;
  await admin.from("agent_run_steps").insert({ run_id: runId, idx, type, title: title.slice(0, 300), detail: cleanDetail });
  await admin.from("agent_runs").update({ step_count: idx + 1 }).eq("id", runId);
  // The transition stands on the mechanical log (P-22) — the step's
  // idx and type only; its title and detail are the model's words and
  // stay display material, never evidence.
  await recordRunEvent(admin, { runId, kind: "step_transition", payload: { step_idx: idx, step_type: type } });
  return idx;
}

/** The memory ids a recall answer says entered the context. */
export function usedIdsOf(data: unknown): string[] {
  if (!data || typeof data !== "object") return [];
  const ids = (data as { usedIds?: unknown }).usedIds;
  return Array.isArray(ids) ? ids.filter((v): v is string => typeof v === "string") : [];
}

/**
 * Records a run's memory uses as steps on the run — the injection's
 * bodies and a recall's — including any auto-promotion a third use
 * completes (memoryDb). Best-effort: the bookkeeping never breaks the
 * turn it rides on. The step writer is the driver's own, so a chat
 * turn's steps keep their chained order.
 */
export async function noteMemoryUse(
  admin: SupabaseClient, runId: string, ids: string[],
  step: (type: string, title: string) => Promise<unknown> = (type, title) => addStep(admin, runId, type, title),
): Promise<void> {
  if (!ids.length) return;
  try {
    const { recorded, promoted, promotedTitles } = await recordMemoryUses(admin, runId, ids);
    if (recorded.length > 0) await step("memory", `記憶を参照しました（${recorded.length} 件）`);
    if (promoted.length > 0) await step("memory", `よく使う記憶を durable に昇格しました: ${(promotedTitles.length ? promotedTitles : promoted).join("、")}`);
  } catch (e) {
    console.error("run-agent: memory use recording failed", e instanceof Error ? e.message : e);
  }
}

/** Rewrites one step in place — a chat draft step becoming the reply it
 *  grew into (draft.ts). The step keeps its place in the trace. */
export async function updateStep(admin: SupabaseClient, runId: string, idx: number, title: string, detail?: string | null, type?: string): Promise<void> {
  await admin.from("agent_run_steps").update({
    title: title.slice(0, 300), detail: detail ? String(detail).slice(0, 8000) : null,
    ...(type ? { type } : {}),
  }).eq("run_id", runId).eq("idx", idx);
}

/** Takes one step back — a draft whose call said nothing worth keeping. */
export async function deleteStep(admin: SupabaseClient, runId: string, idx: number): Promise<void> {
  await admin.from("agent_run_steps").delete().eq("run_id", runId).eq("idx", idx);
}

export async function finishRun(a: ExecArgs, run: Run, agentName: string, finish: FinishPayload, status?: "paused", verdict?: RunVerdict | null, bound?: readonly BoundMeasure[]): Promise<boolean> {
  const { admin, userDb, user } = a;
  // A run stopped meanwhile stays stopped, and says nothing.
  const { data: live } = await admin.from("agent_runs").select("status").eq("id", run.id).maybeSingle();
  if (live?.status !== "running") return false;

  // Under a Portfolio that lets its AI work go on ('auto'), work that passed
  // the verifier is done and unblocks the next; otherwise it waits for review.
  const auto = run.mode !== "reply" && status !== "paused" && finish.outcome === "completed"
    && (await elementDelegation(userDb, run.element_id)) === "auto";

  // In execute mode the Element moves on first — done work waits for a
  // person's review (or is done, under 'auto'), blocked work says so — so
  // that when the run reads as finished, the Element already shows where it
  // went. A reply leaves the status alone.
  if (run.mode !== "reply" && status !== "paused") {
    const { data: el } = await userDb.from("elements").select("status").eq("id", run.element_id).maybeSingle();
    // Part done is a person's call — accept it, or send it back — so it lands
    // in review rather than staying "to do" where nobody would see it.
    const next = finish.outcome === "completed" ? (auto ? "done" : "review") : finish.outcome === "blocked" ? "blocked" : "review";
    if (el && next && !["done", "cancelled"].includes(el.status ?? "") && el.status !== next) {
      // The move acts on the run's bound element_id directly — no fresh
      // resolution of a string under the session's view (write-back
      // binding): the run is about this Element by construction.
      await updateElementById(userDb, run.element_id, { status: next }, { agent: `${agentName}（AI）`, userId: user.id });
      await addStep(admin, run.id, "status", next === "review" ? "Element をレビュー待ちに移動" : next === "done" ? "Element を完了に移動（自動で進める設定）" : "Element をブロック中に移動");
    }
  }

  // ── The finish's proposed readings ──────────────────────────────────────
  // Gated by the run's verdict and the Portfolios' delegation
  // (readingsGate.ts): only a checked pass ever lands — now, under 'auto';
  // held for the work's acceptance, under manual review. Everything else
  // stays on the run with the reason it did not land.
  let proposals: ProposedReading[] | null = null;
  if (verdict && bound && finish.readings?.length) {
    proposals = validateProposals(finish.readings, bound);
    const decision = readingsDecision({ verdict, delegation: await elementDelegation(userDb, run.element_id), elementClosed: false });
    if (decision === "apply") {
      proposals = await applyReadings(admin, run.id, proposals, userDb, user.id);
    } else {
      const heldReason: ProposedReading["heldReason"] = decision === "hold" ? "awaiting-acceptance" : "verdict-not-pass";
      proposals = proposals.map((p) => (p.heldReason === "not-bound" ? p : { ...p, heldReason }));
    }
  }

  const runStatus = status ?? (finish.outcome === "completed" && run.mode !== "reply" && !auto ? "awaiting_review" : "completed");
  const { data: closed } = await admin.from("agent_runs").update({
    status: runStatus, summary: finish.summary, result: finish.message, finished_at: status ? null : new Date().toISOString(),
    error: status === "paused" ? finish.summary : null, continuation_token: null,
    // The verdict is sealed with the finish that stood — written here, at a
    // terminal finish only, and never updated afterwards. So is the finish
    // itself, typed: its claims and unconfirmed list (finishClaims.ts), the
    // record the verdict's accounting counts and the Reviews filter reads.
    ...(verdict ? { verdict } : {}),
    ...(status === undefined ? { finish_detail: finishDetailOf(finish) } : {}),
    ...(proposals ? { proposed_readings: proposals } : {}),
  }).eq("id", run.id).eq("status", "running").select("id").maybeSingle();
  if (!closed) return false;

  // A terminal finish (not a pause — a paused run resumes into the
  // same workspace) destroys the run's workspace (coding PR1):
  // per-run disposal is the classification's premise. Best effort,
  // like failRun's close; the tick's reaper is the backstop.
  if (status === undefined) {
    await closeRunWorkspace(admin, (k) => Deno.env.get(k), run.id, "run_finished", new Date()).catch(() => false);
  }

  // The mechanical log seals the verdict and closes the run (P-22),
  // at a terminal finish only — a pause seals nothing and finishes
  // nothing. The tallies are kept for the run-end summary below.
  let finishTallies: Awaited<ReturnType<typeof runEventTallies>> | null = null;
  let finishDurationMs: number | null = null;
  let finishCostUsd: number | null = null;
  let finishCaseId: string | null = null;
  if (status === undefined) {
    if (verdict) {
      await recordRunEvent(admin, {
        runId: run.id, spaceId: run.activity_space_id, kind: "verdict_sealed",
        payload: { result: verdict.result, source: verdict.source },
      });
    }
    const { data: finRow } = await admin.from("agent_runs").select("started_at, cost_usd").eq("id", run.id).maybeSingle();
    const fin = finRow as { started_at?: string | null; cost_usd?: number | null } | null;
    finishDurationMs = fin?.started_at ? Date.now() - new Date(fin.started_at).getTime() : null;
    finishCostUsd = fin?.cost_usd ?? null;
    finishTallies = await runEventTallies(admin, run.id);
    finishCaseId = await caseIdOfRun(admin, run.element_id);
    await recordRunEvent(admin, {
      runId: run.id, spaceId: run.activity_space_id, kind: "run_finished",
      payload: {
        status: runStatus, duration_ms: finishDurationMs,
        step_count: finishTallies.steps, tool_call_count: finishTallies.toolCalls, failure_count: finishTallies.failures,
        cost_usd: finishCostUsd, ...(finishCaseId ? { case_id: finishCaseId } : {}),
      },
    });
  }

  const label = finish.outcome === "blocked" ? "対応が必要です"
    : run.mode === "reply" ? "返信"
    : finish.outcome === "completed" ? "完了報告" : "途中報告";
  const content = `**${label}** — ${finish.summary}\n\n${finish.message || finish.summary}`;
  // A reply hangs under the comment that asked — only if it is this Element's.
  let parentId: string | null = null;
  if (run.reply_to) {
    const { data: parent } = await userDb.from("element_comments").select("id").eq("id", run.reply_to).eq("element_id", run.element_id).maybeSingle();
    parentId = parent?.id ?? null;
  }
  await admin.from("element_comments").insert({
    element_id: run.element_id, author_id: user.id, author_kind: "ai_agent", author_name: agentName,
    content, ...(parentId ? { parent_id: parentId } : {}),
  });
  const readingsLine = proposals?.length ? readingsSummaryLine(proposals) : "";
  await addStep(admin, run.id, "result", finish.summary, readingsLine ? `${finish.message}\n\n${readingsLine}` : finish.message);

  if (run.triggered_by) {
    // At a terminal finish the Inbox notice is the log's account
    // (P-22 §5): generated from the record's tallies, never from the
    // model's summary — that report stands on the Element's comment
    // above, where it belongs. A Space that turned the run-end
    // summary off gets none; a pause keeps the summary it always had.
    const settings = status === undefined ? await loadRunLogSettings(admin, run.activity_space_id) : null;
    if (!settings || settings.summaryNotify) {
      await admin.from("notifications").insert({
        recipient_id: run.triggered_by, actor_name: agentName, kind: "status_change", element_id: run.element_id,
        title: `${agentName}: ${label}`,
        body: settings && finishTallies
          ? renderRunSummary({
            status: runStatus, durationMs: finishDurationMs, tallies: finishTallies,
            costUsd: finishCostUsd, verdictResult: verdict?.result ?? null, caseId: finishCaseId,
          })
          : finish.summary,
      }).then(() => {}, () => {});
    }
  }

  if (auto) {
    try {
      const { started, skipped, startedLines } = await advanceFrom(a, run.element_id, {
        id: run.id, chain_scope: run.chain_scope, activity_space_id: run.activity_space_id, triggered_by: run.triggered_by,
      });
      if (started.length) await addStep(admin, run.id, "status", `次の作業を ${started.length} 件開始しました`, startedLines.length ? startedLines.join("\n") : null);
      if (skipped.length) await addStep(admin, run.id, "status", `合格済みの ${skipped.length} 件は再実行しませんでした`, "前回の実行で合格（または受け入れ済み）で、Element と定義が変わっていないためです。");
    } catch (e) {
      console.error("run-agent: advance failed", errorMessage(e));
    }
  }
  return true;
}
