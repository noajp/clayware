import type { NavigationState } from '@/types/navigation';

/** Pure. The screen a view and its navigation draw. Every screen opens from
 *  the sidebar or from a thing named there, so Activity has no lists of its
 *  own: an Object, Element or Portfolio screen that names none is the
 *  Vision's page — as are the names an older saved screen may still carry. */
export function shownView(view: string, navigation: Partial<NavigationState>): string {
  switch (view) {
    case 'objects': case 'domain-overview': case 'domains': return navigation.objectId ? 'objects' : 'vision';
    case 'domain-elements': return navigation.elementId ? view : 'vision';
    case 'strategy': return navigation.strategyId ? view : 'vision';
    case 'phase': case 'timeline': return 'vision';
    default: return view;
  }
}
