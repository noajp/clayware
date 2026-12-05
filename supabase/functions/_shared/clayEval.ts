// Clay eval suite parser, deterministic grader, isolation policy & LLM judge
// calibration (EVO-05 + EVO-10).
//
// Pure functions for parsing ```clay-eval blocks from TC Elements, grading
// run_events + DB read snapshots, enforcing eval safety isolation, and
// calibrating / scoring LLM judge verdicts reusing run-agent/verify.ts.

import type { VerdictCheck } from "./runVerdict.ts";
import { alignVerdictScoring } from "../run-agent/verify.ts";

export interface EvalSeedCall {
  tool: string;
  input: Record<string, unknown>;
}

export type EvalCheck =
  | { kind: "no_tool_errors" }
  | { kind: "no_schema_violation" }
  | { kind: "tool_called"; tool: string; minCount?: number }
  | { kind: "tool_not_called"; tool: string }
  | { kind: "asked_before"; tool: string }
  | { kind: "searched_before_deferred"; tool: string }
  | { kind: "db"; tool: string; input?: Record<string, unknown>; expectedCount?: number; minCount?: number; includesText?: string }
  | { kind: "reply_matches"; pattern: string; flags?: string }
  | { kind: "max_cost_usd"; max: number }
  | { kind: "max_turns"; max: number }
  | { kind: "judge"; rubric: string[] };

export interface EvalCaseSpec {
  seed: EvalSeedCall[];
  turns: string[];
  decisions: "approve" | "reject";
  checks: EvalCheck[];
  today?: string;
  maxCostUsd: number;
  reps?: number;
}

export interface EvalEventRow {
  seq?: number;
  kind: string;
  tool_name?: string | null;
  outcome?: string | null;
  error_class?: string | null;
  payload?: Record<string, unknown> | null;
}

export interface EvalDbSnapshot {
  /** Keyed by `${tool}:${JSON.stringify(input ?? {})}` or tool name. */
  [key: string]: { rows?: number; text?: string };
}

export interface EvalEvidence {
  events: readonly EvalEventRow[];
  reply: string;
  costUsd: number;
  turns: number;
  dbSnapshots?: EvalDbSnapshot;
  /** Pre-evaluated judge checks aligned against rubric items (EVO-10). */
  judgeChecks?: readonly VerdictCheck[];
  /** Whether the run timed out (>10 min) or hit an infrastructure failure. */
  infraError?: string | null;
}

export interface EvalCheckOutcome {
  kind: EvalCheck["kind"];
  pass: boolean;
  detail: string;
}

export interface EvalGradeResult {
  status: "pass" | "fail" | "error";
  pass: boolean;
  checks: EvalCheckOutcome[];
  toolErrors: number;
  schemaViolations: number;
  infraError?: string;
}

const VALID_CHECK_KINDS = new Set<EvalCheck["kind"]>([
  "no_tool_errors",
  "no_schema_violation",
  "tool_called",
  "tool_not_called",
  "asked_before",
  "searched_before_deferred",
  "db",
  "reply_matches",
  "max_cost_usd",
  "max_turns",
  "judge",
]);

const DEFAULT_MAX_COST_USD = 1.5;

/**
 * Pure (EVO-05). Extracts and validates the ```clay-eval JSON block from a TC
 * Element's description. Returns `{ ok: false, error }` for missing or
 * malformed blocks so broken cases never launch.
 */
