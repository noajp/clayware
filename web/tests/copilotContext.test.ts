import { describe, expect, it } from 'vitest';
import { buildCopilotContext } from '@/AIP/ai/useClaywareCopilot';

describe('buildCopilotContext', () => {
  it('carries the Space and the day, and no screen', () => {
    expect(buildCopilotContext({ spaceId: 's1', today: '2026-11-07' }))
      .toEqual({ viewLabel: 'Clayware', spaceId: 's1', today: '2026-11-07' });
  });

  it('passes an absent Space through as absent', () => {
    expect(buildCopilotContext({ spaceId: null, today: '2026-11-07' }).spaceId).toBeUndefined();
  });
});
