import type { NavigationState } from '@/types/navigation';

/** An Object selection carries the Domain in which it should open. Unrelated
 * navigation changes preserve that association; leaving the Object clears it. */
export function mergeNavigation(
  current: NavigationState,
  partial: Partial<NavigationState>,
  activeDomainId: string,
): NavigationState {
  const next = { ...current, ...partial };
  if (partial.objectId !== undefined) {
    next.objectDomainId = partial.objectId ? partial.objectDomainId ?? activeDomainId : null;
  }
  return next;
}

/** Settings and the Clay screen are gone to and come back from. */
const DETOURS = new Set(['domain-elements', 'settings', 'ai']);

/** An Element opened by id shows on its own screen only; leaving it for any
 * other forgets it, except for a detour that returns to it. */
export function navigationForView(navigation: NavigationState, view: string): NavigationState {
  if (DETOURS.has(view) || (!navigation.elementId && !navigation.elementReturn)) return navigation;
  return { ...navigation, elementId: null, elementReturn: null };
}

/** A normal Domain switch closes the Object and the Element opened in the
 * old Domain. An explicit route into this Domain already chose
 * its Object (and the Element opened in it), so that selection must survive. */
export function navigationAfterDomainChange(navigation: NavigationState, domainId: string): NavigationState {
  if (navigation.objectId && navigation.objectDomainId === domainId) return navigation;
  if (!navigation.objectId && !navigation.objectDomainId && !navigation.elementId && !navigation.elementReturn) return navigation;
  const next: NavigationState = { ...navigation, objectId: null, objectDomainId: null };
  if (navigation.elementId || navigation.elementReturn) Object.assign(next, { elementId: null, elementReturn: null });
  return next;
}

/** Prefer an Object's home in the Domain already open, then another visible
 * home. A hidden/unrelated Domain is not an implicit navigation destination. */
export function objectDomainRoute(
  objectDomainIds: readonly string[],
  viewableDomainIds: readonly string[],
  activeDomainId: string | null,
): string | null {
  const viewable = new Set(viewableDomainIds);
  if (activeDomainId && viewable.has(activeDomainId) && objectDomainIds.includes(activeDomainId)) return activeDomainId;
  return objectDomainIds.find(id => viewable.has(id)) ?? null;
}
