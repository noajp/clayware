import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const invalidateQueries = vi.fn();
vi.mock('@/lib/queryClient', () => ({ getQueryClient: () => ({ invalidateQueries }) }));

beforeEach(() => { vi.useFakeTimers(); vi.resetModules(); invalidateQueries.mockClear(); });
afterEach(() => { vi.useRealTimers(); });

it('waits a few seconds and runs at most once a minute when the connection comes back', async () => {
  const { resyncSoon } = await import('@/Function/sync/resync');
  resyncSoon();
  resyncSoon();
  expect(invalidateQueries).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(5_000);
  expect(invalidateQueries).toHaveBeenCalledTimes(1);
  // A second drop within the minute waits for the minute to pass.
  resyncSoon();
  await vi.advanceTimersByTimeAsync(30_000);
  expect(invalidateQueries).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(40_000);
  expect(invalidateQueries).toHaveBeenCalledTimes(2);
});

it('reads again once, shortly after agent work ends, however many runs end together', async () => {
  const { resyncAfterAgentWork } = await import('@/Function/sync/resync');
  resyncAfterAgentWork();
  resyncAfterAgentWork();
  resyncAfterAgentWork();
  await vi.advanceTimersByTimeAsync(1_500);
  expect(invalidateQueries).toHaveBeenCalledTimes(1);
});
