import { describe, expect, it } from 'vitest';
import { clayWorkOf } from '@/AIP/ai/clayWork';
import { clayCellsFor } from '@/ui/icons/ClayMark';
import type { CopilotMessage } from '@/AIP/ai/useClaywareCopilot';

const turn = (o: Partial<CopilotMessage>): CopilotMessage => ({ role: 'assistant', content: '', ...o });

describe('clayWorkOf', () => {
  it('is at rest with nothing streaming or waiting', () => {
    expect(clayWorkOf([turn({})], false)).toEqual({ working: false, cells: 1 });
  });
  it('counts the latest turn’s calls still running while it streams', () => {
    const m = turn({ toolEvents: [{ name: 'a' }, { name: 'b' }, { name: 'c', result: { ok: true } }] });
    expect(clayWorkOf([m], true)).toEqual({ working: true, cells: 2 });
    expect(clayWorkOf([m], false).cells).toBe(1);
  });
  it('counts the runs it handed work to until they finish, streaming or not', () => {
    const m = turn({ waitingRuns: [{ runId: '1', status: 'running' }, { runId: '2' }, { runId: '3', status: 'succeeded' }] });
    expect(clayWorkOf([m], false)).toEqual({ working: true, cells: 2 });
  });
  it('reads only the latest assistant turn', () => {
    const old = turn({ waitingRuns: [{ runId: '1', status: 'running' }] });
    expect(clayWorkOf([old, turn({}), { role: 'user', content: 'hi' }], false).working).toBe(false);
  });
});

describe('clayCellsFor', () => {
  it('divides into 1, 2, 4 or 8', () => {
    expect([0, 1, 2, 3, 4, 5, 8, 12].map(clayCellsFor)).toEqual([1, 1, 2, 4, 4, 8, 8, 8]);
  });
});
