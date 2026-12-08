// CUX-21: Live-sync scheduling helpers for Clay's chat run follower.
// When Supabase Realtime is subscribed to `agent_runs` / `agent_run_steps` for
// the active run, polling relaxes to a 5s fallback safety net; step reads only
// need rows from the latest `message` step onward.

export const LIVE_FALLBACK_POLL_MS = 5000;
export const LIVE_ACTIVE_POLL_MS = 1200;

/** Pure (CUX-21). Chooses the next poll delay based on Realtime channel state. */
export function nextPollDelayMs(realtimeConnected: boolean): number {
  return realtimeConnected ? LIVE_FALLBACK_POLL_MS : LIVE_ACTIVE_POLL_MS;
}

/** Pure (CUX-21). Finds the `idx` of the latest `'message'` step so incremental
 *  step fetches only read the current turn instead of the entire run history. */
export function latestMessageStepIdx(
  steps: readonly { idx?: number; type: string }[],
): number {
  for (let i = steps.length - 1; i >= 0; i--) {
    if (steps[i].type === 'message' && typeof steps[i].idx === 'number') {
      return steps[i].idx!;
    }
  }
  return 0;
}
