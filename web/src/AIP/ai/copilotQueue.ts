import type { CopilotApproval, CopilotMessage } from './useClaywareCopilot';

export interface QueuedCopilotMessage {
  text: string;
  createdAt: number;
}

/** Maximum number of follow-up messages a user can queue while streaming (CUX-04 Stage 1). */
export const MAX_QUEUED_MESSAGES = 5;

/** Pure (CUX-04). Appends a trimmed message to the client queue (capped at MAX_QUEUED_MESSAGES). */
export function enqueueMessage(
  queue: readonly QueuedCopilotMessage[],
  text: string,
  createdAt = Date.now(),
): QueuedCopilotMessage[] {
  const trimmed = text.trim();
  if (!trimmed) return [...queue];
  if (queue.length >= MAX_QUEUED_MESSAGES) return [...queue];
  return [...queue, { text: trimmed, createdAt }];
}

/** Pure (CUX-04). Pops the oldest queued message. */
export function dequeueMessage(
  queue: readonly QueuedCopilotMessage[],
): { next: QueuedCopilotMessage | null; rest: QueuedCopilotMessage[] } {
  if (queue.length === 0) return { next: null, rest: [] };
  return { next: queue[0], rest: queue.slice(1) };
}

/** Pure (CUX-04). Removes a queued message by index. */
export function removeQueuedAt(
  queue: readonly QueuedCopilotMessage[],
  index: number,
): QueuedCopilotMessage[] {
  if (index < 0 || index >= queue.length) return [...queue];
  return [...queue.slice(0, index), ...queue.slice(index + 1)];
}

/**
 * Pure (CUX-09). Prepares a forked copy of kept messages through `upToIndex`:
 * - Strips run-bound live cards (questions, connections, credentials, waitingRuns, startRequests)
 * - Strips approval `runId`/`actionId` and marks any `pending` approval as `expired`
 *   so the forked conversation never mutates the original run.
 */
export function forkKeptMessages(
  messages: readonly CopilotMessage[],
  upToIndex: number,
): CopilotMessage[] {
  if (upToIndex < 0) return [];
  const end = Math.min(messages.length, upToIndex + 1);
  return messages.slice(0, end).map((m) => {
    const approvals = m.approvals?.length
      ? m.approvals.map((a) => {
          const next = { ...a };
          delete next.runId;
          delete next.actionId;
          return {
            ...next,
            status: next.status === 'pending' || next.status === 'executing' ? ('expired' as const) : next.status,
          };
        })
      : undefined;
    return {
      role: m.role,
      content: m.content,
      ...(m.toolEvents?.length ? { toolEvents: m.toolEvents } : {}),
      ...(approvals?.length ? { approvals } : {}),
      ...(m.attachments?.length ? { attachments: m.attachments.map(({ name, mediaType, fileId }) => ({ name, mediaType, ...(fileId ? { fileId } : {}) })) } : {}),
      ...(m.refs?.length ? { refs: m.refs } : {}),
      ...(m.sources?.length ? { sources: m.sources } : {}),
      ...(m.chartColors && Object.keys(m.chartColors).length ? { chartColors: m.chartColors } : {}),
      ...(m.stopped ? { stopped: true } : {}),
      // Who said it is part of the record, like the words: a fork
      // keeps each answer's AI, as they stood then. The run id in it
      // is history, not a live card — nothing acts through it.
      ...(m.role === 'assistant' && m.ai ? { ai: m.ai } : {}),
      ...(m.role === 'assistant' ? { done: true } : {}),
    };
  });
}

export type ComposerSubmitRoute =
  | { action: 'noop' }
  | { action: 'decline_approval'; approval: CopilotApproval; note: string }
  | { action: 'queue'; text: string }
  | { action: 'send'; text: string };

/**
 * Pure (G13). Finds the latest pending approval card in the conversation, if any.
 */
export function findPendingApproval(messages: readonly CopilotMessage[]): CopilotApproval | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const approvals = messages[i]?.approvals;
    if (!approvals?.length) continue;
    for (let j = approvals.length - 1; j >= 0; j--) {
      if (approvals[j].status === 'pending') return approvals[j];
    }
  }
  return null;
}

/**
 * Pure (G13). Routes a composer submission based on current run state:
 * - While stopping: noop.
 * - While streaming: queue 1 message (replaces existing queued message).
 * - While an approval card is pending: decline with `note = text` (never auto-approve).
 * - Otherwise: send normally.
 */
export function routeComposerSubmit(args: {
  streaming: boolean;
  stopping: boolean;
  pendingApproval: CopilotApproval | null;
  text: string;
  hasAttachments?: boolean;
}): ComposerSubmitRoute {
  const trimmed = args.text.trim();
  if (args.stopping) return { action: 'noop' };
  if (!trimmed && !args.hasAttachments) return { action: 'noop' };
  if (args.streaming) {
    if (!trimmed) return { action: 'noop' };
    return { action: 'queue', text: trimmed };
  }
  if (args.pendingApproval && trimmed) {
    return { action: 'decline_approval', approval: args.pendingApproval, note: trimmed };
  }
  return { action: 'send', text: trimmed };
}

/**
 * Pure (G13). A queued message drains automatically ONLY when the run rests
 * cleanly in `awaiting_input` — never on `paused` (budget/error), `awaiting_approval`,
 * `failed`, or `cancelled`.
 */
export function shouldDrainQueuedMessage(restStatus: string | null | undefined): boolean {
  return restStatus === 'awaiting_input';
}

const QUEUED_KEY_PREFIX = 'clayware.copilot.queued.';

export function readQueuedList(sessionId: string | null | undefined): QueuedCopilotMessage[] {
  if (!sessionId || typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(`${QUEUED_KEY_PREFIX}${sessionId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      return parsed
        .filter((x): x is { text: string; createdAt?: number } =>
          !!x && typeof x === 'object' && typeof (x as { text?: unknown }).text === 'string' && !!(x as { text: string }).text.trim())
        .slice(0, MAX_QUEUED_MESSAGES)
        .map((x) => ({ text: x.text.trim(), createdAt: typeof x.createdAt === 'number' ? x.createdAt : Date.now() }));
    }
    if (parsed && typeof parsed === 'object' && typeof (parsed as { text?: unknown }).text === 'string') {
      const text = (parsed as { text: string }).text.trim();
      if (text) {
        const createdAt = typeof (parsed as { createdAt?: unknown }).createdAt === 'number'
          ? (parsed as { createdAt: number }).createdAt
          : Date.now();
        return [{ text, createdAt }];
      }
    }
  } catch { /* ignore storage errors */ }
  return [];
}

export function writeQueuedList(sessionId: string | null | undefined, list: readonly QueuedCopilotMessage[]): void {
  if (!sessionId || typeof window === 'undefined') return;
  try {
    const key = `${QUEUED_KEY_PREFIX}${sessionId}`;
    const clean = list
      .filter((x) => x.text.trim())
      .slice(0, MAX_QUEUED_MESSAGES)
      .map((x) => ({ text: x.text.trim(), createdAt: x.createdAt }));
    if (clean.length > 0) {
      window.localStorage.setItem(key, JSON.stringify(clean));
    } else {
      window.localStorage.removeItem(key);
    }
  } catch { /* ignore storage errors */ }
}
