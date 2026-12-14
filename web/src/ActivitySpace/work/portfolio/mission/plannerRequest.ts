// A request for the Planner, made from somewhere other than the Execution
// tab (the Portfolio's conversation): the guidance to plan with. The Execution
// tab may not be on screen yet when it is made, so it is held until that
// tab's Planner takes it.

type Listener = (guidance: string) => void;

const pending = new Map<string, string>();
const listeners = new Map<string, Listener>();

/** Asks the Planner of this Portfolio to draft a plan with this guidance. */
export function requestPlan(portfolioId: string, guidance: string): void {
  const listener = listeners.get(portfolioId);
  if (listener) listener(guidance);
  else pending.set(portfolioId, guidance);
}

/** The Execution tab's Planner listens; a request made before it was on screen is delivered now. */
export function listenForPlanRequests(portfolioId: string, listener: Listener): () => void {
  listeners.set(portfolioId, listener);
  const waiting = pending.get(portfolioId);
  if (waiting !== undefined) {
    pending.delete(portfolioId);
    listener(waiting);
  }
  return () => { if (listeners.get(portfolioId) === listener) listeners.delete(portfolioId); };
}
