import type { ApprovalState, ElementStatus } from '@/types/database';

/** Pure. Where the app moves an Element after a decision: only one waiting
 *  In Review, and only when it is sent back or closed. Approving needs no
 *  move here — the server marks the Element Done in the same transaction as
 *  the approval (trigger elements_close_on_approval), for an Element In
 *  Review and for a decision Element, so every way of approving closes it. */
export function statusAfterDecision(status: string | null | undefined, state: ApprovalState): ElementStatus | null {
  if (status !== 'review') return null;
  if (state === 'changes_requested') return 'in_progress';
  if (state === 'rejected') return 'cancelled';
  return null;
}
