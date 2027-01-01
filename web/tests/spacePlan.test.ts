import { describe, expect, it } from 'vitest';
import { planHasClay, planOf, PLAN_TERMS } from '@/Function/space/spacePlan';

describe('space plans', () => {
  it('reads an unknown value as free, the plan that allows least', () => {
    expect(planOf('team')).toBe('team');
    expect(planOf('enterprise')).toBe('enterprise');
    expect(planOf('gold')).toBe('free');
    expect(planOf(null)).toBe('free');
  });

  it('gives the Agent to team and enterprise only', () => {
    expect(planHasClay('free')).toBe(false);
    expect(planHasClay('team')).toBe(true);
    expect(planHasClay('enterprise')).toBe(true);
  });

  it('prices team per member and enterprise by contract', () => {
    expect(PLAN_TERMS.team.yenPerMember).toBe(500);
    expect(PLAN_TERMS.enterprise.yenPerMember).toBeNull();
  });
});
