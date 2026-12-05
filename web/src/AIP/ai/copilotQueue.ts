import type { CopilotApproval, CopilotMessage } from './useClaywareCopilot';

export interface QueuedCopilotMessage {
  text: string;
  createdAt: number;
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

export function readQueuedDraft(sessionId: string | null | undefined): QueuedCopilotMessage | null {
  if (!sessionId || typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(`${QUEUED_KEY_PREFIX}${sessionId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { text?: unknown; createdAt?: unknown };
    if (typeof parsed?.text === 'string' && parsed.text.trim()) {
      return {
        text: parsed.text.trim(),
        createdAt: typeof parsed.createdAt === 'number' ? parsed.createdAt : Date.now(),
      };
    }
  } catch { /* ignore storage errors */ }
  return null;
}

export function writeQueuedDraft(sessionId: string | null | undefined, draft: QueuedCopilotMessage | null): void {
  if (!sessionId || typeof window === 'undefined') return;
  try {
    const key = `${QUEUED_KEY_PREFIX}${sessionId}`;
    if (draft && draft.text.trim()) {
      window.localStorage.setItem(key, JSON.stringify({ text: draft.text.trim(), createdAt: draft.createdAt }));
    } else {
      window.localStorage.removeItem(key);
    }
  } catch { /* ignore storage errors */ }
}