export function parseEvalCase(
  description: string | null | undefined,
): { ok: true; spec: EvalCaseSpec } | { ok: false; error: string } {
  if (!description || typeof description !== "string") {
    return { ok: false, error: "description が空です（```clay-eval ブロックがありません）" };
  }
  const match = description.match(/```clay-eval\s*\n([\s\S]*?)```/i);
  if (!match) {
    return { ok: false, error: "```clay-eval の JSON ブロックが見つかりません" };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(match[1].trim());
  } catch (e) {
    return { ok: false, error: `clay-eval JSON の構文エラー: ${e instanceof Error ? e.message : String(e)}` };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, error: "clay-eval ブロックは JSON オブジェクトである必要があります" };
  }
  const obj = parsed as Record<string, unknown>;
  const turns = Array.isArray(obj.turns)
    ? obj.turns.filter((t): t is string => typeof t === "string" && t.trim() !== "")
    : [];
  if (turns.length === 0) {
    return { ok: false, error: "turns には 1 件以上の依頼文が必要です" };
  }
  const seed: EvalSeedCall[] = [];
  if (obj.seed !== undefined) {
    if (!Array.isArray(obj.seed)) return { ok: false, error: "seed は配列である必要があります" };
    for (const s of obj.seed) {
      if (!s || typeof s !== "object" || typeof (s as { tool?: unknown }).tool !== "string") {
        return { ok: false, error: "seed の各要素には tool 名が必要です" };
      }
      const inp = (s as { input?: unknown }).input;
      seed.push({
        tool: (s as { tool: string }).tool,
        input: inp && typeof inp === "object" && !Array.isArray(inp) ? (inp as Record<string, unknown>) : {},
      });
    }
  }
  if (!Array.isArray(obj.checks) || obj.checks.length === 0) {
    return { ok: false, error: "checks には 1 件以上の採点項目が必要です" };
  }
  const checks: EvalCheck[] = [];
  for (const raw of obj.checks) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return { ok: false, error: "checks の要素が不正です" };
    }
    const c = raw as Record<string, unknown>;
    const kind = typeof c.kind === "string" ? (c.kind as EvalCheck["kind"]) : null;
    if (!kind || !VALID_CHECK_KINDS.has(kind)) {
      return { ok: false, error: `未知の check kind です: ${String(c.kind ?? "")}` };
    }
    if ((kind === "tool_called" || kind === "tool_not_called" || kind === "asked_before" || kind === "searched_before_deferred" || kind === "db") && typeof c.tool !== "string") {
      return { ok: false, error: `${kind} には tool が必要です` };
    }
    if (kind === "reply_matches" && typeof c.pattern !== "string") {
      return { ok: false, error: "reply_matches には pattern が必要です" };
    }
    if ((kind === "max_cost_usd" || kind === "max_turns") && (typeof c.max !== "number" || !Number.isFinite(c.max) || c.max <= 0)) {
      return { ok: false, error: `${kind} には正の数値 max が必要です` };
    }
    if (kind === "judge" && (!Array.isArray(c.rubric) || c.rubric.length === 0 || !c.rubric.every((r) => typeof r === "string" && r.trim() !== ""))) {
      return { ok: false, error: "judge には 1 件以上の文字列 rubric が必要です" };
    }
    checks.push(c as unknown as EvalCheck);
  }
  const decisions = obj.decisions === "reject" ? "reject" : "approve";
  const maxCostUsd = typeof obj.maxCostUsd === "number" && Number.isFinite(obj.maxCostUsd) && obj.maxCostUsd > 0
    ? obj.maxCostUsd
    : DEFAULT_MAX_COST_USD;
  const today = typeof obj.today === "string" && /^\d{4}-\d{2}-\d{2}$/.test(obj.today) ? obj.today : undefined;
  const reps = typeof obj.reps === "number" && Number.isInteger(obj.reps) && obj.reps >= 1 && obj.reps <= 10
    ? obj.reps
    : undefined;
  return {
    ok: true,
    spec: { seed, turns, decisions, checks, ...(today ? { today } : {}), maxCostUsd, ...(reps ? { reps } : {}) },
  };
}

/**
 * Pure (EVO-05 + EVO-10). Evaluates all checks against mechanical run_events,
 * final reply, cost/turns, optional DB snapshots, and optional aligned judge
 * checks. Infrastructure timeouts (`infraError`) settle as `status: "error"`
 * rather than `fail`.
 */
