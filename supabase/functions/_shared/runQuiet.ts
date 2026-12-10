// When a run last showed life, for telling a stuck run from a working one.
//
// A run's silence is measured from the later of its last step and the last
// change to its row. The row alone covers the moments a working run has not
// written a step yet: a conversation a message has just claimed is
// `running` again while its newest step is still the previous turn's, so
// measuring from the steps alone made the tick take it for a cut-off run
// and resume it — and the resume, finding no work, put the working turn
// back to rest under it.

/** Pure. The later of the last step and the row's last change, as epoch ms. */
export function lastSignOfLife(
  lastStepAt: string | null | undefined,
  rowUpdatedAt: string | null | undefined,
  fallback: string | null | undefined = null,
): number {
  const times = [lastStepAt, rowUpdatedAt, fallback]
    .map((t) => (t ? new Date(t).getTime() : NaN))
    .filter((n) => Number.isFinite(n));
  return times.length ? Math.max(...times) : 0;
}

/** Pure. True when the run has shown no life for at least `staleMs`. */
export function quietFor(
  nowMs: number,
  lastStepAt: string | null | undefined,
  rowUpdatedAt: string | null | undefined,
  staleMs: number,
  fallback: string | null | undefined = null,
): boolean {
  return nowMs - lastSignOfLife(lastStepAt, rowUpdatedAt, fallback) >= staleMs;
}
