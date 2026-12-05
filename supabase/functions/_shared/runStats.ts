// Pure aggregation for getRunStats (EVO-08):
// Computes tool error rates, schema violation rates, latency median/p95,
// cost, prompt-cache read share, eval pass rate, and active failure_modes
// from Space-scoped run_events + agent_runs rows.

export type RunStatsGroupBy = "tool" | "mode" | "error_class" | "day" | "model" | "case";

export const RUN_STATS_GROUP_BY: readonly RunStatsGroupBy[] = [
  "tool", "mode", "error_class", "day", "model", "case",
];

export interface RunStatsEventRow {
  run_id: string;
  at: string;
  kind: string;
  tool_name: string | null;
  outcome: string | null;
  error_class: string | null;
  duration_ms: number | null;
  payload?: Record<string, unknown> | null;
}

export interface RunStatsRunRow {
  id: string;
  mode: string | null;
  status: string | null;
  cost_usd: number | null;
  created_at: string | null;
}

export interface RunStatsFailureModeRow {
  surface: string;
  class: string;
  subject_key: string;
  state: string;
  occurrence_count: number;
  last_seen_at: string;
}

export interface RunStatsGroupSummary {
  key: string;
  calls: number;
  errors: number;
  errorRate: number;
  schemaViolations: number;
  schemaViolationRate: number;
  medianDurationMs: number | null;
  p95DurationMs: number | null;
  costUsd: number;
  cacheReadShare: number | null;
}

export interface RunStatsSummary {
  groupBy: RunStatsGroupBy;
  scopeNote: string;
  truncated: boolean;
  totals: {
    runs: number;
    toolCalls: number;
    toolErrors: number;
    toolErrorRate: number;
    schemaViolations: number;
    schemaViolationRate: number;
    costUsd: number;
    cacheReadShare: number | null;
    evalTotal: number;
    evalPassed: number;
    evalPassRate: number | null;
  };
  errorClasses: Record<string, number>;
  groups: RunStatsGroupSummary[];
  failureModes: RunStatsFailureModeRow[];
}

function round(n: number, decimals = 4): number {
  const factor = 10 ** decimals;
  return Math.round(n * factor) / factor;
}