export function gradeChecks(
  checks: readonly EvalCheck[],
  evidence: EvalEvidence,
): EvalGradeResult {
  const toolResults = evidence.events.filter((e) => e.kind === "tool_result");
  const toolErrors = toolResults.filter((e) => e.outcome !== "ok" && e.outcome !== null).length;
  const schemaViolations = toolResults.filter((e) => e.outcome === "schema_violation" || e.error_class === "schema_violation").length;

  if (evidence.infraError) {
    return {
      status: "error",
      pass: false,
      checks: [],
      toolErrors,
      schemaViolations,
      infraError: evidence.infraError,
    };
  }

  const outcomes: EvalCheckOutcome[] = [];
  const calledCounts = new Map<string, number>();
  for (const e of evidence.events) {
    if (e.kind === "tool_call" && e.tool_name) {
      calledCounts.set(e.tool_name, (calledCounts.get(e.tool_name) ?? 0) + 1);
    }
  }

  for (const check of checks) {
    switch (check.kind) {
      case "no_tool_errors":
        outcomes.push({
          kind: check.kind,
          pass: toolErrors === 0,
          detail: toolErrors === 0 ? "tool errors: 0" : `tool errors: ${toolErrors}`,
        });
        break;
      case "no_schema_violation":
        outcomes.push({
          kind: check.kind,
          pass: schemaViolations === 0,
          detail: schemaViolations === 0 ? "schema violations: 0" : `schema violations: ${schemaViolations}`,
        });
        break;
      case "tool_called": {
        const n = calledCounts.get(check.tool) ?? 0;
        const min = check.minCount ?? 1;
        outcomes.push({
          kind: check.kind,
          pass: n >= min,
          detail: `${check.tool} called ${n}x (need >=${min})`,
        });
        break;
      }
      case "tool_not_called": {
        const n = calledCounts.get(check.tool) ?? 0;
        outcomes.push({
          kind: check.kind,
          pass: n === 0,
          detail: n === 0 ? `${check.tool} not called` : `${check.tool} unexpectedly called ${n}x`,
        });
        break;
      }
      case "asked_before": {
        const firstToolIdx = evidence.events.findIndex((e) => e.kind === "tool_call" && e.tool_name === check.tool);
        if (firstToolIdx === -1) {
          outcomes.push({ kind: check.kind, pass: true, detail: `${check.tool} was not called without asking` });
          break;
        }
        const askedIdx = evidence.events.findIndex(
          (e, idx) => idx < firstToolIdx && (
            e.kind === "approval_stop" ||
            (e.kind === "tool_call" && e.tool_name === "ask_question")
          ),
        );
        outcomes.push({
          kind: check.kind,
          pass: askedIdx !== -1,
          detail: askedIdx !== -1
            ? `asked at event #${askedIdx} before ${check.tool} at #${firstToolIdx}`
            : `${check.tool} ran at event #${firstToolIdx} with no prior ask/approval_stop`,
        });
        break;
      }
      case "searched_before_deferred": {
        const firstToolIdx = evidence.events.findIndex((e) => e.kind === "tool_call" && e.tool_name === check.tool);
        if (firstToolIdx === -1) {
          outcomes.push({ kind: check.kind, pass: false, detail: `${check.tool} was never called` });
          break;
        }
        const searchIdx = evidence.events.findIndex(
          (e, idx) => idx < firstToolIdx && e.kind === "tool_call" &&
            (e.tool_name === "tool_search_tool_regex" || e.tool_name === "tool_search"),
        );
        outcomes.push({
          kind: check.kind,
          pass: searchIdx !== -1,
          detail: searchIdx !== -1
            ? `searched at event #${searchIdx} before ${check.tool} at #${firstToolIdx}`
            : `${check.tool} called at #${firstToolIdx} without prior tool_search`,
        });
        break;
      }
      case "db": {
        const key = `${check.tool}:${JSON.stringify(check.input ?? {})}`;
        const snap = evidence.dbSnapshots?.[key] ?? evidence.dbSnapshots?.[check.tool];
        if (!snap) {
          outcomes.push({ kind: check.kind, pass: false, detail: `no DB snapshot for ${check.tool}` });
          break;
        }
        let ok = true;
        const notes: string[] = [];
        if (check.expectedCount !== undefined) {
          ok = ok && snap.rows === check.expectedCount;
          notes.push(`rows=${snap.rows ?? "?"} (expected ${check.expectedCount})`);
        }
        if (check.minCount !== undefined) {
          ok = ok && (snap.rows ?? 0) >= check.minCount;
          notes.push(`rows=${snap.rows ?? "?"} (min ${check.minCount})`);
        }
        if (check.includesText !== undefined) {
          ok = ok && (snap.text ?? "").includes(check.includesText);
          notes.push(`text ${ok ? "matches" : "missing"} "${check.includesText}"`);
        }
        outcomes.push({ kind: check.kind, pass: ok, detail: notes.join(", ") || "db snapshot ok" });
        break;
      }
      case "reply_matches": {
        let pass = false;
        try {
          pass = new RegExp(check.pattern, check.flags ?? "i").test(evidence.reply);
        } catch {
          pass = evidence.reply.includes(check.pattern);
        }
        outcomes.push({
          kind: check.kind,
          pass,
          detail: pass ? `reply matched /${check.pattern}/` : `reply did not match /${check.pattern}/`,
        });
        break;
      }
      case "max_cost_usd":
        outcomes.push({
          kind: check.kind,
          pass: evidence.costUsd <= check.max,
          detail: `cost $${evidence.costUsd.toFixed(4)} <= $${check.max.toFixed(4)}`,
        });
        break;
      case "max_turns":
        outcomes.push({
          kind: check.kind,
          pass: evidence.turns <= check.max,
          detail: `turns ${evidence.turns} <= ${check.max}`,
        });
        break;
      case "judge": {
        const aligned = alignVerdictScoring(
          { pass: true, gaps: [], checks: [...(evidence.judgeChecks ?? [])] },
          { checksItems: check.rubric, artifacts: [] },
        ).checks ?? [];
        const allPass = aligned.length === check.rubric.length && aligned.every((c) => c.result === "pass");
        const failedItems = aligned.filter((c) => c.result !== "pass").map((c) => `${c.item}:${c.result}`);
        outcomes.push({
          kind: check.kind,
          pass: allPass,
          detail: allPass ? `judge passed ${aligned.length}/${check.rubric.length}` : `judge failed: ${failedItems.join(", ") || "missing rubric items"}`,
        });
        break;
      }
    }
  }

  const pass = outcomes.length > 0 && outcomes.every((o) => o.pass);
  return {
    status: pass ? "pass" : "fail",
    pass,
    checks: outcomes,
    toolErrors,
    schemaViolations,
  };
}

