// Clay's heartbeat driver: a Space's wake — moved verbatim from run-agent/index.ts (ATHP-022 Stage 1).
// Shared run plumbing (ExecArgs, addStep, execute, …) stays in index.ts; this file imports it from there.

import { type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import Anthropic from "npm:@anthropic-ai/sdk@0.110.0";
import { createRunRequestSnapshot, type RunRequestSnapshot } from "../../../_shared/runRequest.ts";
import { callRunModel } from "../modelRequest.ts";
import { makeUsageRecorder } from "../usage.ts";
import { toolParamsFor, type RunToolDef } from "../../../_shared/toolLoading.ts";
import { catalogTool } from "../../../_shared/catalog.ts";
import { makeRunEventSink, recordRunEvent } from "../../../_shared/runEvents.ts";
import { matchPendingCapabilities } from "../../../_shared/pendingCapability.ts";
import { resolveAgentConfig, type WorkerConfigRow } from "../../agentConfig.ts";
import { parseManifest } from "../../../_shared/connectorManifest.ts";
import { parseRunVerdict } from "../../../_shared/runVerdict.ts";
import { correctionExhaustedSignals, type ExhaustedRunFact } from "../../../_shared/correctionEnvelope.ts";
import { parseProposedReadings } from "../../../_shared/readingsGate.ts";
import { runLoop, type LoopState, type ToolCall } from "../../../_shared/agentLoop.ts";
import {
  buildHeartbeatSnapshot, carryDigestFingerprints, digestTitleFor, fingerprintOf, HEARTBEAT_KIND_LABEL,
  type HeartbeatSignal,
} from "../../../_shared/heartbeatSnapshot.ts";
import { credentialAnomalySignals, type CredentialUseFact } from "../../../_shared/credentialAnomalies.ts";
import { calibrationCandidateSignals, type CalibrationCandidateFact } from "../../../_shared/verifierCalibration.ts";
import { constraintDraftSignals } from "../../../_shared/constraintDrafts.ts";
import { loadRunBudget } from "../../budget.ts";
import {
  HEARTBEAT_MAX_TURNS, MAX_HEARTBEAT_WAKE_COST_USD, SLICE_MS, addStep, execute, stepBase, stepNext,
} from "../../index.ts";
import type { ExecArgs, Run, Transcript } from "../../index.ts";

// ── Clay's heartbeat driver: a Space's wake ─────────────────────────
// serve() claimed the run (status running) for a schedule's start, or
// for the tick's revival of a wake the platform cut off. The wake's
// three layers stay apart, here as everywhere in the design: the tick
// decided WHEN (deterministic), this driver inspects WHAT waits
// (deterministic), and only the speaking — whether a digest is worth
// sending, and how it reads — is the model's, through one internal
// tool. A wake always leaves its record: the run and its steps are the
// evidence it happened, silent or not. It takes no other action, in
// any approval mode: nobody asked it to work, so it only ever speaks.

const NOTIFY_DIGEST_TOOL: RunToolDef = {
  name: "notify_digest",
  description:
    "放置された待ちのダイジェストを、有効化したオーナーへ1件だけ通知する。items には提示された候補の signalId と見出しだけを渡す（候補に無い対象については通知できない）。" +
    "通知しない判断なら、この道具は呼ばず、理由を書いて終える。",
  input_schema: {
    type: "object",
    properties: {
      summary: { type: "string", description: "ダイジェスト全体の総括（1〜2文）" },
      items: {
        type: "array",
        items: {
          type: "object",
          properties: {
            signalId: { type: "string" },
            headline: { type: "string", description: "何が・どれだけ待っているかの短い見出し" },
          },
          required: ["signalId", "headline"],
          additionalProperties: false,
        },
      },
    },
    required: ["summary", "items"],
    additionalProperties: false,
  },
};

function heartbeatSystemPrompt(agentName: string): string {
  return [
    `あなたは ${agentName}。この Space のハートビートとして起きました。`,
    "あなたの責任は1つだけです: 有効化したオーナーが見られる待ちのうち、長く放置されたものを、要るときだけ持ち上げること。",
    "- 通知しないことが既定の姿勢です。発生時の通知は既に出ていて、これは「放置」の再浮上です。本当に人の目が要るものだけを選んでください。",
    "- 確信が持てない候補は落としてください。間違って起こすより、黙る方がましです。",
    "- 通知するときは notify_digest を1回だけ呼びます。items には提示された候補の signalId と、人の言葉の短い見出しを。候補に無いものは作れません。",
    "- 通知しないときは、道具を呼ばず、理由を1〜2文で書いて終えてください。その文章が判断の記録として残ります。",
    "- あなたは実行しません。承認の代行、実行の開始や再開は、どの権限モードでもハートビートの仕事ではありません。",
  ].join("\n");
}

/** The Space's AI Worker a heartbeat speaks as: the run's own Worker
 *  when the tick named one, else the Space's in-Clayware worker (the
 *  automations selection: an active AI worker not handed to Claude
 *  Code, "Claude" preferred). Null runs as the default agent. */
async function loadHeartbeatWorker(admin: SupabaseClient, run: Run): Promise<WorkerConfigRow | null> {
  if (run.worker_id) {
    const { data } = await admin.from("workers").select("name, ai_config, ai_model").eq("id", run.worker_id).maybeSingle();
    if (data) return data as WorkerConfigRow;
  }
  if (!run.activity_space_id) return null;
  const { data } = await admin.from("workers").select("name, ai_config, ai_model")
    .eq("activity_space_id", run.activity_space_id).eq("type", "ai_agent").eq("status", "active");
  const inClayware = ((data ?? []) as WorkerConfigRow[])
    .filter((w) => (w.ai_config as Record<string, unknown> | null)?.runner !== "claude-code");
  return inClayware.find((w) => w.name === "Claude") ?? inClayware[0] ?? null;
}

/**
 * The waits, read as the enabling owner (their RLS is the wake's field
 * of view: a wait they cannot see is not theirs to be told about).
 * Each source is read on its own; one source failing empties only
 * itself, never the inspection.
 */
async function readHeartbeatSignals(userDb: SupabaseClient, spaceId: string): Promise<HeartbeatSignal[]> {
  const signals: HeartbeatSignal[] = [];
  const guard = async <T,>(read: PromiseLike<{ data: T | null }>, fallback: T): Promise<T> => {
    try { return (await read).data ?? fallback; } catch { return fallback; }
  };

  // Element titles for the run- and action-shaped waits, in one batch.
  const titleOf = async (elementIds: (string | null)[]): Promise<Map<string, string>> => {
    const ids = [...new Set(elementIds.filter((x): x is string => !!x))];
    if (!ids.length) return new Map();
    const rows = await guard(userDb.from("elements").select("id, title").in("id", ids), [] as { id: string; title: string }[]);
    return new Map(rows.map((e) => [e.id, e.title]));
  };

  // ── Approvals waiting (Element's, and the Copilot's expiring ones) ──
  const actions = await guard(
    userDb.from("agent_actions").select("id, element_id, summary, created_at, expires_at, input")
      .eq("status", "pending").order("created_at", { ascending: true }).limit(40),
    [] as { id: string; element_id: string | null; summary: string; created_at: string; expires_at: string | null; input: unknown }[],
  );
  const actionTitles = await titleOf(actions.map((x) => x.element_id));
  for (const x of actions) {
    // A circuit-breaker hold (B11) waits as a pending action too, but
    // it speaks through its own signal below — the one that carries
    // the trip's reason — never as a plain approval wait as well.
    const heldInput = x.input && typeof x.input === "object" && !Array.isArray(x.input)
      ? (x.input as Record<string, unknown>) : null;
    if (heldInput?.breaker) continue;
    const label = (x.element_id ? actionTitles.get(x.element_id) : null) ?? x.summary;
    if (x.expires_at) {
      signals.push({ kind: "approval_copilot", id: x.id, since: x.created_at, expiresAt: x.expires_at, label, place: "Copilot の会話で判断できます" });
    } else {
      signals.push({ kind: "approval_element", id: x.id, since: x.created_at, label, place: "Element で判断できます" });
    }
  }

  // ── Runs waiting: for an answer, for review, on their readings,
  //    stopped on an error, or failed ──
  const runs = await guard(
    userDb.from("agent_runs").select("id, status, element_id, summary, proposed_readings, verdict, failure_detail, updated_at, finished_at")
      .eq("activity_space_id", spaceId)
      .in("status", ["awaiting_input", "awaiting_review", "paused", "failed", "completed"])
      .order("updated_at", { ascending: true }).limit(60),
    [] as { id: string; status: string; element_id: string | null; summary: string | null; proposed_readings: unknown; verdict: unknown; failure_detail: unknown; updated_at: string; finished_at: string | null }[],
  );
  const runTitles = await titleOf(runs.map((r) => r.element_id));
  const exhaustedFacts: ExhaustedRunFact[] = [];
  for (const r of runs) {
    const label = (r.element_id ? runTitles.get(r.element_id) : null) ?? r.summary ?? "実行";
    // A settled failure whose rule escalated to the Inbox (B13): the
    // heartbeat is its delivery — raised as failure_escalation,
    // INSTEAD of the plain run_failed for a failed run, and also for
    // a run that sealed completed or rests in review with a failed
    // verdict, whose failure no other signal would carry.
    const fd = r.failure_detail && typeof r.failure_detail === "object" && !Array.isArray(r.failure_detail)
      ? r.failure_detail as { class?: unknown; escalate?: { target?: unknown } | null } : null;
    const inboxEscalation = fd?.escalate?.target === "inbox" && typeof fd.class === "string"
      ? { failureClass: fd.class } : null;
    if (r.status === "awaiting_input") {
      signals.push({ kind: "run_answer", id: r.id, since: r.updated_at, version: r.updated_at, label, place: "会話で答えられます" });
    } else if (r.status === "awaiting_review") {
      signals.push({ kind: "run_review", id: r.id, since: r.updated_at, label, place: "Element の実行パネルで確認できます" });
    } else if (r.status === "paused") {
      signals.push({ kind: "run_paused", id: r.id, since: r.updated_at, version: r.updated_at, label, place: "Element の実行パネルで再開できます" });
    } else if (r.status === "failed") {
      if (inboxEscalation) {
        signals.push({ kind: "failure_escalation", id: r.id, since: r.finished_at ?? r.updated_at, label: `${label}: ${inboxEscalation.failureClass}`, place: "Element の実行パネルで確認できます" });
      } else {
        signals.push({ kind: "run_failed", id: r.id, since: r.finished_at ?? r.updated_at, label, place: "Element の実行パネルで確認できます" });
      }
    }
    if (inboxEscalation && (r.status === "completed" || r.status === "awaiting_review")) {
      signals.push({ kind: "failure_escalation", id: r.id, since: r.finished_at ?? r.updated_at, label: `${label}: ${inboxEscalation.failureClass}`, place: "Element の実行パネルで確認できます" });
    }
    const held = parseProposedReadings(r.proposed_readings)
      ?.some((p) => !p.applied && p.heldReason === "awaiting-acceptance");
    if (held) {
      signals.push({ kind: "readings", id: r.id, since: r.finished_at ?? r.updated_at, label, place: "Element の仕事を受け入れると反映されます" });
    }
    // A run whose revisions ran out (B3) is collected here and judged
    // by the pure builder below: its finish stood failed, so the wait
    // is not on the unit but on the plan that produced it.
    if ((r.status === "completed" || r.status === "awaiting_review") && r.element_id) {
      exhaustedFacts.push({
        runId: r.id, elementId: r.element_id,
        elementTitle: runTitles.get(r.element_id) ?? null,
        verdict: parseRunVerdict(r.verdict),
        finishedAt: r.finished_at, updatedAt: r.updated_at,
      });
    }
  }
  signals.push(...correctionExhaustedSignals(exhaustedFacts));

  // ── The mechanical log's health (P-22): runs finished in this
  //    Space in the last day, but the log holds nothing for the same
  //    window — the writer is failing silently (a missing table, a
  //    broken grant), which is exactly the failure the log exists to
  //    make impossible to miss. One signal per Space per day: its
  //    version is the day, so a continuing failure re-raises daily
  //    and a fixed one goes quiet on its own.
  {
    const dayAgo = new Date(Date.now() - 24 * 3600_000).toISOString();
    const finishedRuns = runs.filter((r) => r.finished_at && r.finished_at >= dayAgo);
    if (finishedRuns.length) {
      const anyEvent = await guard(
        userDb.from("run_events").select("id").eq("activity_space_id", spaceId).gte("at", dayAgo).limit(1),
        [] as { id: string }[],
      );
      if (!anyEvent.length) {
        signals.push({
          kind: "log_write_degraded", id: spaceId, since: finishedRuns[0].finished_at ?? dayAgo,
          version: dayAgo.slice(0, 10),
          label: "動作ログが記録されていません（実行は終わっているのに、機械的ログが空です）",
          place: "設定 › AI の動作ログで確認できます",
        });
      }
    }
  }

  // ── Work itself waiting for a person's review ──
  const reviewing = await guard(
    userDb.from("elements").select("id, title, updated_at, space_object:objects!elements_object_id_fkey!inner(activity_space_id)")
      .eq("status", "review").eq("space_object.activity_space_id", spaceId)
      .order("updated_at", { ascending: true }).limit(20),
    [],
  );
  for (const e of reviewing) {
    signals.push({ kind: "element_review", id: e.id, since: e.updated_at, version: e.updated_at, label: e.title, place: "Element で確認できます" });
  }

  // ── Drafted connections waiting: for review, or for an answer ──
  const drafts = await guard(
    userDb.from("integration_drafts").select("id, name, status, expires_at, updated_at")
      .eq("activity_space_id", spaceId).in("status", ["awaiting_review", "awaiting_input"])
      .order("updated_at", { ascending: true }).limit(20),
    [] as { id: string; name: string; status: string; expires_at: string | null; updated_at: string }[],
  );
  for (const d of drafts) {
    if (d.status === "awaiting_review") {
      signals.push({ kind: "draft_review", id: d.id, since: d.updated_at, version: "awaiting_review", expiresAt: d.expires_at, label: d.name, place: "接続の審査画面で判断できます" });
    } else {
      signals.push({ kind: "draft_input", id: d.id, since: d.updated_at, version: "awaiting_input", label: d.name, place: "起草の画面で答えられます" });
    }
  }

  // ── Promotion drafts waiting the same two ways (condition 5) ──
  const promotions = await guard(
    userDb.from("promotion_drafts").select("id, name, status, expires_at, updated_at")
      .eq("activity_space_id", spaceId).in("status", ["awaiting_review", "awaiting_input"])
      .order("updated_at", { ascending: true }).limit(20),
    [] as { id: string; name: string | null; status: string; expires_at: string | null; updated_at: string }[],
  );
  for (const p of promotions) {
    if (p.status === "awaiting_review") {
      signals.push({ kind: "promotion_review", id: p.id, since: p.updated_at, version: "awaiting_review", expiresAt: p.expires_at, label: p.name ?? "昇格ドラフト", place: "ハーネスの昇格ドラフトで判断できます" });
    } else {
      signals.push({ kind: "promotion_input", id: p.id, since: p.updated_at, version: "awaiting_input", label: p.name ?? "昇格ドラフト", place: "昇格の起草の画面で答えられます" });
    }
  }

  // ── Automations standing in failure ──
  const automations = await guard(
    userDb.from("automations").select("id, name, last_fired_at, updated_at")
      .eq("activity_space_id", spaceId).eq("last_status", "failed")
      .order("last_fired_at", { ascending: true }).limit(20),
    [] as { id: string; name: string; last_fired_at: string | null; updated_at: string }[],
  );
  for (const au of automations) {
    const since = au.last_fired_at ?? au.updated_at;
    signals.push({ kind: "automation_failed", id: au.id, since, version: since, label: au.name, place: "自動化の画面で確認できます" });
  }

  // ── Pending-capability rules whose command has landed ──
  // A rule waited from the day it was recorded (its `since`), so the
  // threshold reads as how long the person has waited for the
  // capability — and the fingerprint (capability:<memory id>) dedups
  // it to one telling, however it arrived: a connection test's rebuild,
  // a G4 activation, a preset update. The rules read here are this
  // Space's and the heartbeat owner's own (their session's RLS view);
  // the match itself is the shared deterministic one.
  const pendingRules = await guard(
    userDb.from("memories").select("id, topic_key, title, created_at, scope, activity_space_id")
      .eq("status", "active").eq("kind", "procedure").like("topic_key", "pending-capability:%")
      .order("created_at", { ascending: true }).limit(40),
    [] as { id: string; topic_key: string | null; title: string; created_at: string; scope: string; activity_space_id: string | null }[],
  );
  const spaceRules = pendingRules.filter((r) => r.scope === "personal" || r.activity_space_id === spaceId);
  if (spaceRules.length) {
    const conns = await guard(
      userDb.from("integrations").select("preset, manifest")
        .eq("activity_space_id", spaceId).in("kind", ["mcp", "http"]),
      [] as { preset: string | null; manifest: unknown }[],
    );
    const namesByPreset = new Map<string, string[]>();
    for (const c of conns) {
      if (!c.preset) continue;
      const names = parseManifest(c.manifest).manifest.commands.map((cmd) => cmd.name);
      namesByPreset.set(c.preset, [...(namesByPreset.get(c.preset) ?? []), ...names]);
    }
    for (const [preset, names] of namesByPreset) {
      for (const rule of matchPendingCapabilities(spaceRules, preset, names)) {
        signals.push({
          kind: "capability_landed", id: rule.id, since: rule.created_at,
          label: rule.title, place: "会話で効かせ始められます",
        });
      }
    }
  }

  // ── Credential anomalies (secure-login PR4) ──
  // The credential trail is owner-readable only; the heartbeat reads
  // as the enabling owner, so a Space whose heartbeat owner cannot
  // read the trail yields no rows and no signals — never an error.
  // The derivation is the shared pure one (credentialAnomalies.ts):
  // repeated release refusals, repeated auth failures, credentials
  // stored and never spent, one-time spends no run claimed. Like
  // every heartbeat signal these are candidates for a telling, not
  // an action: nothing here touches a credential.
  const credentialUses = await guard(
    userDb.from("credential_uses").select("id, credential_kind, integration_id, site_credential_id, event, run_id, origin, created_at")
      .eq("activity_space_id", spaceId).order("created_at", { ascending: false }).limit(500),
    [] as CredentialUseFact[],
  );
  if (credentialUses.length) {
    const conns = await guard(
      userDb.from("integrations").select("id, name").eq("activity_space_id", spaceId),
      [] as { id: string; name: string }[],
    );
    const sites = await guard(
      userDb.from("site_credentials").select("id, origin").eq("activity_space_id", spaceId),
      [] as { id: string; origin: string }[],
    );
    signals.push(...credentialAnomalySignals(credentialUses, {
      integrationName: new Map(conns.map((c) => [c.id, c.name])),
      siteOrigin: new Map(sites.map((s) => [s.id, s.origin])),
    }, new Date()));
  }

  // ── Definition-revision candidates (B5 calibration) ──
  // The tick evaluator opens these where a definition's verifier and
  // its humans systematically disagree; the wait is the person's
  // revision decision, standing since the candidate opened. The rows
  // are member-readable and the heartbeat reads as the enabling
  // owner, so the field of view is the Space's own. The shaping is
  // the shared pure one (verifierCalibration.ts); the heartbeat can
  // only tell about a candidate — resolving one is the owner's act
  // in the harness's drill-down, through the owner-checked RPC.
  const revisionCandidates = await guard(
    userDb.from("definition_revision_candidates").select("id, definition_id, reason, rate, pairs, created_at")
      .eq("activity_space_id", spaceId).eq("status", "open")
      .order("created_at", { ascending: true }).limit(20),
    [] as { id: string; definition_id: string; reason: string; rate: number | string; pairs: number; created_at: string }[],
  );
  if (revisionCandidates.length) {
    const defs = await guard(
      userDb.from("definitions").select("id, name").in("id", revisionCandidates.map((c) => c.definition_id)),
      [] as { id: string; name: string }[],
    );
    const facts: CalibrationCandidateFact[] = revisionCandidates.map((c) => ({
      id: c.id, definitionId: c.definition_id, reason: c.reason,
      rate: Number(c.rate), pairs: c.pairs, createdAt: c.created_at,
    }));
    signals.push(...calibrationCandidateSignals(facts, new Map(defs.map((d) => [d.id, d.name]))));
  }

  // ── Constraint drafts waiting for review (B6) ──
  // The tick's derivation drafts these from outcome clusters; the
  // wait is the owner's activation decision, standing since the
  // draft was written. The shaping is the shared pure one
  // (constraintDrafts.ts): the heartbeat can only tell about a
  // draft — activating one is the owner's act in the harness queue,
  // through the owner-checked RPC.
  const constraintDraftRows = await guard(
    userDb.from("constraint_drafts").select("id, constraint_text, target_definition_id, target_strategy_id, created_at, expires_at")
      .eq("activity_space_id", spaceId).eq("status", "awaiting_review")
      .order("created_at", { ascending: true }).limit(20),
    [] as { id: string; constraint_text: string | null; target_definition_id: string | null; target_strategy_id: string | null; created_at: string; expires_at: string | null }[],
  );
  if (constraintDraftRows.length) {
    const nameOf = new Map<string, string>();
    const defIds = [...new Set(constraintDraftRows.map((d) => d.target_definition_id).filter((x): x is string => !!x))];
    const stratIds = [...new Set(constraintDraftRows.map((d) => d.target_strategy_id).filter((x): x is string => !!x))];
    if (defIds.length) {
      const defs = await guard(userDb.from("definitions").select("id, name").in("id", defIds), [] as { id: string; name: string }[]);
      for (const d of defs) nameOf.set(d.id, d.name);
    }
    if (stratIds.length) {
      const strats = await guard(userDb.from("strategies").select("id, name").in("id", stratIds), [] as { id: string; name: string }[]);
      for (const s of strats) nameOf.set(s.id, s.name);
    }
    signals.push(...constraintDraftSignals(constraintDraftRows.map((d) => ({
      id: d.id,
      text: d.constraint_text ?? "",
      targetName: (d.target_definition_id ? nameOf.get(d.target_definition_id) : d.target_strategy_id ? nameOf.get(d.target_strategy_id) : undefined) ?? "対象",
      createdAt: d.created_at,
      expiresAt: d.expires_at,
    }))));
  }

  // ── Circuit-breaker holds (B11) ──
  // A trip rests its run on a pending decision; the wait that matters
  // is the trip itself, whose reason line carries the rule, the target
  // and the count. Only trips whose run still rests are signals — a
  // trip a person already answered is acknowledged on its row, and a
  // run that was cancelled out from under its hold no longer waits.
  const tripRows = await guard(
    userDb.from("breaker_trips").select("id, run_id, reason, created_at")
      .eq("activity_space_id", spaceId).eq("status", "open")
      .order("created_at", { ascending: true }).limit(20),
    [] as { id: string; run_id: string; reason: string; created_at: string }[],
  );
  if (tripRows.length) {
    const resting = await guard(
      userDb.from("agent_runs").select("id").eq("activity_space_id", spaceId).eq("status", "awaiting_approval")
        .in("id", tripRows.map((t) => t.run_id)),
      [] as { id: string }[],
    );
    const restingIds = new Set(resting.map((r) => r.id));
    for (const t of tripRows) {
      if (!restingIds.has(t.run_id)) continue;
      signals.push({ kind: "breaker_trip", id: t.id, since: t.created_at, label: t.reason, place: "Element の実行パネルで承認か却下を判断できます" });
    }
  }

  return signals;
}

export async function heartbeat(a: ExecArgs): Promise<void> {
  stepBase.delete(a.run.id);
  stepNext.delete(a.run.id);
  const { run, admin, userDb, user } = a;
  const spaceId = run.activity_space_id;
  const complete = async (summary: string) => {
    await admin.from("agent_runs").update({
      status: "completed", summary: summary.slice(0, 300), error: null,
      finished_at: new Date().toISOString(), continuation_token: null,
    }).eq("id", run.id).eq("status", "running");
  };
  if (!spaceId) { await complete("通知なし"); return; } // a heartbeat run is its Space's; the row cannot exist otherwise

  const { data: spaceRow } = await admin.from("activity_spaces")
    .select("name, heartbeat_notify_after_hours, heartbeat_monthly_budget_usd")
    .eq("id", spaceId).maybeSingle();
  const thresholdHours = Number(spaceRow?.heartbeat_notify_after_hours ?? 24) || 24;
  const subCap = Number(spaceRow?.heartbeat_monthly_budget_usd ?? 2);

  // What the last completed wake told: dedup reads its digest, and a
  // wake that told nothing still carries the memory forward (the
  // fingerprints are re-derived against what is still pending).
  const { data: prevRuns } = await admin.from("agent_runs").select("transcript")
    .eq("activity_space_id", spaceId).eq("mode", "heartbeat").eq("status", "completed")
    .neq("id", run.id).order("created_at", { ascending: false }).limit(1);
  const prevFingerprints = ((prevRuns?.[0]?.transcript as Transcript | null)?.digest?.fingerprints ?? [])
    .filter((x): x is string => typeof x === "string");

  // The month's heartbeat spend against its sub-cap (the Space's whole
  // budget still stands over the wake through loadRunBudget, below).
  const monthStart = new Date(); monthStart.setUTCDate(1); monthStart.setUTCHours(0, 0, 0, 0);
  const { data: monthRuns } = await admin.from("agent_runs").select("cost_usd")
    .eq("activity_space_id", spaceId).eq("mode", "heartbeat")
    .gte("created_at", monthStart.toISOString()).neq("id", run.id);
  const monthSpent = ((monthRuns ?? []) as { cost_usd: number | string }[])
    .reduce((s, r) => s + Number(r.cost_usd || 0), 0);

  // ── Inspection (deterministic): the snapshot this wake judges ──────
  const now = new Date();
  const signals = await readHeartbeatSignals(userDb, spaceId);
  const snap = buildHeartbeatSnapshot(signals, { now, thresholdHours, previousFingerprints: prevFingerprints });
  const pendingFps = signals.map((s) => fingerprintOf(s));
  const byKind = new Map<string, { count: number; oldest: number }>();
  for (const p of snap.pending) {
    const cur = byKind.get(p.kind) ?? { count: 0, oldest: 0 };
    cur.count += 1; cur.oldest = Math.max(cur.oldest, p.waitedHours);
    byKind.set(p.kind, cur);
  }
  const kindLines = [...byKind.entries()].map(([kind, v]) =>
    `${HEARTBEAT_KIND_LABEL[kind as keyof typeof HEARTBEAT_KIND_LABEL]} ${v.count}件（最古 ${Math.floor(v.oldest)}時間）`);
  const inspectedTotal = snap.pending.length;
  await addStep(admin, run.id, "status",
    inspectedTotal ? `ハートビート: ${kindLines.join("、")}を確認` : "ハートビート: 待ちはありません",
    [
      inspectedTotal ? `閾値（${thresholdHours}時間）を超えた待ち: ${inspectedTotal}件` : "閾値を超えた待ちはありませんでした。",
      snap.candidates.length ? `通知の候補: ${snap.candidates.length}件` : null,
      snap.silenced ? `通知済みのため静かにする待ち: ${snap.silenced}件` : null,
    ].filter(Boolean).join("\n"));

  const saveTranscript = async (state: LoopState | null, notified: string[]) => {
    const transcript: Transcript = {
      messages: state?.messages ?? [], turns: state?.turns ?? 0, nudges: 0, revisions: 0,
      digest: { at: now.toISOString(), fingerprints: carryDigestFingerprints(prevFingerprints, pendingFps, notified) },
    };
    const clean = JSON.parse(JSON.stringify(transcript).replace(/\u0000/g, ""));
    await admin.from("agent_runs").update({ transcript: clean }).eq("id", run.id);
  };

  if (!snap.candidates.length) { await saveTranscript(null, []); await complete("通知なし"); return; }
  if (monthSpent >= subCap) {
    await addStep(admin, run.id, "status", "今月は上限のため点検のみ",
      `ハートビートの今月の費用がサブ上限（$${subCap}）に達しているため、候補 ${snap.candidates.length} 件の通知判断はしませんでした。`);
    await saveTranscript(null, []);
    await complete("点検のみ（月次上限）");
    return;
  }

  // ── Speech (the model's, and nothing else): pick from the snapshot ─
  const worker = await loadHeartbeatWorker(admin, run);
  const config = resolveAgentConfig(worker, null, run.model);
  const { agentName, model } = config;
  const inspectionOnly = async (reason: string) => {
    await addStep(admin, run.id, "status", "点検のみで終えます", reason);
    await saveTranscript(null, []);
    await complete("通知なし");
  };
  if (config.disabledReason) { await inspectionOnly(config.disabledReason); return; }
  if (config.providerId) {
    await inspectionOnly(`${agentName} のモデル接続先は、ハートビートの通知判断ではまだ使えません。点検のみで終えます。`);
    return;
  }
  if (!a.anthropicKey) { await inspectionOnly("ANTHROPIC_API_KEY が設定されていないため、通知判断はしませんでした。"); return; }
  const modelClient = new Anthropic({ apiKey: a.anthropicKey });
  await admin.from("agent_runs").update({ model }).eq("id", run.id);

  const { budget, spentBefore } = await loadRunBudget(admin, run, user.id);
  const { usage, recordUsage } = makeUsageRecorder({ admin, run, defaultModel: model, defaultPrice: config.price });

  const bySignalId = new Map(snap.candidates.map((c) => [c.signalId, c]));
  let notified: string[] = [];
  const executeCall = async (call: ToolCall): Promise<{ content: string; is_error?: boolean }> => {
    if (call.name !== NOTIFY_DIGEST_TOOL.name) {
      return { content: `この wake で使える道具は notify_digest だけです: ${call.name}`, is_error: true };
    }
    if (notified.length) return { content: "この wake の通知はすでに送りました。" };
    const itemsIn = Array.isArray(call.input.items) ? call.input.items : [];
    const items = itemsIn.flatMap((x) => {
      const o = (x ?? {}) as { signalId?: unknown; headline?: unknown };
      const c = bySignalId.get(String(o.signalId ?? ""));
      return c ? [{ c, headline: String(o.headline ?? "").trim().slice(0, 200) }] : [];
    });
    if (!items.length) {
      return { content: "候補に無い signalId ばかりでした。提示された候補の id だけを使ってください。", is_error: true };
    }
    const summary = String(call.input.summary ?? "").trim().slice(0, 500);
    const title = digestTitleFor(items.map((i) => i.c));
    const lines = items.slice(0, 3).map((i) => `・${i.headline || i.c.label}（${i.c.place}）`);
    if (items.length > 3) lines.push(`ほか ${items.length - 3} 件`);
    const body = [summary, ...lines].filter(Boolean).join("\n").slice(0, 2000);
    const { error } = await admin.from("notifications").insert({
      recipient_id: run.triggered_by, actor_name: agentName, kind: "heartbeat",
      agent_run_id: run.id, title, body,
    });
    if (error) return { content: `通知を送れませんでした: ${error.message}`, is_error: true };
    notified = items.map((i) => i.c.signalId);
    await addStep(admin, run.id, "action", `ダイジェストを通知: ${items.length}件`, `${title}\n${body}`);
    return { content: `通知しました（${items.length}件）。短く終えてください。` };
  };

  const opening = [
    `【ハートビート点検 — Space「${spaceRow?.name ?? ""}」】`,
    `閾値（${thresholdHours}時間）を超えて放置されている待ちが ${snap.candidates.length} 件あります。通知するか、しないかを判断してください。`,
    "",
    ...snap.candidates.map((c) => `- [${c.signalId}] ${HEARTBEAT_KIND_LABEL[c.kind]}: ${c.label} — ${Math.floor(c.waitedHours)}時間待ち`
      + (c.expiryHours !== null && c.expiryHours < thresholdHours ? `（失効まで約 ${Math.max(0, Math.floor(c.expiryHours))} 時間）` : "")
      + (c.escalated ? "（一度通知済みで、さらに放置されています）" : "")
      + `。判断の場所: ${c.place}`),
  ].join("\n");
  const state: LoopState = { messages: [{ role: "user", content: opening }], turns: 0, nudges: 0, revisions: 0 };
  const cache = { cache_control: { type: "ephemeral" as const } };
  const toolParams = toolParamsFor([NOTIFY_DIGEST_TOOL], cache, false);
  let requestSnapshot: RunRequestSnapshot = run.transcript?.request ?? createRunRequestSnapshot({
    model,
    systemText: heartbeatSystemPrompt(agentName),
    effort: "low",
    enableContextEditing: false,
    maxTokens: 4000,
    envFeatures: Deno.env.get("CLAY_RUN_FEATURES"),
  });
  let lastMessageId: string | null = run.transcript?.lastMessageId ?? null;
  const deadline = Date.now() + SLICE_MS;
  const sliceSignal = () => AbortSignal.timeout(Math.max(deadline - Date.now(), 1));

  const outcome = await runLoop(state, {
    events: makeRunEventSink(admin, run, (name) => catalogTool(name)?.input_schema),
    callModel: async (messages) => {
      const { turn, raw: res, snapshot: nextSnap } = await callRunModel({
        client: modelClient,
        model,
        snapshot: requestSnapshot,
        toolParams,
        messages,
        signal: sliceSignal(),
        lastMessageId,
        includeDiagnostics: true,
        onBaselineFallback: async (fallback, reason) => {
          requestSnapshot = fallback;
          await addStep(admin, run.id, "status", "拡張した呼び出しが断られたため、基本の呼び出しで続けます", reason);
        },
        onResponseIds: ({ messageId }) => { if (messageId) lastMessageId = messageId; },
      });
      requestSnapshot = nextSnap;
      const blocks = (res.content ?? []) as { type: string; text?: string }[];
      const words = blocks.filter((b) => b.type === "text" && b.text?.trim()).map((b) => b.text!.trim()).join("\n\n");
      if (words && blocks.some((b) => b.type === "tool_use")) await addStep(admin, run.id, "thought", words.split("\n")[0].slice(0, 200), words);
      return turn;
    },
    kindOf: () => "internal",
    needsApproval: () => false,
    execute: (call) => executeCall(call),
    onUsage: recordUsage,
    onSliceAbort: ({ sliceAborts, gaveUp }) => {
      void recordRunEvent(admin, {
        runId: run.id, spaceId: run.activity_space_id, kind: "failure",
        errorClass: "timeout", payload: { phase: "slice_abort", attempt: sliceAborts, gave_up: gaveUp },
      });
    },
    afterTurn: () => saveTranscript(state, notified),
    budgetExceeded: () => spentBefore + usage.cost >= budget
      || usage.cost >= MAX_HEARTBEAT_WAKE_COST_USD
      || monthSpent + usage.cost >= subCap,
    cancelled: async () => {
      const { data } = await admin.from("agent_runs").select("status").eq("id", run.id).maybeSingle();
      return data?.status === "cancelled";
    },
    nudge: "通知するなら notify_digest を呼んでください。しないなら、理由を書いて終えてください。",
  }, { maxTurnsThisCall: HEARTBEAT_MAX_TURNS, maxTotalTurns: HEARTBEAT_MAX_TURNS, deadline });

  await saveTranscript(state, notified);
  const toldSummary = `${notified.length}件を通知`;
  switch (outcome.kind) {
    case "children":
    case "deferred":
      await admin.from("agent_runs").update({ status: "failed", finished_at: new Date().toISOString(), error: "このドライバでは子タスク待機・繰越を使えません。" }).eq("id", run.id);
      return;
    case "finished":
      if (!notified.length && outcome.finish.message) {
        await addStep(admin, run.id, "thought", "通知しないと判断しました", outcome.finish.message.slice(0, 2000));
      }
      await complete(notified.length ? toldSummary : "通知なし");
      return;
    case "budget":
      await addStep(admin, run.id, "error", "予算の上限に達しました",
        usage.cost >= MAX_HEARTBEAT_WAKE_COST_USD
          ? `この wake の上限（$${MAX_HEARTBEAT_WAKE_COST_USD}）に達しました。`
          : "予算の上限に達したため、この wake の判断を終えます。");
      await complete(notified.length ? toldSummary : "点検のみ（月次上限）");
      return;
    case "refusal":
      await addStep(admin, run.id, "thought", "モデルが判断を断りました", outcome.detail.slice(0, 500));
      await complete(notified.length ? toldSummary : "通知なし");
      return;
    case "cancelled":
      await addStep(admin, run.id, "status", "停止しました");
      return;
    default: // yield / limit: a wake takes no continuation; it closes as it stands
      await addStep(admin, run.id, "status", "判断の上限で区切りました", "この wake は続きを持たないため、現在の状態で閉じます。次回の wake が改めて点検します。");
      await complete(notified.length ? toldSummary : "通知なし");
      return;
  }
}
