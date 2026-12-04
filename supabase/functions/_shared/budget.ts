// Shared monthly AI budget calculation (UND-12): one place for
// run-agent, note-ai, and every structured AI Edge Function so all
// surfaces count against the same Space (or personal) monthly cap.

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";

/** Default monthly AI budget (USD) when a Space has no custom cap or no Space applies. */
export const USER_MONTHLY_BUDGET_USD = 20;

/** First UTC midnight of `now`'s month. */
export function budgetMonthStart(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

export interface MonthlyBudgetScope {
  spaceId: string | null;
  userId: string;
  /** Optional run id to exclude (run-agent adds the live run's own spend). */
  excludeRunId?: string | null;
  now?: Date;
}

export interface MonthlyBudgetSnapshot {
  budget: number;
  spent: number;
  remaining: number;
}

/**
 * Pure helper summing numeric/string `cost_usd` rows safely.
 */
export function sumCostRows(rows: readonly { cost_usd?: number | string | null }[] | null | undefined): number {
  if (!rows?.length) return 0;
  let total = 0;
  for (const r of rows) {
    const n = Number(r.cost_usd || 0);
    if (Number.isFinite(n) && n > 0) total += n;
  }
  return total;
}

/**
 * Total AI spend this UTC month for a Space (agent_runs + sustainment_ai_usage + note_ai_usage)
 * or for a user outside any Space (agent_runs + note_ai_usage).
 */
export async function spentThisMonth(
  admin: SupabaseClient,
  scope: MonthlyBudgetScope,
): Promise<number> {
  const since = budgetMonthStart(scope.now).toISOString();
  let runs = admin.from("agent_runs").select("cost_usd").gte("created_at", since);
  if (scope.excludeRunId) runs = runs.neq("id", scope.excludeRunId);
  let notes = admin.from("note_ai_usage").select("cost_usd").gte("created_at", since);
  let readings: PromiseLike<{ data: { cost_usd: number | string | null }[] | null }> = Promise.resolve({ data: [] });

  if (scope.spaceId) {
    runs = runs.eq("activity_space_id", scope.spaceId);
    notes = notes.eq("activity_space_id", scope.spaceId);
    readings = admin
      .from("sustainment_ai_usage")
      .select("cost_usd")
      .eq("activity_space_id", scope.spaceId)
      .gte("created_at", since);
  } else {
    runs = runs.is("activity_space_id", null).eq("triggered_by", scope.userId);
    notes = notes.is("activity_space_id", null).eq("user_id", scope.userId);
  }

  const [{ data: runRows }, { data: noteRows }, { data: readingRows }] = await Promise.all([
    runs,
    notes,
    readings,
  ]);
  return sumCostRows(runRows as { cost_usd?: number | string | null }[] | null)
    + sumCostRows(noteRows as { cost_usd?: number | string | null }[] | null)
    + sumCostRows(readingRows as { cost_usd?: number | string | null }[] | null);
}

/**
 * Loads the Space (or personal) monthly budget alongside this month's total spend.
 */
export async function loadMonthlyBudget(
  admin: SupabaseClient,
  scope: MonthlyBudgetScope,
): Promise<MonthlyBudgetSnapshot> {
  let budget = USER_MONTHLY_BUDGET_USD;
  if (scope.spaceId) {
    const { data: space } = await admin
      .from("activity_spaces")
      .select("ai_monthly_budget_usd")
      .eq("id", scope.spaceId)
      .maybeSingle();
    const raw = (space as { ai_monthly_budget_usd?: number | string | null } | null)?.ai_monthly_budget_usd;
    if (raw != null && Number.isFinite(Number(raw))) budget = Number(raw);
  }
  const spent = await spentThisMonth(admin, scope);
  return { budget, spent, remaining: Math.max(0, budget - spent) };
}