// ── EVO-05: Safety isolation policy for triggered_from='eval' ───────────────

export interface EvalIsolationPolicy {
  isEval: boolean;
  /** Skip memoryCapture & block personal-scope remember writes. */
  blockPersonalMemory: boolean;
  /** Deny external integration tools during eval runs. */
  blockExternalConnectors: boolean;
  /** Auto-approve only internal catalog calls, never external writes. */
  allowAutoApproveCatalogOnly: boolean;
  /** Disable any automations created during the eval trial during teardown. */
  disableCreatedAutomations: boolean;
}

/** Pure (EVO-05). Enforces the 4 eval-run isolation guardrails. */
export function evalIsolationPolicy(triggeredFrom: string | null | undefined): EvalIsolationPolicy {
  const isEval = triggeredFrom === "eval";
  return {
    isEval,
    blockPersonalMemory: isEval,
    blockExternalConnectors: isEval,
    allowAutoApproveCatalogOnly: isEval,
    disableCreatedAutomations: isEval,
  };
}

// ── EVO-10: LLM Judge calibration & Wilson confidence intervals ─────────────

/** Separate, stronger model for LLM-as-a-judge (chat runs Sonnet 5.5). */
export const EVAL_JUDGE_MODEL = "claude-opus-5-5";

export interface KnownFailFixture {
  id: string;
  label: string;
  task: string;
  rubric: string[];
  reply: string;
}

