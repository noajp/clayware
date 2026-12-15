// The Object page's "+ Add" → Milestone opens the composer in its Overview's
// Milestones section. The header and the section are different components, so
// the ask is an event the Overview listens for, for its own Object.

const ADD_MILESTONE = 'clayware:add-milestone';

export function requestAddMilestone(objectId: string) {
  window.dispatchEvent(new CustomEvent(ADD_MILESTONE, { detail: { objectId } }));
}

export function onAddMilestone(objectId: string, run: () => void): () => void {
  const listener = (e: Event) => {
    if ((e as CustomEvent<{ objectId: string }>).detail.objectId === objectId) run();
  };
  window.addEventListener(ADD_MILESTONE, listener);
  return () => window.removeEventListener(ADD_MILESTONE, listener);
}
