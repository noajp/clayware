// A Space's plan, as the app reads it. The plan itself is kept on the Space
// row and moves only through the service; the Agent's gate is enforced there too
// (supabase/functions/_shared/plan.ts). What is here only says the same rules
// on screen, so a person learns the limit before they meet the refusal.

export type SpacePlan = 'free' | 'team' | 'enterprise';

export const SPACE_PLANS: readonly SpacePlan[] = ['free', 'team', 'enterprise'];

export interface PlanTerms {
  id: SpacePlan;
  /** Yen per member per month for the work itself; null for a contract price. */
  yenPerMember: number | null;
  clay: boolean;
}

export const PLAN_TERMS: Record<SpacePlan, PlanTerms> = {
  free: { id: 'free', yenPerMember: 0, clay: false },
  team: { id: 'team', yenPerMember: 500, clay: true },
  enterprise: { id: 'enterprise', yenPerMember: null, clay: true },
};

/** Pure. A stored value as a plan; anything unknown is read as free, the plan that allows least. */
export function planOf(value: unknown): SpacePlan {
  return SPACE_PLANS.includes(value as SpacePlan) ? (value as SpacePlan) : 'free';
}

/** Pure. Whether the Agent works in a Space on this plan. */
export function planHasClay(plan: SpacePlan): boolean {
  return PLAN_TERMS[plan].clay;
}
