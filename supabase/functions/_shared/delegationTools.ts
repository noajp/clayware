// Clay handing work to Element runs — Claude's Agent tool on the Activity
// tree (D1, D6, D8). A subagent there is a run of Clayware's own engine on
// an Element: it works in its own context, leaves its record on the Element
// (steps, report comment, artifacts), and its report is read back with
// getRunReport. One level only: these tools are the chat driver's alone,
// never offered to an Element's run, a Portfolio conversation or an outside
// agent, so delegated runs do not delegate in turn.

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { PERMISSION_ZERO } from "./approvalPolicy.ts";
import { isHumanElementAction, resolveElementId, type ToolDef } from "./boardTools.ts";
import {
  deriveChildScope,
  deriveScopeFromDefinition,
  loadDerivationIntegrations,
  strategyIdForObject,
  type ChainScope,
} from "./chainScope.ts";
import { parseDefinition } from "./definition.ts";
import { OPEN_RUN_STATUSES } from "./runStatus.ts";

export { OPEN_RUN_STATUSES };

/** The most runs one call may start. */
export const MAX_RUNS_PER_CALL = 5;

/** Default / maximum run cost cap (USD) surfaced in delegation results. */
export const DEFAULT_DELEGATED_COST_CAP_USD = 5;
export const MAX_DELEGATED_COST_CAP_USD = 50;

/** Approval threshold: >= 4 runs in one call or > 3 runs in one user turn requires confirmation (D1). */
export const DELEGATION_APPROVAL_THRESHOLD = 4;

/** Models that accept mid-conversation `role: "system"` messages natively (D6). */
const MID_CONVERSATION_SYSTEM_MODELS = new Set([
  "claude-sonnet-5-5",
  "claude-opus-5-5",
  "claude-haiku-5-5",
]);

/** Pure. Whether a model accepts mid-conversation `role: "system"` messages without 400 (D6). */
export function supportsMidConversationSystem(model: string): boolean {
  return MID_CONVERSATION_SYSTEM_MODELS.has(model.trim());
}

/** Statuses that represent a settled or human-blocked child run (D4 / D6). */
export const CHILD_SETTLED_STATUSES = new Set([
  "completed",
  "awaiting_review",
  "failed",
  "cancelled",
  "awaiting_approval",
  "awaiting_input",
  "paused",
]);

/** Pure. True when a child run has reached a terminal or human-waiting milestone. */
export function childRunSettled(status: string): boolean {
  return CHILD_SETTLED_STATUSES.has(status);
}

/** Pure. Human-readable busy reason by open run status (D8). */
export function busyReasonForStatus(status: string): string {
  switch (status) {
    case "awaiting_input":
      return "回答待ちです。Inbox の質問に答えると再開します";
    case "awaiting_approval":
      return "Inbox で承認待ちです";
    case "awaiting_runs":
      return "子タスクの完了待ちです";
    case "paused":
      return "一時停止中です（再開できます）";
    default:
      return "実行中です。終わってから送ってください";
  }
}

