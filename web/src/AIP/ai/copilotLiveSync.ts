// CUX-21: Live-sync scheduling helpers for the Agent's chat run follower.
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

/** While a conversation waits on the runs it delegated (`awaiting_runs`),
 *  the screen keeps watching it this often; a ping wakes it sooner. */
export const AWAITING_RUNS_POLL_MS = 10_000;
/** The longest a delegation wait may last (the engine's AWAIT_MAX_TIMEOUT_MIN). */
export const AWAITING_RUNS_WATCH_MAX_MS = 6 * 60 * 60_000;

/** Pure. What the screen does next for a conversation resting in
 *  `awaiting_runs`, from the run's status as it reads now: keep watching
 *  while it still waits (or the read failed), follow the turn when the
 *  tick has woken it, or read the kept conversation once it is at rest. */
export function awaitingRunsNext(status: string | null | undefined): 'keep' | 'follow' | 'reload' {
  if (!status || status === 'awaiting_runs') return 'keep';
  if (status === 'queued' || status === 'running') return 'follow';
  return 'reload';
}
