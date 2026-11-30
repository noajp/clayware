import { describe, expect, it } from 'vitest';
import { shouldOpenMainOnArrival, type CopilotArrivalInput } from '@/AIP/ai/copilotArrival';

// The arrival decision (copilotArrival.ts): coming to an AI surface
// lands on the Main chat, unless the gesture is a carry between the
// two windows, a live turn is streaming, or the Main chat is already
// shown. Staying is not arriving.
const arrival = (patch: Partial<CopilotArrivalInput> = {}): CopilotArrivalInput => ({
  wasVisible: false,
  visible: true,
  carry: false,
  streaming: false,
  onMain: false,
  ...patch,
});

describe('shouldOpenMainOnArrival', () => {
  it('opens the Main chat on arrival from a non-AI surface', () => {
    expect(shouldOpenMainOnArrival(arrival())).toBe(true);
  });

  it('opens it when the pop-up is opened after being closed', () => {
    // The pop-up opening is the same false→true transition of "any AI
    // surface visible"; the decision does not exempt it.
    expect(shouldOpenMainOnArrival(arrival({ wasVisible: false, visible: true }))).toBe(true);
  });

  it('keeps the conversation on an expand/minimize carry', () => {
    expect(shouldOpenMainOnArrival(arrival({ carry: true }))).toBe(false);
  });

  it('keeps the conversation while it is streaming', () => {
    expect(shouldOpenMainOnArrival(arrival({ streaming: true }))).toBe(false);
  });

  it('is a no-op when the Main chat is already shown', () => {
    expect(shouldOpenMainOnArrival(arrival({ onMain: true }))).toBe(false);
  });

  it('does nothing when staying (no transition)', () => {
    expect(shouldOpenMainOnArrival(arrival({ wasVisible: true, visible: true }))).toBe(false);
  });

  it('does nothing when leaving a surface', () => {
    expect(shouldOpenMainOnArrival(arrival({ wasVisible: true, visible: false }))).toBe(false);
  });

  it('does nothing while hidden throughout', () => {
    expect(shouldOpenMainOnArrival(arrival({ wasVisible: false, visible: false }))).toBe(false);
  });

  it('exemptions win together: a carried arrival while streaming stays', () => {
    expect(shouldOpenMainOnArrival(arrival({ carry: true, streaming: true }))).toBe(false);
  });
});
