import { describe, expect, it } from 'vitest';
import { clampSidebarWidth, SIDEBAR_MIN_WIDTH } from '@/Frame/sidebarWidth';

describe('clampSidebarWidth', () => {
  it('keeps a dragged width between the least and the most', () => {
    expect(clampSidebarWidth(100)).toBe(SIDEBAR_MIN_WIDTH);
    expect(clampSidebarWidth(280)).toBe(280);
    expect(clampSidebarWidth(900)).toBe(360);
  });
});
