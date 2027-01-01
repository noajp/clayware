import type { CopilotMessage } from './useClaywareCopilot';

// How much the Agent is doing at once, for its mark (ui/icons/ClayMark): the calls
// of the latest turn still waiting on their result while it streams, and the
// runs it handed Elements to that have not finished. The mark divides into
// that many.

const FINISHED = new Set(['succeeded', 'success', 'completed', 'done', 'failed', 'error', 'cancelled', 'canceled', 'stopped']);

/** Pure. Whether the Agent is at work, and on how many things at once (at least 1). */
export function clayWorkOf(messages: readonly CopilotMessage[], streaming: boolean): { working: boolean; cells: number } {
  let last: CopilotMessage | undefined;
  for (let i = messages.length - 1; i >= 0; i--) if (messages[i].role === 'assistant') { last = messages[i]; break; }
  const calls = streaming ? (last?.toolEvents ?? []).filter((e) => !e.result).length : 0;
  const runs = (last?.waitingRuns ?? []).filter((r) => !FINISHED.has((r.status ?? '').toLowerCase())).length;
  return { working: streaming || runs > 0, cells: Math.max(1, calls, runs) };
}
