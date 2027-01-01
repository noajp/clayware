import type { AgentRunStatus } from '@/types/database';

// Why the Agent stopped without answering. A run that meets an error rests as
// 'paused' with its reason on the row — the same status a conversation
// waiting for its next message rests in, told apart only by that reason.
// The reason is the engine's own line (runErrorExplain.ts), written in
// Japanese; a known cause is read back here into words that follow the
// viewer's language. Pure.

export interface RunStop {
  /** Both are message keys; text with no translation shows as it is. */
  title: string;
  body: string;
}

const KNOWN: { line: string; stop: RunStop }[] = [
  {
    line: 'AI の利用残高がなくなったため、止まっています',
    stop: { title: 'The AI balance has run out', body: 'Add credit at the AI provider, then try again. Until then, the Agent cannot answer anyone.' },
  },
  {
    line: 'AI につなぐ鍵が使えないため、止まっています',
    stop: { title: 'The AI key does not work', body: 'The key to the AI provider is invalid or was revoked. Whoever runs this Clayware has to set a new one, then try again. Until then, the Agent cannot answer anyone.' },
  },
  {
    line: 'AI の提供元が混み合っているため、止まっています',
    stop: { title: 'The AI provider is busy', body: 'Wait a little, then try again.' },
  },
  {
    line: 'AI の利用が一時的に上限に達したため、止まっています',
    stop: { title: 'The AI reached its usage limit for now', body: 'Wait a little, then try again.' },
  },
  {
    line: '応答に時間がかかりすぎたため、一時停止しています',
    stop: { title: 'The response took too long', body: 'Resume from where it paused, or split the request into smaller parts.' },
  },
];

const UNKNOWN_LINE = 'エラーで一時停止しました';

/** Why the run stopped; null when it is at work, or resting as it should. */
export function runStopOf(run: { status: AgentRunStatus; error?: string | null } | null): RunStop | null {
  if (!run?.error || (run.status !== 'paused' && run.status !== 'failed')) return null;
  const error = run.error.trim();
  const known = KNOWN.find((k) => error.startsWith(k.line));
  if (known) return known.stop;
  const detail = error.startsWith(UNKNOWN_LINE) ? error.slice(UNKNOWN_LINE.length).replace(/^[:：]\s*/, '') : error;
  return { title: 'The Agent stopped before answering', body: detail };
}

/** Whether a run's error step is the stop itself, not a tool that failed. */
export function isStopStep(step: { type: string; title: string }): boolean {
  return step.type === 'error' && (step.title === UNKNOWN_LINE || KNOWN.some((k) => k.line === step.title));
}
