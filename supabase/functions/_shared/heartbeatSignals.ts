// Shared Space waiting-work signal reader (UND-07):
// Extracted from clay/engine/drivers/heartbeat.ts so both the heartbeat wake
// and the catalog's read-only `listWaitingWork` tool read the exact same waits
// under the caller's RLS.

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { errorMessage, type ToolDef, type ToolResult } from "./boardTools.ts";
import { matchPendingCapabilities } from "./pendingCapability.ts";
import { parseManifest } from "./connectorManifest.ts";
import { parseRunVerdict } from "./runVerdict.ts";
import { correctionExhaustedSignals, type ExhaustedRunFact } from "./correctionEnvelope.ts";
import { parseProposedReadings } from "./readingsGate.ts";
import { HEARTBEAT_KIND_LABEL, type HeartbeatSignal } from "./heartbeatSnapshot.ts";
import { credentialAnomalySignals, type CredentialUseFact } from "./credentialAnomalies.ts";
import { calibrationCandidateSignals, type CalibrationCandidateFact } from "./verifierCalibration.ts";
import { constraintDraftSignals } from "./constraintDrafts.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const WAITING_WORK_TOOLS: ToolDef[] = [
  {
    name: "listWaitingWork",
    description:
      "Space 内で人の判断・確認・対応を待っている項目（承認待ち・質問待ち・レビュー待ち・止まった実行・失敗した自動化・ブレーカー保留など）を種類ごとの件数と一覧で返す。本人の権限で見える範囲だけ読む。",
    input_schema: {
      type: "object",
      properties: {
        spaceId: { type: "string", description: "Space の UUID" },
      },
      required: ["spaceId"],
      additionalProperties: false,
    },
  },
];

export const WAITING_WORK_TOOL_NAMES = new Set(WAITING_WORK_TOOLS.map((t) => t.name));

/**
 * Pure. Summarizes waiting signals by kind: count, human label, and oldest
 * `since` timestamp, alongside a capped flat item list.
 */
export function summarizeWaitingWork(
  signals: readonly HeartbeatSignal[],
  maxItems = 40,
): {
  total: number;
  byKind: { kind: string; label: string; count: number; oldestSince: string }[];
  items: { kind: string; label: string; id: string; since: string; title: string; place: string; expiresAt?: string | null }[];
} {
  const groups = new Map<string, { count: number; oldestSince: string }>();
  for (const s of signals) {
    const cur = groups.get(s.kind);
    if (!cur) {
      groups.set(s.kind, { count: 1, oldestSince: s.since });
    } else {
      cur.count += 1;
      if (s.since && (!cur.oldestSince || s.since < cur.oldestSince)) cur.oldestSince = s.since;
    }
  }
  const byKind = [...groups.entries()]
    .map(([kind, g]) => ({
      kind,
      label: HEARTBEAT_KIND_LABEL[kind as keyof typeof HEARTBEAT_KIND_LABEL] ?? kind,
      count: g.count,
      oldestSince: g.oldestSince,
    }))
    .sort((a, b) => a.oldestSince.localeCompare(b.oldestSince));
  const sorted = [...signals].sort((a, b) => a.since.localeCompare(b.since));
  return {
    total: signals.length,
    byKind,
    items: sorted.slice(0, maxItems).map((s) => ({
      kind: s.kind,
      label: HEARTBEAT_KIND_LABEL[s.kind] ?? s.kind,
      id: s.id,
      since: s.since,
      title: s.label,
      place: s.place,
      ...(s.expiresAt ? { expiresAt: s.expiresAt } : {}),
    })),
  };
}

/**
 * The waits, read as the caller (their RLS is the field of view: a wait they
 * cannot see is not theirs to be told about). Each source is read on its own;
 * one source failing empties only itself, never the inspection.
 */
export async function readHeartbeatSignals(userDb: SupabaseClient, spaceId: string): Promise<HeartbeatSignal[]> {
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

  // ── The mechanical log's health (P-22) ──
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
    [] as { id: string; title: string; updated_at: string; space_object: { activity_space_id: string }[] }[],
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
  const pendingRules = await guard(
    userDb.from("memories").select("id, topic_key, title, created_at, scope, activity_space_id")
      // An AI's own rule is that AI's: a signal read by other runs
      // never carries it.
      .eq("status", "active").eq("kind", "procedure").is("ai_definition_id", null).like("topic_key", "pending-capability:%")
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
  const constraintDraftRows = await guard(
    userDb.from("constraint_drafts").select("id, constraint_text, target_definition_id, target_portfolio_id, created_at, expires_at")
      .eq("activity_space_id", spaceId).eq("status", "awaiting_review")
      .order("created_at", { ascending: true }).limit(20),
    [] as { id: string; constraint_text: string | null; target_definition_id: string | null; target_portfolio_id: string | null; created_at: string; expires_at: string | null }[],
  );
  if (constraintDraftRows.length) {
    const nameOf = new Map<string, string>();
    const defIds = [...new Set(constraintDraftRows.map((d) => d.target_definition_id).filter((x): x is string => !!x))];
    const stratIds = [...new Set(constraintDraftRows.map((d) => d.target_portfolio_id).filter((x): x is string => !!x))];
    if (defIds.length) {
      const defs = await guard(userDb.from("definitions").select("id, name").in("id", defIds), [] as { id: string; name: string }[]);
      for (const d of defs) nameOf.set(d.id, d.name);
    }
    if (stratIds.length) {
      const strats = await guard(userDb.from("portfolios").select("id, name").in("id", stratIds), [] as { id: string; name: string }[]);
      for (const s of strats) nameOf.set(s.id, s.name);
    }
    signals.push(...constraintDraftSignals(constraintDraftRows.map((d) => ({
      id: d.id,
      text: d.constraint_text ?? "",
      targetName: (d.target_definition_id ? nameOf.get(d.target_definition_id) : d.target_portfolio_id ? nameOf.get(d.target_portfolio_id) : undefined) ?? "対象",
      createdAt: d.created_at,
      expiresAt: d.expires_at,
    }))));
  }

  // ── Circuit-breaker holds (B11) ──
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

export async function runWaitingWorkTool(
  db: SupabaseClient,
  name: string,
  input: Record<string, unknown>,
): Promise<ToolResult> {
  if (name !== "listWaitingWork") return { ok: false, error: `Unknown tool: ${name}` };
  try {
    const spaceId = String(input.spaceId ?? "");
    if (!UUID.test(spaceId)) return { ok: false, error: "spaceId は UUID で渡してください" };
    const signals = await readHeartbeatSignals(db, spaceId);
    const summary = summarizeWaitingWork(signals);
    return { ok: true, data: summary, meta: { rows: summary.total } };
  } catch (e) {
    return { ok: false, error: errorMessage(e) };
  }
}
