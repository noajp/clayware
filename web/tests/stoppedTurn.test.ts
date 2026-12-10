import { describe, expect, it } from 'vitest';
import { withStoppedTurn } from '@/AIP/ai/copilotSteps';
import type { CopilotMessage } from '@/AIP/ai/useClaywareCopilot';

const question: CopilotMessage = { role: 'user', content: '1 から 40 までの約数を表にして', done: true };
const partial: CopilotMessage = {
  role: 'assistant', content: 'Python で', done: false, progress: 'コードを実行しています',
  toolEvents: [{ name: 'コードを実行: python3 divisors.py' }],
};

describe('withStoppedTurn', () => {
  it('keeps the stopped turn on screen when the record has not landed it yet', () => {
    const shown = withStoppedTurn([question], partial);
    expect(shown).toHaveLength(2);
    expect(shown[1]).toMatchObject({ role: 'assistant', content: 'Python で', done: true, stopped: true, progress: undefined });
    // The cut-off step keeps no result: a settled turn reads it as stopped, not failed.
    expect(shown[1].toolEvents).toEqual([{ name: 'コードを実行: python3 divisors.py' }]);
  });

  it('uses the record when it already holds the stopped turn', () => {
    const landed: CopilotMessage = { role: 'assistant', content: 'Python で', done: true, stopped: true };
    expect(withStoppedTurn([question, landed], partial)).toEqual([question, landed]);
  });

  it('adds nothing when there was no turn on screen', () => {
    expect(withStoppedTurn([question], null)).toEqual([question]);
    expect(withStoppedTurn([question], question)).toEqual([question]);
  });
});
