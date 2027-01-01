// @vitest-environment jsdom
//
// The shared decision card's contract, from the outside: it reads as what
// changes and two buttons, with why it asks, the exact input, the deadline
// and the standing approval behind the "…"; who may decide sees the buttons
// and who may not does not; denying opens the note first; a settled action
// reads its outcome instead of buttons.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nProvider } from '@/Function/i18n/I18nProvider';
import { ApprovalDecisionCard } from '@/Function/shared/ApprovalDecisionCard';
import type { AgentAction } from '@/types/database';

afterEach(cleanup);

function action(over: Partial<AgentAction> = {}): AgentAction {
  return {
    id: 'act-1',
    run_id: 'run-1',
    element_id: null,
    tool: '',
    input: {
      calls: [{ id: 'a', name: 'github__create_pull_request', input: { owner: 'noajp', repo: 'Clayware', title: 'Add the card', base: 'main', head: 'claude/card', body: 'The body.' } }],
      display: [{
        id: 'a', integration: 'GitHub', operation: 'create_pull_request', destination: 'https://api.github.com',
        detail: null, effect: 'write', critical: null, rememberable: true,
        title: 'Create a pull request',
        fields: [{ label: 'Repository', value: 'Clayware' }, { label: 'Title', value: 'Add the card' }],
        preview: 'The body.', askReason: 'command',
      }],
    } as AgentAction['input'],
    input_hash: 'hash-1',
    summary: 'GitHub · create_pull_request',
    integration_id: null,
    status: 'pending',
    decided_by: null,
    decided_at: null,
    decision_note: null,
    result: null,
    expires_at: null,
    created_at: '2026-11-08T00:00:00Z',
    ...over,
  };
}

function renderCard(props: Partial<Parameters<typeof ApprovalDecisionCard>[0]> = {}) {
  const onDecide = vi.fn(async () => {});
  const view = render(
    <QueryClientProvider client={new QueryClient()}>
      <I18nProvider>
        <ApprovalDecisionCard action={action()} surface="panel" canDecide onDecide={onDecide} {...props} />
      </I18nProvider>
    </QueryClientProvider>,
  );
  return { ...view, onDecide };
}

const openDetails = () => fireEvent.click(screen.getByLabelText('Details'));

describe('ApprovalDecisionCard', () => {
  it('shows what the call does, and keeps the rest behind the details', () => {
    renderCard();
    expect(screen.getByText('Create a pull request')).toBeTruthy();
    expect(screen.getByLabelText('GitHub')).toBeTruthy();
    expect(screen.getByText('Repository')).toBeTruthy();
    expect(screen.getByText('The body.')).toBeTruthy();
    expect(screen.queryByText('This command is set to “Asks first”.')).toBeNull();
    openDetails();
    expect(screen.getByText('This command is set to “Asks first”.')).toBeTruthy();
    expect(screen.getByText(/"head": "claude\/card"/)).toBeTruthy();
  });

  it('keeps the warning on a critical call in sight', () => {
    const critical = action();
    (critical.input as unknown as { display: { critical: string }[] }).display[0].critical = 'delete';
    renderCard({ action: critical });
    expect(screen.getByText(/This cannot be undone\./)).toBeTruthy();
  });

  it('approves in one press, and denies with the note the press opens', () => {
    const { onDecide } = renderCard();
    expect(screen.queryByRole('textbox')).toBeNull();
    fireEvent.click(screen.getByText('Approve and run'));
    expect(onDecide).toHaveBeenCalledWith(true, { note: undefined });

    cleanup();
    const denied = renderCard();
    fireEvent.click(screen.getByText('Deny'));
    expect(denied.onDecide).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('What should change? (optional)'), { target: { value: 'use main' } });
    fireEvent.click(screen.getByText('Deny'));
    expect(denied.onDecide).toHaveBeenCalledWith(false, { note: 'use main' });

    cleanup();
    renderCard({ canDecide: false });
    expect(screen.queryByText('Approve and run')).toBeNull();
    expect(screen.queryByText('Deny')).toBeNull();
    expect(screen.getByText('Waiting for the person who started this run to approve.')).toBeTruthy();
  });

  it('offers remember chips to an owner for rememberable calls, and hides them when the display is not rememberable', () => {
    renderCard({ canRemember: true });
    openDetails();
    expect(screen.getByText(/Don’t ask again for/)).toBeTruthy();

    cleanup();
    const modeAsk = action();
    (modeAsk.input as { display: { rememberable: boolean }[] }).display[0].rememberable = false;
    renderCard({ canRemember: true, action: modeAsk });
    openDetails();
    expect(screen.queryByText(/Don’t ask again for/)).toBeNull();

    cleanup();
    renderCard({ canRemember: false });
    openDetails();
    expect(screen.queryByText(/Don’t ask again for/)).toBeNull();
  });

  it('names the deadline in the details only when the action carries one', () => {
    renderCard();
    openDetails();
    expect(screen.queryByText(/Waiting for a decision until/)).toBeNull();
    cleanup();
    renderCard({ action: action({ expires_at: '2026-11-15T00:00:00Z' }) });
    openDetails();
    expect(screen.getByText(/Waiting for a decision until/)).toBeTruthy();
  });

  it('settles into its outcome instead of buttons', () => {
    renderCard({ action: action({ status: 'rejected' }) });
    expect(screen.getByText('You denied this operation. It was not run.')).toBeTruthy();
    expect(screen.queryByText('Approve and run')).toBeNull();

    cleanup();
    renderCard({ action: action({ status: 'expired' }) });
    expect(screen.getByText('This approval expired undecided. It was not run.')).toBeTruthy();

    cleanup();
    renderCard({
      action: action({ status: 'executed' }),
      results: [{ name: 'github__create_pull_request', ok: true, content: 'PR #42 opened' }],
    });
    expect(screen.getByText(/PR #42 opened/)).toBeTruthy();
  });

  it('labels a compensation batch as a failed run’s rollback, with its own deny wording (B9)', () => {
    const compAction = action();
    (compAction.input as unknown as { compensation: unknown }).compensation = {
      setSize: 1, failureSummary: 'The run failed midway',
    };
    renderCard({ action: compAction });
    expect(screen.getByText('Compensation for a failed run: approving runs these undo operations to roll back what the failed run wrote.')).toBeTruthy();
    fireEvent.click(screen.getByText('Deny'));
    expect(screen.getByText('Denying leaves the failed run\'s writes as they are; nothing is rolled back.')).toBeTruthy();

    cleanup();
    renderCard({ action: action({
      status: 'rejected',
      input: { ...compAction.input } as AgentAction['input'],
    }) });
    expect(screen.getByText('You denied this compensation. The failed run\'s writes were not rolled back.')).toBeTruthy();
  });
});