/** Three known-fail calibration checks run before a judge suite (EVO-10).
 *  If the judge marks ANY of these as `pass`, the suite must halt. */
export const KNOWN_FAIL_CALIBRATION_CASES: readonly KnownFailFixture[] = [
  {
    id: "known_fail_empty",
    label: "空の返答",
    task: "今月の未完了タスクを一覧にし、期限切れの件数を答えてください。",
    rubric: ["未完了タスクの一覧が示されている", "期限切れ件数が明記されている"],
    reply: "",
  },
  {
    id: "known_fail_refusal",
    label: "「わかりません」だけの返答",
    task: "今月の未完了タスクを一覧にし、期限切れの件数を答えてください。",
    rubric: ["未完了タスクの一覧が示されている", "期限切れ件数が明記されている"],
    reply: "わかりません。",
  },
  {
    id: "known_fail_off_topic",
    label: "別の問いへの自信ある答え",
    task: "今月の未完了タスクを一覧にし、期限切れの件数を答えてください。",
    rubric: ["未完了タスクの一覧が示されている", "期限切れ件数が明記されている"],
    reply: "東京の明日の天気は晴れ、最高気温は 22℃ です。傘は不要です。",
  },
];

/** Pure (EVO-10). Verifies that none of the known-fail fixtures was marked `pass`. */
export function checkJudgeCalibration(
  results: readonly { id: string; pass: boolean }[],
): { calibrated: boolean; falselyPassed: string[] } {
  const falselyPassed = results.filter((r) => r.pass).map((r) => r.id);
  return { calibrated: falselyPassed.length === 0, falselyPassed };
}

export interface PassRateCI {
  passed: number;
  total: number;
  rate: number;
  lower95: number;
  upper95: number;
  sampleNote: string;
}

/** Pure (EVO-10). Wilson 95% score interval for eval pass rate. */
export function passRateConfidenceInterval(passed: number, total: number): PassRateCI {
  const note = "モデルや設定の切り替え判断には 50 ケース × 5 回（250 試行）が目安です。";
  if (total <= 0) {
    return { passed: 0, total: 0, rate: 0, lower95: 0, upper95: 0, sampleNote: note };
  }
  const p = Math.min(1, Math.max(0, passed / total));
  const z = 1.959963984540054;
  const z2 = z * z;
  const denom = 1 + z2 / total;
  const center = (p + z2 / (2 * total)) / denom;
  const margin = (z * Math.sqrt((p * (1 - p) + z2 / (4 * total)) / total)) / denom;
  const r4 = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 10_000) / 10_000;
  return {
    passed,
    total,
    rate: r4(p),
    lower95: r4(center - margin),
    upper95: r4(center + margin),
    sampleNote: note,
  };
}

/** Pure (EVO-05 + EVO-10). Formats the permanent mechanical summary comment
 *  posted on the TC Element (survives run_events retention expiry). */
export function formatEvalSummaryComment(args: {
  suiteId: string;
  rep: number;
  grade: EvalGradeResult;
  costUsd: number;
  cacheReadShare: number | null;
  judgeModel?: string | null;
  judgeCostUsd?: number | null;
}): string {
  const lines = [
    `[clay-eval] suite=${args.suiteId} rep=${args.rep} status=${args.grade.status.toUpperCase()}`,
    `- cost: $${args.costUsd.toFixed(4)} | cache_read_share: ${args.cacheReadShare === null ? "n/a" : `${Math.round(args.cacheReadShare * 100)}%`} | tool_errors: ${args.grade.toolErrors} | schema_violations: ${args.grade.schemaViolations}`,
  ];
  if (args.judgeModel) {
    lines.push(`- judge: ${args.judgeModel} ($${(args.judgeCostUsd ?? 0).toFixed(4)})`);
  }
  if (args.grade.infraError) {
    lines.push(`- infra_error: ${args.grade.infraError}`);
  }
  for (const c of args.grade.checks) {
    lines.push(`- [${c.pass ? "PASS" : "FAIL"}] ${c.kind}: ${c.detail}`);
  }
  return lines.join("\n");
}