export const START_RUNS_TOOL: ToolDef = {
  name: "startElementRuns",
  description:
    "Element の仕事を Clayware の AI 実行に任せる（サブエージェント）。任せた実行はそれぞれ自分の文脈で動き、経過・完了報告・成果物を Element に残す。" +
    "時間のかかる調査や作成、並べて進められる複数の仕事、Element として記録に残したい仕事に使い、この会話の中では待たずに次へ進む。結果は getRunReport で読む。" +
    `1 回に ${MAX_RUNS_PER_CALL} 件まで。instruction は任せる相手への補足（Element の説明に無い条件・締め切り・出力の形）。` +
    "mode: execute は仕事を最後まで行う（既定）、reply は Element への追伸・質問にコメントで返答する（完了済みや人の動詞の Element にも送れる）。" +
    "planMode: true にすると書き込みを実行せず計画の承認待ちに止める。workerId で担当 AI Worker、weight で使うモデルの重さ（light=速い・安い、standard、heavy=難しい仕事）を指定できる。" +
    "すでに実行中の Element は busy として返す（2 本目は始めない）。",
  input_schema: {
    type: "object",
    properties: {
      runs: {
        type: "array",
        maxItems: MAX_RUNS_PER_CALL,
        items: {
          type: "object",
          properties: {
            elementId: { type: "string", description: "任せる Element の id（UUID か ELE-NNN の表示 id）" },
            instruction: { type: "string", description: "任せる相手への補足や追伸（reply では必須）" },
            mode: { type: "string", enum: ["execute", "reply"], description: "execute（既定）か reply（追伸・質問）" },
            planMode: { type: "boolean", description: "true にすると書き込みを計画としてまとめ、人の承認後に適用する（任意）" },
            workerId: { type: "string", description: "担当する AI Worker の UUID（任意。未指定なら Element の担当または既定の AI）" },
            weight: { type: "string", enum: ["light", "standard", "heavy"], description: "使うモデルの重さ（任意。light=速い・安い、heavy=難しい仕事向け）" },
          },
          required: ["elementId"],
          additionalProperties: false,
        },
      },
    },
    required: ["runs"],
    additionalProperties: false,
  },
};

export const STOP_RUNS_TOOL: ToolDef = {
  name: "stopRuns",
  description:
    "この会話から委任した実行（startElementRuns で始めた run）を途中で止める（cancelled にする）。" +
    "対象はこの会話が親となっている開いた run のみ。すでに終わった run はそのまま報告する。",
  input_schema: {
    type: "object",
    properties: {
      runIds: {
        type: "array",
        items: { type: "string", description: "止める agent_runs の UUID" },
        description: "止める run の id 一覧（1〜20 件）",
      },
    },
    required: ["runIds"],
    additionalProperties: false,
  },
};

