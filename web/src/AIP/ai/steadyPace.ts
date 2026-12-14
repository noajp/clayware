// The pace the answer is let out at (steadyText): pure, so it can be tested.

/** Characters let out per second at the least. */
const MIN_PER_SECOND = 160;
/** What is waiting is let out within about this long. */
const CATCH_UP_SECONDS = 0.5;
/** How often the shown text grows: often enough to read as a flow, seldom
 *  enough that the answer is not laid out again on every frame. */
export const STEP_MS = 50;

/** Pure. How much of `target` characters to show after `ms` more, from `shown`. */
export function nextShownLength(shown: number, target: number, ms: number): number {
  if (shown >= target) return target;
  const waiting = target - shown;
  const perSecond = Math.max(MIN_PER_SECOND, waiting / CATCH_UP_SECONDS);
  return Math.min(target, shown + Math.max(1, Math.round((perSecond * ms) / 1000)));
}