/** Pure. Nearest-rank percentile on a sorted ascending array of numbers. */
export function percentile(sorted: readonly number[], p: number): number | null {
  if (!sorted.length) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

function num(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

interface Bucket {
  calls: number;
  errors: number;
  schemaViolations: number;
  durations: number[];
  costUsd: number;
  inputTokens: number;
  cacheReadTokens: number;
}

function emptyBucket(): Bucket {
  return {
    calls: 0, errors: 0, schemaViolations: 0, durations: [],
    costUsd: 0, inputTokens: 0, cacheReadTokens: 0,
  };
}

/**
 * Pure. Aggregates Space-scoped run_events, agent_runs, and failure_modes into
 * the structured report returned by `getRunStats` (EVO-08).
 */
export function aggregateRunStats(
  events: readonly RunStatsEventRow[],
  runs: readonly RunStatsRunRow[],
  failureModes: readonly RunStatsFailureModeRow[] = [],
  opts: { groupBy?: RunStatsGroupBy; truncated?: boolean } = {},
): RunStatsSummary {
  const groupBy: RunStatsGroupBy = opts.groupBy && RUN_STATS_GROUP_BY.includes(opts.groupBy)
    ? opts.groupBy
    : "tool";

  const runById = new Map<string, RunStatsRunRow>();
  for (const r of runs) runById.set(r.id, r);

  // Map run_id -> case_id from run_started / measurement_opened / measurement_closed payloads.
  const caseByRun = new Map<string, string>();
  for (const e of events) {
    const cid = e.payload && typeof e.payload.case_id === "string" ? e.payload.case_id : null;
    if (cid && !caseByRun.has(e.run_id)) caseByRun.set(e.run_id, cid);
  }

  const buckets = new Map<string, Bucket>();
  const bucketOf = (key: string): Bucket => {
    let b = buckets.get(key);
    if (!b) { b = emptyBucket(); buckets.set(key, b); }
    return b;
  };

  let totalToolCalls = 0;
  let totalToolErrors = 0;
  let totalSchemaViolations = 0;
  let totalInputTokens = 0;
  let totalCacheReadTokens = 0;
  let evalTotal = 0;
  let evalPassed = 0;
  const errorClasses: Record<string, number> = {};

  const groupKeyOf = (e: RunStatsEventRow): string => {
    switch (groupBy) {
      case "tool":
        return e.tool_name ?? "(no tool)";
      case "mode":
        return runById.get(e.run_id)?.mode ?? "unknown";
      case "error_class":
        return e.error_class ?? (e.outcome === "ok" ? "ok" : "unknown");
      case "day":
        return (e.at || "").slice(0, 10) || "unknown";
      case "model": {
        const m = e.payload && typeof e.payload.model === "string" ? e.payload.model : null;
        return m ?? "unknown";
      }
      case "case":
        return caseByRun.get(e.run_id) ?? "(none)";
    }
  };

  for (const e of events) {
    if (e.kind === "tool_result") {
      totalToolCalls += 1;
      const isErr = e.outcome !== "ok" && e.outcome !== null;
      const isSchema = e.outcome === "schema_violation" || e.error_class === "schema_violation";
      if (isErr) {
        totalToolErrors += 1;
        const cls = e.error_class ?? (isSchema ? "schema_violation" : "tool_error");
        errorClasses[cls] = (errorClasses[cls] ?? 0) + 1;
      }
      if (isSchema) totalSchemaViolations += 1;

      const b = bucketOf(groupKeyOf(e));
      b.calls += 1;
      if (isErr) b.errors += 1;
      if (isSchema) b.schemaViolations += 1;
      if (typeof e.duration_ms === "number" && Number.isFinite(e.duration_ms) && e.duration_ms >= 0) {
        b.durations.push(e.duration_ms);
      }
    } else if (e.kind === "failure") {
      const cls = e.error_class ?? "unknown";
      errorClasses[cls] = (errorClasses[cls] ?? 0) + 1;
      if (groupBy === "error_class") {
        const b = bucketOf(cls);
        b.errors += 1;
      }
    } else if (e.kind === "usage") {
      const p = e.payload ?? {};
      const input = num(p.input_tokens) + num(p.cache_read_input_tokens) + num(p.cache_creation_input_tokens);
      const cacheRead = num(p.cache_read_input_tokens);
      const cost = num(p.cost_usd);
      totalInputTokens += input;
      totalCacheReadTokens += cacheRead;
      if (groupBy === "model" || groupBy === "day" || groupBy === "mode" || groupBy === "case") {
        const b = bucketOf(groupKeyOf(e));
        b.inputTokens += input;
        b.cacheReadTokens += cacheRead;
        b.costUsd += cost;
      }
    } else if (e.kind === "measurement_closed") {
      const p = e.payload ?? {};
      if (typeof p.pass === "boolean") {
        evalTotal += 1;
        if (p.pass) evalPassed += 1;
      }
    }
  }

  const totalCost = runs.reduce((sum, r) => sum + (typeof r.cost_usd === "number" ? r.cost_usd : 0), 0);

  // Attribute run-level costs when grouping by mode or day and usage events didn't already carry cost.
  if (groupBy === "mode" || groupBy === "day") {
    for (const r of runs) {
      const key = groupBy === "mode" ? (r.mode ?? "unknown") : ((r.created_at ?? "").slice(0, 10) || "unknown");
      const b = bucketOf(key);
      if (b.costUsd === 0 && typeof r.cost_usd === "number" && r.cost_usd > 0) {
        b.costUsd += r.cost_usd;
      }
    }
  }

  const groups: RunStatsGroupSummary[] = [...buckets.entries()]
    .map(([key, b]) => {
      const sorted = [...b.durations].sort((x, y) => x - y);
      return {
        key,
        calls: b.calls,
        errors: b.errors,
        errorRate: b.calls > 0 ? round(b.errors / b.calls) : 0,
        schemaViolations: b.schemaViolations,
        schemaViolationRate: b.calls > 0 ? round(b.schemaViolations / b.calls) : 0,
        medianDurationMs: percentile(sorted, 50),
        p95DurationMs: percentile(sorted, 95),
        costUsd: round(b.costUsd, 6),
        cacheReadShare: b.inputTokens > 0 ? round(b.cacheReadTokens / b.inputTokens) : null,
      };
    })
    .sort((a, b) => (b.calls !== a.calls ? b.calls - a.calls : b.errors - a.errors));

  return {
    groupBy,
    scopeNote: "Space に紐づく実行（run_events がある実行）のみ集計対象です。Space のない個人チャットは含みません。",
    truncated: !!opts.truncated,
    totals: {
      runs: runs.length,
      toolCalls: totalToolCalls,
      toolErrors: totalToolErrors,
      toolErrorRate: totalToolCalls > 0 ? round(totalToolErrors / totalToolCalls) : 0,
      schemaViolations: totalSchemaViolations,
      schemaViolationRate: totalToolCalls > 0 ? round(totalSchemaViolations / totalToolCalls) : 0,
      costUsd: round(totalCost, 6),
      cacheReadShare: totalInputTokens > 0 ? round(totalCacheReadTokens / totalInputTokens) : null,
      evalTotal,
      evalPassed,
      evalPassRate: evalTotal > 0 ? round(evalPassed / evalTotal) : null,
    },
    errorClasses,
    groups,
    failureModes: [...failureModes],
  };
}
