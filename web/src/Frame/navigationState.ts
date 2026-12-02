import type { NavigationState } from '@/types/navigation';

/** Settings and the Clay screen are gone to and come back from. */
const DETOURS = new Set(['domain-elements', 'settings', 'ai']);

/** An Element opened by id shows on its own screen only; leaving it for any
 * other forgets it, except for a detour that returns to it. */
export function navigationForView(navigation: NavigationState, view: string): NavigationState {
  if (DETOURS.has(view) || (!navigation.elementId && !navigation.elementReturn)) return navigation;
  return { ...navigation, elementId: null, elementReturn: null };
}

/** A Space switch closes the Object and the Element that were open: they are
 * of the Space left behind. */
export function navigationAfterSpaceChange(navigation: NavigationState): NavigationState {
  if (!navigation.objectId && !navigation.elementId && !navigation.elementReturn) return navigation;
  const next: NavigationState = { ...navigation, objectId: null };
  if (navigation.elementId || navigation.elementReturn) Object.assign(next, { elementId: null, elementReturn: null });
  return next;
}
