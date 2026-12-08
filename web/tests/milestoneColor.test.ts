import { describe, expect, it } from 'vitest';
import { DEFAULT_MILESTONE_COLOR, MILESTONE_COLORS, milestoneColor } from '@/Function/shared/milestoneColor';

describe('milestone color', () => {
  it('is red unless another is picked', () => {
    expect(DEFAULT_MILESTONE_COLOR).toBe('red');
    expect(milestoneColor(null)).toBe('var(--status-danger)');
    expect(milestoneColor('no-such-color')).toBe('var(--status-danger)');
  });

  it('reads a picked color as its theme token', () => {
    expect(milestoneColor('key')).toBe('var(--accent-default)');
    expect(MILESTONE_COLORS.every((c) => c.color.startsWith('var(--'))).toBe(true);
  });
});
