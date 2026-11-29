import type { ApprovalState, ElementStatus } from '@/types/database';

/** Pure. Where the app moves an Element after a decision: only one waiting
 *  In Review, and never for a decision still pending. When the approval
 *  turns the Element's approval_state to 'approved', the server has already
 *  marked it Done in the same transaction (trigger elements_close_on_approval,
 *  which also closes a decision Element); writing Done here still covers an
 *  Element approved once before and back In Review, whose approval_state does
 *  not change. */
export function statusAfterDecision(status: string | null | undefined, state: ApprovalState): ElementStatus | null {
  if (status !== 'review') return null;
  if (state === 'approved') return 'done';
  if (state === 'changes_requested') return 'in_progress';
  if (state === 'rejected') return 'cancelled';
  return null;
}
