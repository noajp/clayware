// @vitest-environment jsdom
//
// Running an Element from its card: the Run button asks the host first when
// it has a plan dialog, never moves the card, and is gone once the Element is
// closed; the Object chip's segment runs the Object without opening the card.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/Function/i18n/I18nProvider';
import { ElementCard } from '@/ActivitySpace/work/execution/element/board/ElementCard';
import type { ElementWithDetails } from '@/hooks/useSupabase';

const startRun = vi.hoisted(() => vi.fn(async () => 'started'));

vi.mock('@/hooks/useSupabase', () => ({
  updateElement: async () => {},
  useAssignableWorkers: () => ({ data: [] }),
  addElementAssignee: async () => {},
  removeElementAssignee: async () => {},
  noticeAssignmentFailed: () => {},
  useWorkerAvailability: () => ({ byWorker: {} }),
  useWorkerCommitments: () => ({}),
  useAgentRun: () => ({
    run: null, isActive: false, starting: false,
    start: startRun, cancel: async () => {},
  }),
}));

afterEach(() => { cleanup(); startRun.mockClear(); });

const element = {
  id: 'el-1', object_id: null, title: 'Write the report', description: null,
  status: 'todo', priority: null, due_date: null, labels: [], assignees: [],
} as unknown as ElementWithDetails;

function renderCard(props: Partial<Parameters<typeof ElementCard>[0]> = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={qc}>
      <I18nProvider>
        <ElementCard element={element} {...props} />
      </I18nProvider>
    </QueryClientProvider>,
  );
  return view;
}

const runButton = () => screen.getByRole('button', { name: 'Start with the agent' });

describe('ElementCard — running', () => {
  it('the Run button opens the host’s plan without opening the card', () => {
    const onExecute = vi.fn();
    const onOpen = vi.fn();
    renderCard({ onExecute, onOpen });
    fireEvent.click(runButton());
    expect(onExecute).toHaveBeenCalledWith(expect.objectContaining({ id: 'el-1' }));
    expect(startRun).not.toHaveBeenCalled();
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('the Run button starts the run itself where the host has no plan', () => {
    renderCard();
    fireEvent.click(runButton());
    expect(startRun).toHaveBeenCalledTimes(1);
  });

  it('a closed Element has no Run button', () => {
    renderCard({ element: { ...element, status: 'done' } as ElementWithDetails, onExecute: vi.fn() });
    expect(screen.queryByRole('button', { name: 'Start with the agent' })).toBeNull();
  });

  it('reaching the card’s right edge moves nothing', () => {
    const { container } = renderCard({ onExecute: vi.fn() });
    const before = container.innerHTML;
    fireEvent.pointerMove(container.querySelector('[draggable="true"]')!, { clientX: 300, pointerType: 'mouse' });
    expect(container.innerHTML).toBe(before);
    expect(screen.queryByText('Execute Element')).toBeNull();
  });

  it('the Object chip’s execute segment renders only with an Object id and onExecuteObject', () => {
    renderCard({ object: { id: 'obj-1', name: 'Launch' } });
    expect(screen.queryByRole('button', { name: 'Execute Object' })).toBeNull();
    cleanup();
    renderCard({ object: { name: 'Launch' }, onExecuteObject: vi.fn() });
    expect(screen.queryByRole('button', { name: 'Execute Object' })).toBeNull();
    cleanup();
    renderCard({ object: { id: 'obj-1', name: 'Launch' }, onExecuteObject: vi.fn() });
    expect(screen.getByRole('button', { name: 'Execute Object' })).toBeTruthy();
  });

  it('the Object segment carries the thick arrow and its click executes the Object without opening the card', () => {
    const onExecuteObject = vi.fn();
    const onOpen = vi.fn();
    renderCard({ object: { id: 'obj-1', name: 'Launch' }, onExecuteObject, onOpen });
    const segment = screen.getByRole('button', { name: 'Execute Object' });
    expect(segment.querySelector('svg')?.getAttribute('stroke-width')).toBe('3.2');
    expect(segment.className).toContain('border-l');
    fireEvent.click(segment);
    expect(onExecuteObject).toHaveBeenCalledTimes(1);
    expect(onExecuteObject).toHaveBeenCalledWith('obj-1');
    expect(onOpen).not.toHaveBeenCalled();
  });
});
