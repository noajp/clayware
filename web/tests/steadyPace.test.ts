import { describe, expect, it } from 'vitest';
import { nextShownLength } from '@/AIP/ai/steadyPace';

describe('nextShownLength', () => {
  it('shows nothing more once all of it is out', () => {
    expect(nextShownLength(40, 40, 50)).toBe(40);
    expect(nextShownLength(50, 40, 50)).toBe(40);
  });
  it('lets a little out at a reading pace when little is waiting', () => {
    expect(nextShownLength(0, 20, 50)).toBe(8);
  });
  it('lets a large piece out within about a second', () => {
    let shown = 0;
    let ms = 0;
    while (shown < 900 && ms < 5000) { shown = nextShownLength(shown, 900, 50); ms += 50; }
    expect(shown).toBe(900);
    expect(ms).toBeLessThanOrEqual(2500);
  });
  it('always moves forward while something waits', () => {
    expect(nextShownLength(10, 11, 1)).toBe(11);
  });
});