export interface StartRequest {
  elementId: string;
  instruction?: string;
  mode?: "execute" | "reply";
  planMode?: boolean;
  workerId?: string;
  weight?: "light" | "standard" | "heavy";
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Pure. The call's requests, or why the call cannot be made at all. */
export function parseStartRequests(input: Record<string, unknown>): { requests: StartRequest[] } | { error: string } {
  const runs = Array.isArray(input.runs) ? input.runs as Record<string, unknown>[] : [];
  if (runs.length === 0) return { error: "runs に任せる Element を 1 件以上渡してください" };
  if (runs.length > MAX_RUNS_PER_CALL) return { error: `1 回に任せられるのは ${MAX_RUNS_PER_CALL} 件までです` };
  const seen = new Set<string>();
  const requests: StartRequest[] = [];
  for (const r of runs) {
    const elementId = String(r?.elementId ?? "").trim();
    if (!elementId || seen.has(elementId)) continue;
    seen.add(elementId);
    const instruction = typeof r.instruction === "string" && r.instruction.trim() ? r.instruction.trim().slice(0, 4_000) : undefined;
    const mode = r.mode === "reply" ? "reply" : "execute";
    const planMode = r.planMode === true ? true : undefined;
    const rawWorker = typeof r.workerId === "string" ? r.workerId.trim() : "";
    if (rawWorker && !UUID_RE.test(rawWorker)) return { error: `workerId は UUID で渡してください（${elementId}）` };
    const workerId = rawWorker || undefined;
    const weight = r.weight === "light" || r.weight === "standard" || r.weight === "heavy" ? r.weight : undefined;
    if (mode === "reply" && !instruction) return { error: `reply では instruction（追伸・問いかけ）が必要です（${elementId}）` };
    requests.push({
      elementId,
      ...(instruction ? { instruction } : {}),
      mode,
      ...(planMode ? { planMode } : {}),
      ...(workerId ? { workerId } : {}),
      ...(weight ? { weight } : {}),
    });
  }
  if (requests.length === 0) return { error: "有効な elementId を 1 件以上渡してください" };
  return { requests };
}

/** Pure. Whether a startElementRuns call requires explicit user approval in chat (bypasses PERMISSION_ZERO; D1). */
export function startRunsNeedsApproval(args: {
  requestCount: number;
  approvalMode: "auto" | "ask" | "free";
  priorStartedThisTurn?: number;
}): boolean {
  if (args.approvalMode === "ask") return true;
  if (args.requestCount >= DELEGATION_APPROVAL_THRESHOLD) return true;
  if ((args.priorStartedThisTurn ?? 0) + args.requestCount > DELEGATION_APPROVAL_THRESHOLD - 1) return true;
  return false;
}

export interface StartedRun {
  elementId: string;
  displayId: string | null;
  title: string;
  runId: string;
  mode: "execute" | "reply";
  planMode?: boolean;
  workerId?: string | null;
  costCapUsd: number;
  scopeNote: string;
  downstreamCount?: number;
  portfolioDelegation?: "manual" | "auto" | null;
  queuedPendingRetry?: boolean;
  hint?: string;
}

export interface BusyRun {
  elementId: string;
  title: string;
  runId: string;
  status: string;
  reason: string;
}

export interface StartOutcome {
  started: StartedRun[];
  busy: BusyRun[];
  refused: { elementId: string; reason: string }[];
}

export interface DelegationDeps {
  /** The person's own client: RLS decides what they may start. */
  db: SupabaseClient;
  userId: string;
  /** Service-role client when available (used to stamp chain_scope & read Space workers). */
  admin?: SupabaseClient | null;
  /** Parent chat run id, stamped onto chain_scope.parentRunId / rootRunId (D1 / D6). */
  parentRunId?: string | null;
  /** Actor name for reply comments (default "Clay"). */
  actorName?: string;
  /** Hands a queued run to the engine (POST run-agent). Returns HTTP status or boolean. */
  startEngine(runId: string): Promise<boolean | { ok: boolean; status?: number }>;
}

/** Pure. Normalizes startEngine return value into { ok, retryable }. */
export function normalizeStartResult(res: boolean | { ok: boolean; status?: number }): { ok: boolean; status: number } {
  if (typeof res === "boolean") return { ok: res, status: res ? 200 : 503 };
  return { ok: !!res.ok, status: res.status ?? (res.ok ? 200 : 503) };
}

/** Pure. Builds the human-readable scope note returned to Clay (D1). */
export function scopeNoteFor(scope: ChainScope | null): string {
  if (!scope) return "本人の権限で実行（連鎖スコープなし）";
  const n = scope.integrations.length;
  return n > 0
    ? `連携 ${n} 件まで（定義で宣言された連携のみ・生の HTTP は使えない）`
    : "連携なし（Clayware 内の操作と Web のみ・外部連携は使えない）";
}

/**
 * Starts the requested runs, one at a time, using the caller's RLS reach.
 * Never throws: every request lands in started, busy, or refused.
 * On transient 5xx / network start failures, keeps the row `queued` so the
 * automations tick picks it up instead of cancelling the delegation (D1).
 */
export async function startElementRuns(deps: DelegationDeps, requests: StartRequest[]): Promise<StartOutcome> {
  const out: StartOutcome = { started: [], busy: [], refused: [] };
  const nowMs = Date.now();

  for (const req of requests) {
    try {
      const id = await resolveElementId(deps.db, req.elementId);
      if (!id) {
        out.refused.push({ elementId: req.elementId, reason: "Element が見つかりません（見えないか、存在しません）" });
        continue;
      }
      const { data: el } = await deps.db
        .from("elements")
        .select("id, title, display_id, status, action, object_id, activity_space_id, definition_id, claimed_by, claim_expires_at")
        .eq("id", id)
        .maybeSingle();
      const element = el as {
        id: string;
        title: string;
        display_id: string | null;
        status: string | null;
        action?: string | null;
        object_id?: string | null;
        activity_space_id?: string | null;
        definition_id?: string | null;
        claimed_by?: string | null;
        claim_expires_at?: string | null;
      } | null;
      if (!element) {
        out.refused.push({ elementId: req.elementId, reason: "Element が見つかりません" });
        continue;
      }

      const mode = req.mode ?? "execute";

      // D1 / D8: execute checks terminal status, human verb, live lease, and claude-code assignee;
      // reply allows done/cancelled and human-verb Elements.
      if (mode === "execute") {
        if (element.status === "done" || element.status === "cancelled") {
          out.refused.push({ elementId: req.elementId, reason: `「${element.title}」は ${element.status} です。やり直すなら Element の状態を戻してから任せる` });
          continue;
        }
        if (isHumanElementAction(element.action)) {
          out.refused.push({ elementId: req.elementId, reason: `「${element.title}」は人の判断の動詞（${element.action}）なので AI 実行に任せられません` });
          continue;
        }
        if (element.claimed_by && element.claim_expires_at && Date.parse(element.claim_expires_at) > nowMs) {
          out.refused.push({ elementId: req.elementId, reason: `「${element.title}」は別の作業者（${element.claimed_by}）が lease 中です` });
          continue;
        }
        // Check if assigned exclusively to a claude-code external runner
        const { data: assignees } = await deps.db
          .from("element_assignees")
          .select("role, workers(type, ai_config)")
          .eq("element_id", id)
          .then((r) => r, () => ({ data: null }));
        const hasClaudeCode = ((assignees ?? []) as { role?: string | null; workers?: { type?: string | null; ai_config?: { runner?: unknown } | null } | null }[])
          .some((a) => a.role !== "reviewer" && a.workers?.type === "ai_agent" && a.workers?.ai_config?.runner === "claude-code");
        if (hasClaudeCode && !req.workerId) {
          out.refused.push({ elementId: req.elementId, reason: `「${element.title}」の担当 AI Worker は外部ランナー（claude-code）のため、Clayware エンジンからは開始できません` });
          continue;
        }
      }

      // Check open run (awaiting_input & awaiting_runs included via shared OPEN_RUN_STATUSES)
      const { data: open } = await deps.db
        .from("agent_runs")
        .select("id, status")
        .eq("element_id", id)
        .in("status", [...OPEN_RUN_STATUSES])
        .order("created_at", { ascending: false })
        .limit(1);
      const openRun = ((open ?? []) as { id: string; status: string }[])[0];
      if (openRun) {
        out.busy.push({
          elementId: id,
          title: element.title,
          runId: openRun.id,
          status: openRun.status,
          reason: busyReasonForStatus(openRun.status),
        });
        continue;
      }

      // Validate workerId when explicitly supplied (D1)
      let workerId: string | null = null;
      if (req.workerId) {
        const { data: wRow } = await deps.db
          .from("workers")
          .select("id, type, ai_config")
          .eq("id", req.workerId)
          .maybeSingle();
        const w = wRow as { id: string; type?: string | null; ai_config?: { runner?: unknown } | null } | null;
        if (!w || w.type !== "ai_agent") {
          out.refused.push({ elementId: req.elementId, reason: "指定された workerId は AI Worker ではありません（または見えません）" });
          continue;
        }
        if (w.ai_config?.runner === "claude-code") {
          out.refused.push({ elementId: req.elementId, reason: "指定された AI Worker は外部ランナー（claude-code）のため使えません" });
          continue;
        }
        workerId = w.id;
      }

      if (req.weight) {
        await deps.db.from("elements").update({ ai_weight: req.weight }).eq("id", id);
      }

      // D8: for reply mode, post the instruction as a comment and link reply_to
      let replyToCommentId: string | null = null;
      if (mode === "reply" && req.instruction) {
        const { data: comment } = await deps.db
          .from("element_comments")
          .insert({
            element_id: id,
            content: req.instruction,
            author_id: deps.userId,
            author_kind: "ai_agent",
            author_name: deps.actorName ?? "Clay",
          })
          .select("id")
          .maybeSingle()
          .then((r) => r, () => ({ data: null }));
        replyToCommentId = (comment as { id?: string } | null)?.id ?? null;
      }

      // Compute cost cap, scope, and downstream/delegation metadata (D1 / D9)
      let costCapUsd = DEFAULT_DELEGATED_COST_CAP_USD;
      let defConnectors: string[] = [];
      if (element.definition_id) {
        const { data: defRow } = await deps.db
          .from("definitions")
          .select("body, enabled")
          .eq("id", element.definition_id)
          .maybeSingle()
          .then((r) => r, () => ({ data: null }));
        const d = defRow as { body?: string | null; enabled?: boolean } | null;
        if (d?.enabled !== false && d?.body) {
          const parsed = parseDefinition(d.body);
          defConnectors = parsed.connectors;
          if (typeof parsed.stop.budgetUsd === "number" && Number.isFinite(parsed.stop.budgetUsd)) {
            costCapUsd = Math.min(Math.max(parsed.stop.budgetUsd, DEFAULT_DELEGATED_COST_CAP_USD), MAX_DELEGATED_COST_CAP_USD);
          }
        }
      }

      let scope: ChainScope | null = null;
      let strategyId: string | null = null;
      if (deps.admin && deps.parentRunId) {
        const spaceId = element.activity_space_id ?? null;
        strategyId = element.object_id ? await strategyIdForObject(deps.admin, element.object_id).catch(() => null) : null;
        // D1 review #5: under PERMISSION_ZERO, only allow connectors explicitly named in the definition;
        // if none are declared, fence integrations to empty.
        let derived: { actions: string[]; integrations: string[] } = { actions: [], integrations: [] };
        if (spaceId && (defConnectors.length > 0 || !PERMISSION_ZERO)) {
          const ints = await loadDerivationIntegrations(deps.admin, spaceId).catch(() => []);
          derived = deriveScopeFromDefinition({ connectors: defConnectors, integrations: ints, strategyId });
        }
        scope = deriveChildScope({
          parent: null,
          parentRunId: deps.parentRunId,
          derived,
          strategyId,
        });
      }

      // Insert the queued run (via admin when stamping chain_scope so DB guard allows it; RLS visibility was already checked above)
      const insertClient = deps.admin && scope ? deps.admin : deps.db;
      const insertPayload: Record<string, unknown> = {
        element_id: id,
        triggered_from: "clay",
        triggered_by: deps.userId,
        status: "queued",
        mode,
        prompt: req.instruction ?? null,
        ...(element.activity_space_id ? { activity_space_id: element.activity_space_id } : {}),
        ...(req.planMode ? { plan_mode: true } : {}),
        ...(workerId ? { worker_id: workerId } : {}),
        ...(replyToCommentId ? { reply_to: replyToCommentId } : {}),
        ...(scope ? { chain_scope: scope } : {}),
      };
      const { data: row, error } = await insertClient.from("agent_runs").insert(insertPayload).select("id").single();
      if (error || !row) {
        if ((error as { code?: string } | null)?.code === "23505") {
          out.busy.push({ elementId: id, title: element.title, runId: "", status: "queued", reason: busyReasonForStatus("queued") });
        } else {
          out.refused.push({ elementId: req.elementId, reason: `実行を作れませんでした: ${error?.message ?? "不明な理由"}` });
        }
        continue;
      }
      const runId = (row as { id: string }).id;

      // D1 review #3: retry once; on 5xx / transient failure keep queued for tick pickup rather than cancelling!
      const attempt1 = normalizeStartResult(await deps.startEngine(runId).catch(() => ({ ok: false, status: 503 })));
      const attempt2 = attempt1.ok
        ? attempt1
        : normalizeStartResult(await deps.startEngine(runId).catch(() => ({ ok: false, status: 503 })));
      let queuedPendingRetry = false;
      if (!attempt2.ok) {
        if (attempt2.status >= 500 || attempt2.status === 0 || attempt2.status === 429) {
          queuedPendingRetry = true;
          await insertClient
            .from("agent_runs")
            .update({ error: `続きを開始できませんでした（HTTP ${attempt2.status}・tick で自動再試行待ち）` })
            .eq("id", runId)
            .eq("status", "queued")
            .then(() => {}, () => {});
        } else {
          await insertClient
            .from("agent_runs")
            .update({ status: "cancelled", finished_at: new Date().toISOString(), error: `エンジンに渡せませんでした（HTTP ${attempt2.status}）` })
            .eq("id", runId)
            .eq("status", "queued");
          out.refused.push({ elementId: req.elementId, reason: "エンジンが実行を受け取れませんでした。少し待ってからもう一度任せる" });
          continue;
        }
      }

      // Downstream count + Portfolio delegation hint (D1 / D9)
      let downstreamCount = 0;
      let portfolioDelegation: "manual" | "auto" | null = null;
      if (mode === "execute") {
        const { count } = await deps.db
          .from("element_edges")
          .select("to_element", { count: "exact", head: true })
          .eq("from_element", id)
          .eq("edge_type", "depends_on")
          .then((r) => r, () => ({ count: 0 }));
        downstreamCount = count ?? 0;
        if (downstreamCount > 0 && strategyId) {
          const { data: strat } = await deps.db
            .from("strategies")
            .select("delegation")
            .eq("id", strategyId)
            .maybeSingle()
            .then((r) => r, () => ({ data: null }));
          const del = (strat as { delegation?: string } | null)?.delegation;
          if (del === "manual" || del === "auto") portfolioDelegation = del;
        }
      }

      const hints: string[] = [];
      if (element.action === "delegate") {
        hints.push("この Element は delegate 動詞です。必要なら Sub-element に分けて任せることもできます。");
      }
      if (downstreamCount > 0 && portfolioDelegation === "manual") {
        hints.push(`後続 Element が ${downstreamCount} 件ありますが、この Portfolio は manual のため自動では始まりません（設定 › Automation または updateInitiative の delegation: 'auto' で切り替えられます）。`);
      }

      out.started.push({
        elementId: id,
        displayId: element.display_id,
        title: element.title,
        runId,
        mode,
        ...(req.planMode ? { planMode: true } : {}),
        ...(workerId ? { workerId } : {}),
        costCapUsd,
        scopeNote: scopeNoteFor(scope),
        ...(downstreamCount > 0 ? { downstreamCount } : {}),
        ...(portfolioDelegation ? { portfolioDelegation } : {}),
        ...(queuedPendingRetry ? { queuedPendingRetry: true } : {}),
        ...(hints.length ? { hint: hints.join(" ") } : {}),
      });
    } catch (e) {
      out.refused.push({ elementId: req.elementId, reason: e instanceof Error ? e.message : String(e) });
    }
  }
  return out;
}

/**
 * Cancels open runs started by this chat conversation (`stopRuns` tool).
 * Restricts strictly to runs whose `chain_scope->>'parentRunId'` matches `parentRunId`
 * (or `triggered_from = 'clay'` when unscoped) and updates via the caller's client so DB guards apply.
 */
export async function stopDelegatedRuns(
  db: SupabaseClient,
  parentRunId: string | null,
  rawRunIds: unknown,
): Promise<{ stopped: string[]; alreadyEnded: string[]; refused: { runId: string; reason: string }[] }> {
  const ids = (Array.isArray(rawRunIds) ? rawRunIds : [])
    .map((x) => (typeof x === "string" ? x.trim() : ""))
    .filter((x) => UUID_RE.test(x))
    .slice(0, 20);
  const stopped: string[] = [];
  const alreadyEnded: string[] = [];
  const refused: { runId: string; reason: string }[] = [];
  if (!ids.length) return { stopped, alreadyEnded, refused: [{ runId: "", reason: "有効な runId（UUID）を 1 件以上渡してください" }] };

  const { data: rows } = await db
    .from("agent_runs")
    .select("id, status, triggered_from, chain_scope")
    .in("id", ids);
  const byId = new Map(
    ((rows ?? []) as { id: string; status: string; triggered_from: string | null; chain_scope: { parentRunId?: string } | null }[])
      .map((r) => [r.id, r]),
  );

  const openSet = new Set<string>(OPEN_RUN_STATUSES);
  const nowIso = new Date().toISOString();
  for (const id of ids) {
    const r = byId.get(id);
    if (!r) {
      refused.push({ runId: id, reason: "run が見つからないか見る権限がありません" });
      continue;
    }
    const ownedByChat = parentRunId
      ? r.chain_scope?.parentRunId === parentRunId || (!r.chain_scope && r.triggered_from === "clay")
      : r.triggered_from === "clay";
    if (!ownedByChat) {
      refused.push({ runId: id, reason: "この会話から委任した run ではないため止められません" });
      continue;
    }
    if (!openSet.has(r.status)) {
      alreadyEnded.push(id);
      continue;
    }
    const { error } = await db
      .from("agent_runs")
      .update({ status: "cancelled", finished_at: nowIso, error: "会話から停止されました（stopRuns）" })
      .eq("id", id)
      .in("status", [...OPEN_RUN_STATUSES]);
    if (error) refused.push({ runId: id, reason: error.message });
    else stopped.push(id);
  }
  return { stopped, alreadyEnded, refused };
}

// ── D6: Unawaited background completion notices (fixed vocabulary only) ────

export interface DelegatedRunNotice {
  runId: string;
  displayId: string | null;
  status: string;
  verdictResult?: "pass" | "fail" | "unchecked" | null;
}

const VALID_STATUS_TOKEN = /^[a-z_]+$/;
const VALID_DISPLAY_ID = /^[A-Za-z0-9_-]{1,32}$/;

/** Pure. Selects settled child runs that have not yet been reported to the conversation (D6). */
export function settledUnreportedRuns(
  runs: readonly DelegatedRunNotice[],
  deliveredRunIds: readonly string[],
): DelegatedRunNotice[] {
  const seen = new Set(deliveredRunIds);
  return runs.filter((r) => !seen.has(r.runId) && childRunSettled(r.status));
}

/**
 * Pure. Renders a fixed-vocabulary notification for settled delegated runs (D6).
 * SECURITY: NEVER includes Element titles, summaries, or free-form text so
 * untrusted content cannot enter the `role: "system"` operator channel.
 */
export function formatDelegationNotice(runs: readonly DelegatedRunNotice[]): string | null {
  if (!runs.length) return null;
  const parts = runs.slice(0, 20).map((r) => {
    const label = r.displayId && VALID_DISPLAY_ID.test(r.displayId) ? r.displayId : r.runId.slice(0, 8);
    const status = VALID_STATUS_TOKEN.test(r.status) ? r.status : "unknown";
    const verdict = r.verdictResult === "pass" || r.verdictResult === "fail"
      ? ` (verdict ${r.verdictResult})`
      : "";
    return `${label} ${status}${verdict}`;
  });
  const suffix = runs.length > 20 ? ` 他 ${runs.length - 20} 件` : "";
  return `委任した実行の状態: ${parts.join(", ")}${suffix}。詳細は getRunReport。`;
}

/** Pure. The tool result the model reads: what started, what was
 *  already running, what could not start — and how to read back. */
export function startOutcomeText(o: StartOutcome): string {
  return JSON.stringify({
    ...o,
    next: o.started.length
      ? "任せた実行は裏で進む。結果や進み具合は getRunReport（runId）で読む。止めるなら stopRuns。人には、何を任せたかと、Element の画面で経過が見えることを伝える。"
      : undefined,
  });
}
