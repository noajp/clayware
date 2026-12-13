/** @vitest-environment jsdom */
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QuickAddObjectPopup } from '@/ActivitySpace/work/execution/object/QuickAddObjectPopup';

// The pills read the Space's Portfolios and Artifacts; these tests are of the card.
vi.mock('@/ActivitySpace/work/strategy/createPills', () => ({ ArtifactsPill: () => null, PortfoliosPill: () => null }));

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
it('retains the input and shows the failure when creation rejects', async () => {
  vi.spyOn(console, 'error').mockImplementation(()=>{});
  const close=vi.fn();
  render(<QuickAddObjectPopup open onClose={close} onSubmit={async()=>{throw new Error('Connection lost');}} />);
  const title=screen.getByPlaceholderText(/Object name/) as HTMLTextAreaElement;
  fireEvent.change(title,{target:{value:'Keep this draft'}});
  fireEvent.keyDown(title,{key:'Enter'});
  await vi.waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Connection lost'));
  expect(title.value).toBe('Keep this draft');
  expect(close).not.toHaveBeenCalled();
});

it('does not create a duplicate while the first submission is unresolved', async () => {
  let finish!: () => void;
  const submit=vi.fn(()=>new Promise<void>(resolve=>{finish=resolve;}));
  const close=vi.fn();
  render(<QuickAddObjectPopup open onClose={close} onSubmit={submit} />);
  const title=screen.getByPlaceholderText(/Object name/);
  fireEvent.change(title,{target:{value:'One Object'}});
  act(()=>{fireEvent.keyDown(title,{key:'Enter'});fireEvent.keyDown(title,{key:'Enter'});});
  expect(submit).toHaveBeenCalledTimes(1);
  await act(async()=>finish());
  expect(close).toHaveBeenCalledTimes(1);
});
