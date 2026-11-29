import { describe, expect, it } from 'vitest';
import { statusAfterDecision } from '@/ActivitySpace/execution/element/approvalDecision';

describe('statusAfterDecision', () => {
  it('sends an Element in review back, or closes it, by the decision', () => {
    expect(statusAfterDecision('review', 'changes_requested')).toBe('in_progress');
    expect(statusAfterDecision('review', 'rejected')).toBe('cancelled');
  });
  it('leaves approving to the server, which marks the Element Done itself', () => {
    expect(statusAfterDecision('review', 'approved')).toBeNull();
    expect(statusAfterDecision('todo', 'approved')).toBeNull();
  });
  it('leaves a pending decision and an Element not in review alone', () => {
    expect(statusAfterDecision('review', 'pending')).toBeNull();
    expect(statusAfterDecision('in_progress', 'rejected')).toBeNull();
    expect(statusAfterDecision(null, 'changes_requested')).toBeNull();
  });
});
