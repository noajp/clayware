// The monthly budget every Agent driver judges a run against, in one
// place: the Space's own budget when the run belongs to a Space, else
// its starter's personal one; and what the month has already spent,
// counted on every other run in the same scope. execute, converse and
// the chat driver each carried this computation; it lives here now so
// the three can never drift apart on what "the budget" means.

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  budgetMonthStart,
  loadMonthlyBudget,
  USER_MONTHLY_BUDGET_USD,
} from "../_shared/budget.ts";

export { budgetMonthStart, USER_MONTHLY_BUDGET_USD };

export interface RunBudget { budget: number; spentBefore: number }

/**
 * The budget standing over a run, and the month's spend before it
 * (agent_runs + sustainment_ai_usage + note_ai_usage via _shared/budget.ts).
 * The run's own cost so far is excluded — the caller adds its live usage.
 */
export async function loadRunBudget(
  admin: SupabaseClient,
  run: { id: string; activity_space_id: string | null },
  userId: string,
): Promise<RunBudget> {
  const { budget, spent } = await loadMonthlyBudget(admin, {
    spaceId: run.activity_space_id,
    userId,
    excludeRunId: run.id,
  });
  return { budget, spentBefore: spent };
}
