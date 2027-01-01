// Why the Agent stopped: the engine writes one Japanese line on the run; the chat
// tells each known cause in the viewer's language. Every cause the engine can
// write must be one the chat knows, or its reader meets the raw line.
import { describe, expect, it } from 'vitest';
import { isStopStep, runStopOf } from '@/AIP/ai/runStop';
import { liveTurnFromSteps } from '@/AIP/ai/copilotSteps';
import { MESSAGES } from '@/Function/i18n/messages';
import { explainRunError, runErrorLine } from '../../supabase/functions/_shared/runErrorExplain';

const RAW = {
  balance: '400 {"type":"error","error":{"message":"Your credit balance is too low"}}',
  key: '401 {"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}',
  overloaded: '529 {"type":"error","error":{"type":"overloaded_error"}}',
  rate_limit: '429 {"type":"error","error":{"type":"rate_limit_error"}}',
  timeout: 'Request was aborted.',
};

describe('runStopOf', () => {
  it.each(Object.entries(RAW))('knows the engine’s line for %s, in every language', (cause, raw) => {
    expect(explainRunError(raw).cause).toBe(cause);
    const stop = runStopOf({ status: 'paused', error: runErrorLine(raw) })!;
    expect(stop.title).not.toBe('The Agent stopped before answering');
    for (const locale of Object.keys(MESSAGES).filter((l) => l !== 'en')) {
      const table = MESSAGES[locale as keyof typeof MESSAGES] as Record<string, string>;
      expect(table[stop.title], `${locale}: ${stop.title}`).toBeTruthy();
      expect(table[stop.body], `${locale}: ${stop.body}`).toBeTruthy();
    }
    expect(isStopStep({ type: 'error', title: explainRunError(raw).title })).toBe(true);
  });

  it('shows an error it does not know as it was written', () => {
    expect(runStopOf({ status: 'paused', error: runErrorLine('Unexpected socket hang up') }))
      .toEqual({ title: 'The Agent stopped before answering', body: 'Unexpected socket hang up' });
  });

  it('is null for a conversation waiting for its next message, and for one at work', () => {
    expect(runStopOf({ status: 'paused', error: null })).toBeNull();
    expect(runStopOf({ status: 'running', error: null })).toBeNull();
    expect(runStopOf({ status: 'cancelled', error: 'x' })).toBeNull();
    expect(runStopOf(null)).toBeNull();
  });
});

describe('a stopped turn’s steps', () => {
  it('keep the tools that ran and leave the stop itself out', () => {
    const turn = liveTurnFromSteps([
      { type: 'message', title: 'q', detail: 'q' },
      { type: 'action', title: 'listElements', detail: '{"rows":3}' },
      { type: 'error', title: explainRunError(RAW.key).title, detail: 'x' },
    ]);
    expect(turn.toolEvents.map((e) => e.name)).toEqual(['listElements']);
  });
});
