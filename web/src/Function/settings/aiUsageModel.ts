// Pure display and parsing model for Settings › Space › AI usage & logs (EVO-12).

export type LogVerbosity = 'standard' | 'detailed';
export type LogRetentionDays = 30 | 90 | 180 | 365;

export const LOG_VERBOSITY_OPTIONS: readonly LogVerbosity[] = ['standard', 'detailed'];
export const LOG_RETENTION_OPTIONS: readonly LogRetentionDays[] = [30, 90, 180, 365];

export interface SpaceAiUsageSettings {
  monthlyBudgetUsd: number;
  heartbeatBudgetUsd: number;
  logVerbosity: LogVerbosity;
  logRetentionDays: LogRetentionDays;
  logSummaryNotify: boolean;
}

export interface AiBudgetMeter {
  spentUsd: number;
  budgetUsd: number;
  spentLabel: string;
  budgetLabel: string;
  /** Percentage of monthly budget spent (0..100+ rounded to integer; 0 when budget is 0 and spent is 0, 100 when budget is 0 and spent > 0). */
  percent: number;
  /** Capped 0..100 bar width. */
  barPercent: number;
  warning: boolean;
  exceeded: boolean;
}

function asLogVerbosity(raw: unknown): LogVerbosity {
  return raw === 'detailed' ? 'detailed' : 'standard';
}

function asLogRetentionDays(raw: unknown): LogRetentionDays {
  const n = Number(raw);
  return n === 30 || n === 90 || n === 180 || n === 365 ? n : 90;
}

export function spaceAiUsageSettingsOf(row: Record<string, unknown> | null | undefined): SpaceAiUsageSettings {
  const budget = Number(row?.ai_monthly_budget_usd);
  const hb = Number(row?.heartbeat_monthly_budget_usd);
  return {
    monthlyBudgetUsd: Number.isFinite(budget) && budget >= 0 ? budget : 20,
    heartbeatBudgetUsd: Number.isFinite(hb) && hb >= 0 ? hb : 5,
    logVerbosity: asLogVerbosity(row?.log_verbosity),
    logRetentionDays: asLogRetentionDays(row?.log_retention_days),
    logSummaryNotify: typeof row?.log_summary_notify === 'boolean' ? row.log_summary_notify : true,
  };
}

/** Sums `cost_usd` from rows within the current UTC month. */
export function sumMonthSpend(rows: { cost_usd: number | string | null }[]): number {
  let total = 0;
  for (const r of rows) {
    const v = Number(r.cost_usd);
    if (Number.isFinite(v) && v > 0) total += v;
  }
  return Math.round(total * 10000) / 10000;
}

/** Parses a user-entered USD budget string; returns null if empty, NaN, negative, or non-finite. */
export function parseBudgetInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const n = Number(trimmed);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 100) / 100;
}

export function computeAiBudgetMeter(spentUsd: number, budgetUsd: number): AiBudgetMeter {
  const safeSpent = Number.isFinite(spentUsd) && spentUsd > 0 ? spentUsd : 0;
  const safeBudget = Number.isFinite(budgetUsd) && budgetUsd >= 0 ? budgetUsd : 0;
  const exceeded = safeBudget === 0 ? safeSpent > 0 : safeSpent >= safeBudget;
  const rawPct = safeBudget > 0 ? Math.round((safeSpent / safeBudget) * 100) : (safeSpent > 0 ? 100 : 0);
  const warning = !exceeded && safeBudget > 0 && safeSpent / safeBudget >= 0.8;
  return {
    spentUsd: safeSpent,
    budgetUsd: safeBudget,
    spentLabel: `$${safeSpent.toFixed(2)}`,
    budgetLabel: `$${safeBudget.toFixed(2)}`,
    percent: rawPct,
    barPercent: Math.min(100, Math.max(0, rawPct)),
    warning,
    exceeded,
  };
}
