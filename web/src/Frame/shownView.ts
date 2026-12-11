import type { NavigationState } from '@/types/navigation';

/** Pure. The screen a view and its navigation draw. An Object, Element or
 *  Portfolio screen that names none is the Vision's page; the lists of them
 *  are views of their own (Your Activity in the sidebar). */
export function shownView(view: string, navigation: Partial<NavigationState>): string {
  switch (view) {
    case 'objects': return navigation.objectId ? view : 'vision';
    case 'element': return navigation.elementId ? view : 'vision';
    case 'strategy': return navigation.strategyId ? view : 'vision';
    default: return view;
  }
}

/** Pure. A view the shell no longer has, read as the screen that holds it
 *  now, for a stored screen, the opening-view setting or a stray link: My
 *  Elements is the Elements tab of My profile; the retired Calendar opens
 *  My profile. Null for a view in use. */
export function retiredScreen(view: string): { view: string; navigation: Partial<NavigationState> } | null {
  if (view === 'my-elements') return { view: 'profile', navigation: { profileTab: 'elements' } };
  // The Calendar is gone; a stored Calendar screen opens My profile.
  if (view === 'calendar' || view === 'schedule') return { view: 'profile', navigation: { profileTab: null } };
  return null;
}
