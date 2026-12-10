import { describe, expect, it } from 'vitest';
import { awaitingRunsNext } from '@/AIP/ai/copilotLiveSync';

describe('awaitingRunsNext', () => {
  it('keeps watching while the conversation still waits on its delegated runs', () => {
    expect(awaitingRunsNext('awaiting_runs')).toBe('keep');
  });

  it('keeps watching when the read failed', () => {
    expect(awaitingRunsNext(null)).toBe('keep');
    expect(awaitingRunsNext(undefined)).toBe('keep');
  });

  it('follows the turn the tick woke', () => {
    expect(awaitingRunsNext('running')).toBe('follow');
    expect(awaitingRunsNext('queued')).toBe('follow');
  });

  it('reads the kept conversation when the woken turn already rested', () => {
    for (const s of ['awaiting_input', 'awaiting_approval', 'paused', 'failed', 'cancelled', 'completed']) {
      expect(awaitingRunsNext(s)).toBe('reload');
    }
  });
});
