// The arrival decision for the AI surfaces (the AI screen and the
// pop-up — two windows onto the one conversation CopilotProvider
// holds). The owner's rule: coming to the AI chat lands on the Main
// chat; the other conversations are reached from the list. "Coming
// to" is a false→true transition of "any AI surface visible" (opening
// the app on an AI surface counts) — staying is not arriving, and
// three exemptions keep deliberate gestures intact:
//
// - carry: the transition was caused by expanding the pop-up into the
//   AI screen or shrinking the screen back to the pop-up. The two
//   windows are one surface; those gestures mean "keep talking".
// - streaming: the shown conversation has a live turn. Navigation
//   never interrupts a turn, and the user must not lose a
//   half-written answer by stepping away and back. The next arrival
//   after it settles lands on the Main chat.
// - onMain: the Main chat is already shown — opening it again would
//   be a no-op.
//
// Switching away from a conversation is display-only: its row, its
// run and any pending approvals persist server-side, untouched.

/** One visibility change of the AI surfaces, as page.tsx observes it. */
export interface CopilotArrivalTransition {
  /** "Any AI surface visible" before the change. */
  wasVisible: boolean;
  /** "Any AI surface visible" after the change. */
  visible: boolean;
  /** The change came from the expand/minimize carry gestures. */
  carry: boolean;
}

export interface CopilotArrivalInput extends CopilotArrivalTransition {
  /** The shown conversation is currently streaming a turn. */
  streaming: boolean;
  /** The shown conversation is already the Main chat. */
  onMain: boolean;
}

export function shouldOpenMainOnArrival(input: CopilotArrivalInput): boolean {
  // Only an arrival counts: hidden→visible. Staying on a surface,
  // moving between the two windows (still visible), and leaving all
  // leave the conversation as it is.
  if (!input.visible || input.wasVisible) return false;
  if (input.carry) return false;
  if (input.streaming) return false;
  if (input.onMain) return false;
  return true;
}
